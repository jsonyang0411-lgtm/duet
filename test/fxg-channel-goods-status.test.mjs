import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as status from '../src/commands/fxg/channel-goods-status.mjs';
import * as del from '../src/commands/fxg/channel-goods-delete.mjs';
import {
    CHANNEL_IDS, MAIN, MAIN2, OTHER_SHOP, SHOP, addChannel, channelPlatform, freshState, opsOf, pathsOf, runCli,
} from './fxg-channel-goods-platform.mjs';

// fxg channel-goods-status (下架 / 上架) and channel-goods-delete (删除) through the real dispatch, a real PageTransport over a fake DevTools connection and a stateful fake platform. The status
// answer and the delete answer carry no data the page reads: a business code 0 alone is ACCEPTED_UNVERIFIED until the list shows the change. Every id and text here is made up.

const COMMANDS = { fxg: { 'channel-goods-status': status, 'channel-goods-delete': del } };
const CH = CHANNEL_IDS[0];
const ROW = 'GET /product/tproduct/list_channel_product';
const STATUS = 'POST /product/tproduct/update_channel_product_status';
const REMOVE = 'POST /product/tproduct/remove_channel_product';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const BASE = ['--product-id', MAIN, '--channel-id', CH];

const run = async (command, argv, state, env = {}) => {
    const p = channelPlatform(state);
    const sleeps = [];
    const r = await runCli(['fxg', command, ...argv], p, COMMANDS, { env, sleeps });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state, sleeps };
};
const goStatus = (argv, state, env) => run('channel-goods-status', argv, state, env);
const goDelete = (argv, state, env) => run('channel-goods-delete', argv, state, env);
const item = (r) => r.json().items[0];
const stateWith = (opts = {}, over = {}) => { const state = freshState(over); const ch = addChannel(state, opts); return { state, ch }; };

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- 下架 / 上架

test('a preview of 下架 reads the row once, writes nothing, and shows the request: status 0, channel_id as a NUMBER (the page sends Number()), the current and the requested state, the way back', async () => {
    const { state } = stateWith({ status: 2 });
    const { r, p } = await goStatus([...BASE, '--to', 'offline'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [ROW]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['channel_id', CH, 'on-sale', 'offline', 'PREVIEW']);
    assert.equal(JSON.stringify(res.channelGoods.requestBody), `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"status":0,"appid":1,"_bid":"ffa_goods"}`);
    assert.equal(res.channelGoods.restoreCommand, `dy fxg channel-goods-status --product-id ${MAIN} --channel-id ${CH} --to online --execute`);
    assert.deepEqual([res.request.method, res.request.path], ['POST', '/product/tproduct/update_channel_product_status']);
    assert.deepEqual(Object.fromEntries(state.lastChannelQuery), { main_product_id: MAIN, channel_id: CH, status: '-1', page: '1', pageSize: '10', adapter_status: 'true', need_query_gift_activity: 'true', needMainProductStockDetail: 'true', appid: '1', _bid: 'ffa_goods' });
});

test('request fidelity: 下架 sends status 0 and 上架 status 2, the channel id as a number, the channel type of the row, the common fields last, nothing the page\'s SDK adds', async () => {
    const off = stateWith({ status: 2 });
    const a = await goStatus([...BASE, '--to', 'offline', '--execute'], off.state);
    assert.equal(a.r.code, 0, a.r.err);
    const sent = a.p.requests.find((x) => x.method === 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/update_channel_product_status?appid=1&_bid=ffa_goods');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"status":0,"appid":1,"_bid":"ffa_goods"}`);
    assert.equal(typeof off.state.writes[0].body.channel_id, 'number');
    for (const added of ['__token', '_lid', 'a_bogus']) assert.equal(added in off.state.writes[0].body, false, added);
    const on = stateWith({ status: 0 });
    const b = await goStatus([...BASE, '--to', 'online', '--execute'], on.state);
    assert.equal(b.r.code, 0, b.r.err);
    assert.equal(b.p.requests.find((x) => x.method === 'POST').body, `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"status":2,"appid":1,"_bid":"ffa_goods"}`);
    assert.equal(a.r.json().sentAsDescribed, true);
});

test('a run of 下架: the row is read, read again right before the send, the request sent once, the row read back — VERIFIED_SUCCESS only when the row shows status 0; the restore is 上架', async () => {
    const { state, ch } = stateWith({ status: 2 });
    const { r, p } = await goStatus([...BASE, '--to', 'offline', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [IDENTITY, ROW, ROW, STATUS, ROW]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r).currentValue, item(r).observedValue], ['on-sale', 'offline']);
    assert.equal(ch.status, 0);
    assert.deepEqual(r.json().restore, [{ targetId: CH, to: 'on-sale', from: 'offline' }]);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.writes.length, 1);
});

test('a run of 上架: status 2 is sent, the row is read back on sale, and the way back is 下架 (the restore entry and the command say so), as the way back of 下架 is 上架', async () => {
    const { state, ch } = stateWith({ status: 0 });
    const { r } = await goStatus([...BASE, '--to', 'online', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r).currentValue, item(r).observedValue], ['offline', 'on-sale']);
    assert.equal(state.writes[0].body.status, 2);
    assert.equal(ch.status, 2);
    assert.deepEqual(r.json().restore, [{ targetId: CH, to: 'offline', from: 'on-sale' }]);
    assert.equal(r.json().channelGoods.restoreCommand, `dy fxg channel-goods-status --product-id ${MAIN} --channel-id ${CH} --to offline --execute`);
    const off = stateWith({ status: 2 });
    const o = await goStatus([...BASE, '--to', 'offline', '--execute'], off.state);
    assert.equal(o.r.json().channelGoods.restoreCommand, `dy fxg channel-goods-status --product-id ${MAIN} --channel-id ${CH} --to online --execute`);
});

test('a row without is_kol_exclusive is enough for 下架 and for 删除: neither decides on it', async () => {
    const off = stateWith({ status: 2 }, { listRowEdit: 'no-exclusive' });
    const a = await goStatus([...BASE, '--to', 'offline', '--execute'], off.state);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.r.json().channelGoods.channel.kolExclusive, null);
    const gone = stateWith({ status: 0 }, { listRowEdit: 'no-exclusive' });
    const b = await goDelete([...BASE, '--execute'], gone.state);
    assert.equal(b.r.code, 0, b.r.err);
    assert.equal(item(b.r).outcome, 'VERIFIED_SUCCESS');
});

test('the platform\'s own operation list decides: a disabled, hidden or missing offline / online operation blocks the run with the platform\'s reason, in a preview and in a run', async () => {
    const cases = [
        ['offline', 2, (ch) => opsOf(2).map((o) => (o.key === 'offline' ? { ...o, status: 'disable', reason: '直播中的渠道品不能下架' } : o)), /marks "offline" as disable.*直播中的渠道品不能下架/],
        ['offline', 2, () => opsOf(2).map((o) => (o.key === 'offline' ? { ...o, status: 'hidden' } : o)), /marks "offline" as hidden/],
        ['offline', 2, () => opsOf(2).filter((o) => o.key !== 'offline'), /does not offer "offline"/],
        ['online', 0, () => opsOf(0).map((o) => (o.key === 'online' ? { ...o, status: 'disable', reason: '审核未通过' } : o)), /marks "online" as disable.*审核未通过/],
    ];
    for (const [to, now, ops, re] of cases) {
        const { state } = stateWith({ status: now });
        state.opsOverride = ops;
        const preview = await goStatus([...BASE, '--to', to], state);
        assert.equal(preview.r.code, 0, preview.r.err);
        assert.equal(item(preview.r).blocked, true);
        assert.match(item(preview.r).detail, re);
        const exec = await goStatus([...BASE, '--to', to, '--execute'], state);
        assert.equal(exec.r.code, 1);
        assert.equal(item(exec.r).outcome, 'FAILED');
        assert.equal(item(exec.r).notSent, true);
        assert.match(item(exec.r).detail, re);
        assert.deepEqual(state.writes, []);
        assert.deepEqual(pathsOf(exec.p), [ROW], 'a blocked run makes no conflict re-read');
    }
});

test('上架 of a channel product the page would send to its edit form (must_edit_before_online, channel_not_consistent) is blocked with the page\'s own reason', async () => {
    for (const [flag, re] of [['mustEdit', /must_edit_before_online.*edit form instead of posting the 上架/], ['notConsistent', /channel_not_consistent.*edit form/]]) {
        const { state, ch } = stateWith({ status: 0 });
        ch[flag] = true;
        const { r } = await goStatus([...BASE, '--to', 'online', '--execute'], state);
        assert.equal(r.code, 1, flag);
        assert.match(item(r).detail, re, flag);
        assert.deepEqual(state.writes, [], flag);
    }
    const { state, ch } = stateWith({ status: 2 });
    ch.mustEdit = true;
    const off = await goStatus([...BASE, '--to', 'offline', '--execute'], state);
    assert.equal(off.r.code, 0, '下架 is not affected by those two');
});

test('a channel product that already has the state is NO_CHANGE_NEEDED: nothing is sent, exit 0', async () => {
    const { state } = stateWith({ status: 0 });
    const { r, p } = await goStatus([...BASE, '--to', 'offline', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.deepEqual(state.writes, []);
    assert.deepEqual(pathsOf(p), [ROW]);
});

test('a channel product that is not there (a complete answer without it) is not found: FAILED, notSent; one that is not on the shelf or off it (in review) can be taken off only if the platform offers it', async () => {
    const empty = freshState();
    const { r } = await goStatus([...BASE, '--to', 'offline', '--execute'], empty);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /no channel product with this id under this main product/);
    assert.deepEqual(empty.writes, []);
    const review = stateWith({ status: 4 });
    const q = await goStatus([...BASE, '--to', 'offline', '--execute'], review.state);
    assert.equal(item(q.r).currentValue, '(status 4 审核中)');
    assert.match(item(q.r).detail, /marks "offline" as disable.*审核中的渠道品暂不能下架/);
    assert.deepEqual(review.state.writes, []);
});

test('the platform says no: FAILED with its words, no read-back wait, one write; a clean answer that changed nothing is ACCEPTED_UNVERIFIED after the waits; an answer that took the channel product to review reads as that', async () => {
    const refuse = stateWith({ status: 2 }, { statusMode: 'refuse' });
    const a = await goStatus([...BASE, '--to', 'offline', '--execute'], refuse.state);
    assert.equal(a.r.code, 1);
    assert.equal(item(a.r).outcome, 'FAILED');
    assert.match(item(a.r).detail, /当前状态不允许操作/);
    assert.deepEqual(a.sleeps, []);
    assert.equal(refuse.state.writes.length, 1);
    const ignored = stateWith({ status: 2 }, { statusMode: 'ignored' });
    const b = await goStatus([...BASE, '--to', 'offline', '--execute'], ignored.state);
    assert.equal(b.r.code, 1);
    assert.equal(item(b.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(b.sleeps, [2500, 4000, 6000]);
    assert.equal(ignored.state.writes.length, 1, 'never written twice');
    const review = stateWith({ status: 0 }, { statusMode: 'to-review' });
    const c = await goStatus([...BASE, '--to', 'online', '--execute'], review.state);
    assert.equal(item(c.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(c.r).detail, /\(status 4 审核中\)/);
});

test('the row changing between the read and the send is STATE_CONFLICT; so is the platform withdrawing the operation; nothing is sent', async () => {
    const moved = freshState();
    const ch = addChannel(moved, { status: 2 });
    moved.onChannelList = (n) => { if (n === 2) ch.status = 0; };
    const a = await goStatus([...BASE, '--to', 'offline', '--execute'], moved);
    assert.equal(item(a.r).outcome, 'STATE_CONFLICT');
    assert.match(item(a.r).detail, /state changed after approval \(approved on-sale, now offline\)/);
    assert.deepEqual(moved.writes, []);
    const withdrawn = freshState();
    addChannel(withdrawn, { status: 2 });
    withdrawn.onChannelList = (n) => { if (n === 2) withdrawn.opsOverride = () => opsOf(2).map((o) => (o.key === 'offline' ? { ...o, status: 'disable', reason: '活动期间不可下架' } : o)); };
    const b = await goStatus([...BASE, '--to', 'offline', '--execute'], withdrawn);
    assert.equal(item(b.r).outcome, 'STATE_CONFLICT');
    assert.match(item(b.r).detail, /the platform now refuses it:.*活动期间不可下架.*Nothing was sent/);
    assert.deepEqual(withdrawn.writes, []);
    const gone = freshState();
    const g = addChannel(gone, { status: 2 });
    gone.onChannelList = (n) => { if (n === 2) gone.channels.delete(g.id); };
    const c = await goStatus([...BASE, '--to', 'offline', '--execute'], gone);
    assert.equal(item(c.r).outcome, 'STATE_CONFLICT');
    assert.match(item(c.r).detail, /could not be re-read immediately before writing/);
});

test('a lost answer, a wall, a login: INDETERMINATE (the read-back still looks) with one write; 76; 77', async () => {
    const lost = stateWith({ status: 2 }, { statusMode: 'lost' });
    const a = await goStatus([...BASE, '--to', 'offline', '--execute'], lost.state);
    assert.equal(a.r.code, 1);
    assert.equal(lost.state.writes.length, 1);
    assert.ok(['OBSERVED_DESIRED_STATE', 'INDETERMINATE'].includes(item(a.r).outcome), item(a.r).outcome);
    assert.match(a.r.err, /OUTCOME_UNKNOWN/);
    assert.equal((await goStatus([...BASE, '--to', 'offline', '--execute'], stateWith({ status: 2 }, { statusMode: 'wall' }).state)).r.code, 76);
    assert.equal((await goStatus([...BASE, '--to', 'offline', '--execute'], stateWith({ status: 2 }, { statusMode: 'login' }).state)).r.code, 77);
});

test('a row without the parts the command decides on is SCHEMA_MISMATCH, and nothing is sent: no operations, a retyped status, rows that are not the one asked for', async () => {
    const noOps = stateWith({ status: 2 });
    noOps.state.noOperations = true;
    const a = await goStatus([...BASE, '--to', 'offline', '--execute'], noOps.state);
    assert.equal(a.r.code, 1);
    assert.match(a.r.err, /\[SCHEMA_MISMATCH\].*no operations/);
    assert.deepEqual(noOps.state.writes, []);
    const other = stateWith({ status: 2 }, { channelListMode: 'ignore-filters' });
    addChannel(other.state, { main: MAIN2, status: 2 });
    other.state.channels.delete(CH);
    const b = await goStatus([...BASE, '--to', 'offline', '--execute'], other.state);
    assert.equal(b.r.code, 1);
    assert.match(b.r.err, /\[SCHEMA_MISMATCH\].*not the channel product asked for/);
    assert.deepEqual(other.state.writes, []);
});

test('identity: another login than expected is exit 79, the platform sees the identity request only; no check says so on stderr', async () => {
    const { state } = stateWith({ status: 2 }, { shop: OTHER_SHOP });
    const o = await goStatus([...BASE, '--to', 'offline', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(o.r.code, 79);
    assert.deepEqual(pathsOf(o.p), [IDENTITY]);
    const n = await goStatus([...BASE, '--to', 'offline', '--execute'], stateWith({ status: 2 }).state);
    assert.match(n.r.err, /no identity check was requested for this write/);
});

const usage = async (go, argv, re) => {
    const { r, p } = await go(argv, freshState());
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, re);
    assert.deepEqual(p.requests, [], 'nothing was asked of the platform');
    assert.equal(p.made, 0, 'no transport was made');
};

test('usage errors, before any transport exists: the ids, --to, a channel id a JSON number cannot carry, --transport http, an --out that exists', async () => {
    await usage(goStatus, ['--channel-id', CH, '--to', 'offline'], /--product-id is required/);
    await usage(goStatus, ['--product-id', MAIN, '--to', 'offline'], /--channel-id is required/);
    await usage(goStatus, BASE, /--to is required: offline \(下架\) or online \(上架\)/);
    await usage(goStatus, [...BASE, '--to', 'off'], /--to must be "offline" or "online"/);
    await usage(goStatus, ['--product-id', MAIN, '--channel-id', '9007199254740993', '--to', 'offline'], /not a number JSON carries exactly.*Number\(channel_id\)/);
    await usage(goStatus, ['--product-id', MAIN, '--channel-id', '12345678901234567890', '--to', 'offline'], /not a number JSON carries exactly/);
    await usage(goStatus, ['--product-id', `${MAIN},${MAIN2}`, '--channel-id', CH, '--to', 'offline'], /at most 1 at a time/);
    await usage(goStatus, ['--product-id', 'x', '--channel-id', CH, '--to', 'offline'], /not an id/);
    await usage(goStatus, [...BASE, '--to', 'offline', '--transport', 'http'], /--transport http is not available for this write command/);
    const ok = await goStatus(['--product-id', MAIN, '--channel-id', '9007199254740991', '--to', 'offline'], freshState());
    assert.equal(ok.r.code, 0, 'the largest id a number carries exactly is not refused');
});

test('the help of 下架 / 上架 says what it is, which request, what the platform decides, that it was never run', () => {
    for (const part of ['WRITE: a preview unless --execute', '--to <state>', 'offline = 下架', 'update_channel_product_status', 'operation list', 'must_edit_before_online', 'NO_CHANGE_NEEDED', 'ONCE and never retried',
        'never run against the platform', 'grade B', 'never captured', '__token and _lid']) {
        assert.ok(status.help.includes(part), part);
    }
    assert.ok(['execute', 'expect-shop-id', 'to', 'product-id', 'channel-id', 'out'].every((o) => Object.hasOwn(status.options, o)));
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- 删除

test('a preview of a delete: the request with channel_id as a number, the state it is in, and — for an on-sale channel product — the platform\'s own refusal (请下架后删除)', async () => {
    const onSale = stateWith({ status: 2 });
    const a = await goDelete(BASE, onSale.state);
    assert.equal(a.r.code, 0, a.r.err);
    assert.deepEqual(pathsOf(a.p), [ROW]);
    assert.equal(item(a.r).blocked, true);
    assert.match(item(a.r).detail, /marks "delete" as disable.*如不再需要渠道品，请下架后删除/);
    const off = stateWith({ status: 0 });
    const b = await goDelete(BASE, off.state);
    assert.equal(item(b.r).blocked, false);
    assert.equal(JSON.stringify(b.r.json().channelGoods.requestBody), `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"appid":1,"_bid":"ffa_goods"}`);
    assert.deepEqual([item(b.r).currentValue, item(b.r).desiredValue], ['offline', 'deleted']);
    assert.deepEqual(off.state.writes, []);
    assert.match(b.r.json().channelGoods.wayBack, /cannot be undone/);
});

test('request fidelity and a run of a delete: the page\'s body, sent once, then a COMPLETE list answer without the row — VERIFIED_SUCCESS; there is no restore, and the result says so', async () => {
    const { state } = stateWith({ status: 0 });
    const { r, p } = await goDelete([...BASE, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [IDENTITY, ROW, ROW, REMOVE, ROW]);
    const sent = p.requests.find((x) => x.method === 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/remove_channel_product?appid=1&_bid=ffa_goods');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"appid":1,"_bid":"ffa_goods"}`);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, null, 'absence is the requested state');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(' '), /restore is empty on purpose/);
    assert.equal(state.channels.size, 0);
    assert.equal(r.json().sentAsDescribed, true);
});

test('a delete the platform\'s operation list does not offer is blocked and never sent: disabled, hidden, missing', async () => {
    for (const ops of [(ch) => opsOf(0).map((o) => (o.key === 'delete' ? { ...o, status: 'hidden' } : o)), () => opsOf(0).filter((o) => o.key !== 'delete')]) {
        const { state } = stateWith({ status: 0 });
        state.opsOverride = ops;
        const { r } = await goDelete([...BASE, '--execute'], state);
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'FAILED');
        assert.equal(item(r).notSent, true);
        assert.deepEqual(state.writes, []);
    }
});

test('a delete that the platform ignores leaves the row: ACCEPTED_UNVERIFIED after the waits, one write; one it refuses is FAILED with its words and no wait', async () => {
    const ignored = stateWith({ status: 0 }, { removeMode: 'ignored' });
    const a = await goDelete([...BASE, '--execute'], ignored.state);
    assert.equal(a.r.code, 1);
    assert.equal(item(a.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(a.sleeps, [2500, 4000, 6000]);
    assert.equal(ignored.state.writes.length, 1);
    const refuse = stateWith({ status: 0 }, { removeMode: 'refuse' });
    const b = await goDelete([...BASE, '--execute'], refuse.state);
    assert.equal(item(b.r).outcome, 'FAILED');
    assert.match(item(b.r).detail, /请先下架渠道品/);
    assert.deepEqual(b.sleeps, []);
});

test('"gone" is only ever a COMPLETE answer: a list that shows other rows but not this one, or an empty one with a total above 0, is not read as deleted', async () => {
    const other = stateWith({ status: 0 });
    addChannel(other.state, { main: MAIN2, status: 2 });
    other.state.onChannelList = (n) => { if (n === 3) other.state.channelListMode = 'ignore-filters'; };
    const a = await goDelete([...BASE, '--execute'], other.state);
    assert.equal(a.r.code, 1);
    assert.equal(item(a.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a.r).detail, /verification read failed: .*\[SCHEMA_MISMATCH\].*not the channel product asked for/);
    const total = stateWith({ status: 0 });
    total.state.onChannelList = (n) => { if (n === 3) total.state.channelListMode = 'bad-total'; };
    const b = await goDelete([...BASE, '--execute'], total.state);
    assert.equal(item(b.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b.r).detail, /verification read failed: .*\[SCHEMA_MISMATCH\]/);
    const notList = stateWith({ status: 0 });
    notList.state.onChannelList = (n) => { if (n === 3) notList.state.channelListMode = 'not-a-list'; };
    const c = await goDelete([...BASE, '--execute'], notList.state);
    assert.equal(item(c.r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('a delete: not found, a row changing between the read and the send (STATE_CONFLICT), a lost answer, a wall, a login, another login than expected', async () => {
    const empty = freshState();
    const a = await goDelete([...BASE, '--execute'], empty);
    assert.equal(item(a.r).outcome, 'FAILED');
    assert.equal(item(a.r).notSent, true);
    const moved = freshState();
    const ch = addChannel(moved, { status: 0 });
    moved.onChannelList = (n) => { if (n === 2) ch.status = 2; };
    const b = await goDelete([...BASE, '--execute'], moved);
    assert.equal(item(b.r).outcome, 'STATE_CONFLICT');
    assert.deepEqual(moved.writes, []);
    // the platform withdrawing the delete operation between the read and the send is a conflict too (as it is for 下架 / 上架), and nothing is sent
    const withdrawn = freshState();
    addChannel(withdrawn, { status: 0 });
    withdrawn.onChannelList = (n) => { if (n === 2) withdrawn.opsOverride = () => opsOf(0).map((o) => (o.key === 'delete' ? { ...o, status: 'disable', reason: '审核中不可删除' } : o)); };
    const w = await goDelete([...BASE, '--execute'], withdrawn);
    assert.equal(item(w.r).outcome, 'STATE_CONFLICT');
    assert.match(item(w.r).detail, /the platform now refuses it:.*审核中不可删除.*Nothing was sent/);
    assert.deepEqual(withdrawn.writes, []);
    assert.equal(w.r.json().platformWrites, 0);
    const lost = stateWith({ status: 0 }, { removeMode: 'lost' });
    const c = await goDelete([...BASE, '--execute'], lost.state);
    assert.equal(c.r.code, 1, 'a lost answer is never a clean success, even when the read-back shows the row gone');
    assert.equal(lost.state.writes.length, 1);
    assert.ok(['OBSERVED_DESIRED_STATE', 'INDETERMINATE'].includes(item(c.r).outcome), item(c.r).outcome);
    assert.equal((await goDelete([...BASE, '--execute'], stateWith({ status: 0 }, { removeMode: 'wall' }).state)).r.code, 76);
    assert.equal((await goDelete([...BASE, '--execute'], stateWith({ status: 0 }, { removeMode: 'login' }).state)).r.code, 77);
    const other = stateWith({ status: 0 }, { shop: OTHER_SHOP });
    const o = await goDelete([...BASE, '--execute', '--expect-shop-id', SHOP], other.state);
    assert.equal(o.r.code, 79);
    assert.deepEqual(pathsOf(o.p), [IDENTITY]);
});

test('usage errors of a delete, before any transport exists: the ids, a channel id a JSON number cannot carry, --transport http, an --out that exists', async () => {
    await usage(goDelete, ['--channel-id', CH], /--product-id is required/);
    await usage(goDelete, ['--product-id', MAIN], /--channel-id is required/);
    await usage(goDelete, ['--product-id', MAIN, '--channel-id', '9007199254740993'], /not a number JSON carries exactly/);
    await usage(goDelete, [...BASE, '--transport', 'http'], /--transport http is not available for this write command/);
});

test('the help of a delete says it cannot be undone, which request, what the platform decides, that it was never run', () => {
    for (const part of ['A DELETE CANNOT BE UNDONE', 'remove_channel_product', 'operation list', '请下架后删除', 'ONCE and never retried', 'COMPLETE answer', 'NO restore', 'never run against the platform', 'grade B', 'never captured',
        '__token and _lid']) {
        assert.ok(del.help.includes(part), part);
    }
    assert.ok(['execute', 'expect-shop-id', 'product-id', 'channel-id', 'out'].every((o) => Object.hasOwn(del.options, o)));
});

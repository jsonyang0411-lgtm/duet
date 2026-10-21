import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as bind from '../src/commands/fxg/channel-goods-bind.mjs';
import {
    CHANNEL_IDS, MAIN, OTHER_SHOP, SHOP, UIDS, addChannel, channelPlatform, freshState, opsOf, pathsOf, runCli,
} from './fxg-channel-goods-platform.mjs';

// fxg channel-goods-bind through the real dispatch, a real PageTransport over a fake DevTools connection and a stateful fake platform that answers only in the shapes the page's code reads.
// Every id, name and number here is made up (the UIDs are the fake's).

const COMMANDS = { fxg: { 'channel-goods-bind': bind } };
const CH = CHANNEL_IDS[0];
const [U1, U2, U3, U4, U5] = UIDS;
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const ROW = 'GET /product/tproduct/list_channel_product';
const DETAIL = 'GET /product/tproduct/authors/detail';
const BOUND = 'GET /product/tproduct/authors/bind';
const BYIDS = 'GET /product/tproduct/authors/byIds';
const SPECIAL = 'GET /product/tproduct/authors/special';
const BIND = 'POST /product/tproduct/authors/bind';
const BASE = ['--product-id', MAIN, '--channel-id', CH];

/** A state with one channel product (on sale, 达人带货, nobody bound unless `bound` says). */
const stateWith = (opts = {}, over = {}) => {
    const state = freshState(over);
    const ch = addChannel(state, opts);
    return { state, ch };
};
const go = async (argv, state, env = {}) => {
    const p = channelPlatform(state);
    const sleeps = [];
    const r = await runCli(['fxg', 'channel-goods-bind', ...argv], p, COMMANDS, { env, sleeps });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state, sleeps };
};
const item = (r, id) => r.json().items.find((it) => it.targetId === id);
const body = (obj) => JSON.stringify(obj);
const T = ({ authors, add = [], del = [], excl = false, all = false }) => `{"productID":"${MAIN}","channelID":"${CH}","channelType":4,"authorIDs":${body(authors)},"isSpecial":${excl},"isSelfAll":${all},"addAuthorIDs":${body(add)},"delAuthorIDs":${body(del)},"is_new":${!excl},"appid":1,"_bid":"ffa_goods"}`;
const W = ({ authors, excl = false }) => `{"productID":"${MAIN}","channelID":"${CH}","channelType":4,"authorIDs":${body(authors)},"isSpecial":${excl},"isSelfAll":false,"is_new":false,"appid":1,"_bid":"ffa_goods"}`;
const posts = (p) => p.requests.filter((x) => x.method === 'POST');

test('a preview reads the channel product\'s row, the details, the bound talents and the UID check, writes nothing, and shows the body a run would send; the targets are the UIDs', async () => {
    const { state } = stateWith({ bound: [U1] });
    const { r, p } = await go([...BASE, '--uid', `${U2},${U3}`], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [ROW, DETAIL, BOUND, BYIDS]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.currentValue, it.desiredValue, it.outcome]), [['author_id', U2, 'not-bound', 'bound', 'PREVIEW'], ['author_id', U3, 'not-bound', 'bound', 'PREVIEW']]);
    assert.equal(JSON.stringify(res.channelGoods.requestBody), T({ authors: [U1, U2, U3], add: [U2, U3] }));
    assert.equal(res.channelGoods.path, 'custom talents (the page\'s block T)');
    assert.deepEqual([res.channelGoods.boundBefore, res.channelGoods.exclusive, res.channelGoods.alreadyBound, res.channelGoods.notBound], [1, false, [], []]);
    assert.deepEqual(res.channelGoods.detail, { isSpecial: false, isCreated: true, scope: 0, channels: 0 });
    assert.deepEqual(Object.fromEntries(state.lastBoundQuery), { page: '1', pageSize: '-1', channelID: CH, productID: MAIN, channelType: '4', appid: '1', _bid: 'ffa_goods' });
    assert.deepEqual(Object.fromEntries(state.lastByIds), { channelID: CH, productID: MAIN, channelType: '4', IDs: `${U2},${U3}`, appid: '1', _bid: 'ffa_goods' });
    assert.equal(res.restoreAgreement, undefined, 'nothing may have changed, so there is nothing to give back');
});

test('request fidelity, adding: the page\'s block T body, literally — channelID as text, authorIDs every talent bound after the change, the add list, is_new true — and nothing the page\'s SDK adds', async () => {
    const { state } = stateWith({ bound: [U1] });
    const { r, p } = await go([...BASE, '--uid', `${U2},${U3}`, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = posts(p)[0];
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/authors/bind?appid=1&_bid=ffa_goods');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, T({ authors: [U1, U2, U3], add: [U2, U3] }));
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(added in state.writes[0].body, false, added);
    assert.deepEqual(pathsOf(p), [ROW, DETAIL, BOUND, BYIDS, BOUND, DETAIL, BIND, BOUND], 'the list and the scope are read again right before the send, and the list once more as the read-back');
    assert.deepEqual([item(r, U2).outcome, item(r, U3).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().sentAsDescribed, true);
    assert.deepEqual(state.channels.get(CH).bound, [U1, U2, U3]);
});

test('removing: the removed talent is in delAuthorIDs and out of authorIDs; the restore is an agreement that adds it back', async () => {
    const { state } = stateWith({ bound: [U1, U2, U3] });
    const { r, p } = await go([...BASE, '--remove-uid', U2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, T({ authors: [U1, U3], del: [U2] }));
    assert.deepEqual(pathsOf(p), [ROW, DETAIL, BOUND, BOUND, DETAIL, BIND, BOUND], 'no UID check without a talent to add');
    assert.equal(item(r, U2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r, U2).currentValue, item(r, U2).desiredValue, item(r, U2).observedValue], ['bound', 'not-bound', 'not-bound']);
    assert.deepEqual(r.json().restoreAgreement, { productId: MAIN, channelId: CH, add: [U2], remove: [] });
    assert.deepEqual(state.channels.get(CH).bound, [U1, U3]);
});

test('adding and removing in one run: one body with both lists, the whole list after the change, each talent its own outcome, a restore that swaps them', async () => {
    const { state } = stateWith({ bound: [U1, U2] });
    const { r, p } = await go([...BASE, '--uid', U3, '--remove-uid', U1, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, T({ authors: [U2, U3], add: [U3], del: [U1] }));
    assert.deepEqual([item(r, U3).outcome, item(r, U1).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(r.json().restoreAgreement, { productId: MAIN, channelId: CH, add: [U1], remove: [U3] });
});

test('the restore agreement is accepted by the command: running it puts the binding back, and its own restore is the first run again', async () => {
    const { state } = stateWith({ bound: [U1] });
    const first = await go([...BASE, '--uid', U2, '--execute'], state);
    assert.equal(first.r.code, 0, first.r.err);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-bind-')), 'restore.json');
    fs.writeFileSync(file, JSON.stringify(first.r.json().restoreAgreement));
    const back = await go(['--agreement', file, '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.deepEqual(state.channels.get(CH).bound, [U1]);
    assert.equal(item(back.r, U2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(back.r.json().restoreAgreement, { productId: MAIN, channelId: CH, add: [U2], remove: [] });
});

test('a talent that is already bound is NO_CHANGE_NEEDED and is not sent; the request still names every bound talent in authorIDs; a run of only such talents sends nothing and exits 0', async () => {
    const { state } = stateWith({ bound: [U1, U2] });
    const { r, p } = await go([...BASE, '--uid', `${U2},${U3}`, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, T({ authors: [U1, U2, U3], add: [U3] }));
    assert.deepEqual([item(r, `already-bound:${U2}`).outcome, item(r, U3).outcome], ['NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS']);
    assert.deepEqual(r.json().channelGoods.alreadyBound, [U2]);
    const only = stateWith({ bound: [U1] });
    const none = await go([...BASE, '--uid', U1, '--execute'], only.state);
    assert.equal(none.r.code, 0);
    assert.equal(none.r.json().overall, 'NO_CHANGE');
    assert.deepEqual(only.state.writes, []);
    assert.equal(none.r.json().platformWrites, 0);
    assert.ok(!pathsOf(none.p).includes(BYIDS), 'a talent that is bound already is not asked about');
});

test('a talent to remove that is not bound is not found: FAILED, notSent, never in the request; the others go on', async () => {
    const { state } = stateWith({ bound: [U1] });
    const { r, p } = await go([...BASE, '--remove-uid', `${U1},${U4}`, '--execute'], state);
    assert.equal(item(r, U4).outcome, 'FAILED');
    assert.equal(item(r, U4).notSent, true);
    assert.match(item(r, U4).detail, /not bound to this channel product, so there is nothing to remove/);
    assert.equal(item(r, U1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(posts(p)[0].body, T({ authors: [], del: [U1] }));
    assert.equal(r.code, 1, 'a target that was not found makes the run PARTIAL');
    assert.doesNotMatch(posts(p)[0].body, new RegExp(U4));
});

test('the platform\'s UID check blocks a UID with its reasons — already bound to another channel product, no active commission plan, unknown: the other UIDs go on and the body leaves the refused one out', async () => {
    const state = freshState();
    addChannel(state, {});
    state.authors.set(U2, { ok: false, reason: '该达人已绑定该商品的其他渠道商品' });
    state.authors.set(U3, { ok: false });
    const { r, p } = await go([...BASE, '--uid', `${U2},${U3},${U4},${U5}`.replace(U5, UIDS[1].replace(/2$/, '9')), '--execute'], state);
    assert.deepEqual([item(r, U2).outcome, item(r, U3).outcome, item(r, U4).outcome], ['FAILED', 'FAILED', 'VERIFIED_SUCCESS']);
    assert.match(item(r, U2).detail, /the platform refuses this UID \(authors\/byIds\): 该达人已绑定该商品的其他渠道商品/);
    assert.match(item(r, U3).detail, /达人暂无生效中的佣金策略/);
    assert.equal(item(r, U2).notSent, true);
    assert.equal(posts(p)[0].body, T({ authors: [U4], add: [U4] }));
    const unknown = r.json().items.find((it) => it.targetId.endsWith('9'));
    assert.match(unknown.detail, /达人不存在/);
    assert.equal(r.code, 1);
});

test('a UID the platform says nothing about (neither failed nor legal) is SCHEMA_MISMATCH and nothing is sent: the page would drop it silently', async () => {
    const { state } = stateWith({});
    state.byIdsMode = 'silent';
    const { r } = await go([...BASE, '--uid', `${U1},${U2}`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*does not say anything about UID/);
    assert.deepEqual(state.writes, []);
    const wrong = stateWith({});
    wrong.state.byIdsMode = 'wrong-id';
    const w = await go([...BASE, '--uid', U1, '--execute'], wrong.state);
    assert.match(w.r.err, /\[SCHEMA_MISMATCH\].*names another talent/);
    assert.deepEqual(wrong.state.writes, []);
});

test('a talent as a JSON number in the platform\'s list goes back as the number the platform gave; one the platform checked as text goes as text', async () => {
    const { state } = stateWith({ bound: [U1] });
    state.numericAuthors = true;
    const { r, p } = await go([...BASE, '--uid', U2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, `{"productID":"${MAIN}","channelID":"${CH}","channelType":4,"authorIDs":[${U1},"${U2}"],"isSpecial":false,"isSelfAll":false,"addAuthorIDs":["${U2}"],"delAuthorIDs":[],"is_new":true,"appid":1,"_bid":"ffa_goods"}`);
    assert.equal(item(r, U2).outcome, 'VERIFIED_SUCCESS');
});

// ---- 专属达人带货: exactly one talent, and only while none is bound

test('an exclusive channel product takes exactly one talent: the body is the page\'s block T with isSpecial true and is_new false', async () => {
    const { state } = stateWith({ exclusive: true });
    const { r, p } = await go([...BASE, '--uid', U1, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, T({ authors: [U1], add: [U1], excl: true }));
    assert.equal(item(r, U1).outcome, 'VERIFIED_SUCCESS');
});

test('an exclusive channel product refuses several talents, and a second talent while one is bound (the page disables 添加达人); removing the bound one in the same run allows a replacement', async () => {
    const several = stateWith({ exclusive: true });
    const s = await go([...BASE, '--uid', `${U1},${U2}`, '--execute'], several.state);
    assert.deepEqual([item(s.r, U1).outcome, item(s.r, U2).outcome], ['FAILED', 'FAILED']);
    assert.match(item(s.r, U1).detail, /takes exactly one 达人/);
    assert.deepEqual(several.state.writes, []);
    const bound = stateWith({ exclusive: true, bound: [U1] });
    const b = await go([...BASE, '--uid', U2, '--execute'], bound.state);
    assert.equal(item(b.r, U2).outcome, 'FAILED');
    assert.match(item(b.r, U2).detail, /already has its one 达人 bound/);
    assert.deepEqual(bound.state.writes, []);
    const swap = stateWith({ exclusive: true, bound: [U1] });
    const w = await go([...BASE, '--uid', U2, '--remove-uid', U1, '--execute'], swap.state);
    assert.equal(w.r.code, 0, w.r.err);
    assert.equal(posts(w.p)[0].body, T({ authors: [U2], add: [U2], del: [U1], excl: true }));
    assert.deepEqual(swap.state.channels.get(CH).bound, [U2]);
});

test('replacing the one talent of a 专属 channel product is one change: when the new talent is refused the removal is not sent alone; on a channel product that is not 专属 the removal still goes', async () => {
    const swap = stateWith({ exclusive: true, bound: [U1] });
    swap.state.authors.set(U2, { ok: false, reason: '达人暂无生效中的佣金策略' });
    const s = await go([...BASE, '--uid', U2, '--remove-uid', U1, '--execute'], swap.state);
    assert.equal(s.r.code, 1);
    assert.equal(item(s.r, U2).outcome, 'FAILED');
    assert.match(item(s.r, U2).detail, /达人暂无生效中的佣金策略/);
    assert.equal(item(s.r, U1).outcome, 'FAILED');
    assert.match(item(s.r, U1).detail, /must not be left without its talent: the removal is not sent alone/);
    assert.equal(item(s.r, U1).notSent, true);
    assert.deepEqual(swap.state.writes, []);
    assert.deepEqual(swap.state.channels.get(CH).bound, [U1], 'the old talent is still bound');
    const plain = stateWith({ bound: [U1] });
    plain.state.authors.set(U2, { ok: false, reason: '达人暂无生效中的佣金策略' });
    const p = await go([...BASE, '--uid', U2, '--remove-uid', U1, '--execute'], plain.state);
    assert.equal(item(p.r, U2).outcome, 'FAILED');
    assert.equal(item(p.r, U1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(posts(p.p)[0].body, T({ authors: [], del: [U1] }));
    assert.deepEqual(plain.state.channels.get(CH).bound, []);
});

// ---- the 联盟 exclusive-plan path (the page's block w)

test('when the product has an exclusive plan in 联盟 the talents must be among its candidates: the body is the page\'s block w (the whole selection, no lists), and each UID is looked up by a read of its own', async () => {
    const { state } = stateWith({ bound: [U1] }, { authorsDetail: { isSpecial: true, scope: 1, channels: 0, isCreated: true }, special: new Set([U2]) });
    const { r, p } = await go([...BASE, '--uid', `${U2},${U3}`, '--execute'], state);
    assert.deepEqual(pathsOf(p).slice(0, 6), [ROW, DETAIL, BOUND, BYIDS, SPECIAL, SPECIAL]);
    assert.equal(item(r, U2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, U3).outcome, 'FAILED');
    assert.match(item(r, U3).detail, /exclusive plan in 联盟.*not one of them/);
    assert.equal(posts(p)[0].body, W({ authors: [U1, U2] }));
    assert.equal(r.json().channelGoods.path, 'chosen from the 专属达人 candidates (the page\'s block w: the product has an exclusive plan in 联盟)');
    assert.equal(r.code, 1);
});

test('on the 联盟 path an exclusive channel product sends isSpecial as its flag; removing a talent is the selection without it; more than 50 UIDs are refused (each is a read)', async () => {
    const { state } = stateWith({ exclusive: true, bound: [U1] }, { authorsDetail: { isSpecial: true, scope: 1, channels: 0 }, special: new Set([U2]) });
    const { r, p } = await go([...BASE, '--uid', U2, '--remove-uid', U1, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, W({ authors: [U2], excl: true }));
    const gone = stateWith({ bound: [U1, U2] }, { authorsDetail: { isSpecial: true, scope: 1, channels: 0 } });
    const g = await go([...BASE, '--remove-uid', U1, '--execute'], gone.state);
    assert.equal(posts(g.p)[0].body, W({ authors: [U2] }));
    assert.equal(item(g.r, U1).outcome, 'VERIFIED_SUCCESS', 'a removal is read back from the list, whose request does not name it');
    const many = Array.from({ length: 51 }, (_, i) => String(5200000000000000 + i));
    const big = stateWith({}, { authorsDetail: { isSpecial: true, scope: 1, channels: 0 } });
    for (const u of many) big.state.authors.set(u, { ok: true });
    const b = await go([...BASE, '--uid', many.join(','), '--execute'], big.state);
    assert.equal(b.r.code, 1);
    assert.match(item(b.r, many[0]).detail, /at most 50 a run/);
    assert.equal(big.state.reads.special ?? 0, 0);
    assert.deepEqual(big.state.writes, []);
});

// ---- 全部达人

test('all creators: the page\'s block T with isSelfAll true, empty add / del lists and the talents bound now; the read-back is the scope turning to 1 or 3', async () => {
    const { state } = stateWith({ bound: [U1] }, { authorsDetail: { isSpecial: false, scope: 2, channels: 0, isCreated: true }, bind: 'ok-all-scope' });
    const { r, p } = await go([...BASE, '--all-creators', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, T({ authors: [U1], all: true }));
    assert.deepEqual(pathsOf(p), [ROW, DETAIL, BOUND, DETAIL, BOUND, BIND, DETAIL], 'the scope and the bound list (the request names it) are read again right before the send');
    assert.deepEqual([item(r, CH).targetKind, item(r, CH).currentValue, item(r, CH).desiredValue, item(r, CH).observedValue, item(r, CH).outcome], ['channel_id', 'scope 2, channels 0', 'all-creators', 'all-creators', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().channelGoods.scopeAfter, 3);
    assert.deepEqual(r.json().restore, [], 'a 全部达人 switch has no restore');
    assert.equal(r.json().restoreAgreement, undefined);
    assert.match(r.json().notes.join(' '), /restore is empty on purpose/);
    assert.match(r.json().restoreNote, /no restore/);
});

test('a list of UIDs on a channel product whose scope reads 全部达人 (1 or 3, not 专属) takes it out of 全部达人: refused unless --leave-all-creators says so, for adding and for removing, in a preview and in a run', async () => {
    for (const scope of [1, 3]) {
        const make = () => stateWith({ bound: [U1] }, { authorsDetail: { isSpecial: false, scope, channels: 0, isCreated: true } });
        for (const argv of [['--uid', U2], ['--remove-uid', U1], ['--uid', U2, '--remove-uid', U1]]) {
            const preview = make();
            const p = await go([...BASE, ...argv], preview.state);
            assert.equal(p.r.code, 0, p.r.err);
            const blocked = p.r.json().items.filter((it) => it.blocked);
            assert.equal(blocked.length, argv.filter((a) => a.startsWith('--')).length, `scope ${scope} ${argv.join(' ')}`);
            for (const it of blocked) assert.match(it.detail, new RegExp(`reads 全部达人 \\(authors/detail scope ${scope}\\).*Pass --leave-all-creators.*--all-creators`));
            assert.equal(p.r.json().channelGoods.leavesAllCreators, true);
            const run = make();
            const g = await go([...BASE, ...argv, '--execute'], run.state);
            assert.equal(g.r.code, 1);
            assert.ok(g.r.json().items.every((it) => it.outcome === 'FAILED' && it.notSent === true), `scope ${scope} ${argv.join(' ')}`);
            assert.deepEqual(run.state.writes, []);
        }
    }
    // not refused: a scope that does not read 全部达人, 专属 (one talent, no radio), the 联盟 block w (no radio)
    for (const [opts, detail] of [[{}, { isSpecial: false, scope: 0, channels: 0 }], [{}, { isSpecial: false, scope: 2, channels: 1 }], [{ exclusive: true }, { isSpecial: false, scope: 1, channels: 0 }]]) {
        const ok = stateWith(opts, { authorsDetail: { ...detail, isCreated: true } });
        const g = await go([...BASE, '--uid', U1], ok.state);
        assert.equal(item(g.r, U1).blocked, false, JSON.stringify([opts, detail]));
        assert.equal(g.r.json().channelGoods.leavesAllCreators, false);
    }
    const special = stateWith({}, { authorsDetail: { isSpecial: true, scope: 1, channels: 0, isCreated: true }, special: new Set([U1]) });
    assert.equal(item((await go([...BASE, '--uid', U1], special.state)).r, U1).blocked, false);
});

test('--leave-all-creators lets the run go: the body is isSelfAll false with the list, the preview, the result and stderr say that the channel product leaves 全部达人, and the way back is --all-creators (restoreAgreement, restoreCommand), not the swapped lists', async () => {
    const { state } = stateWith({ bound: [] }, { authorsDetail: { isSpecial: false, scope: 1, channels: 0, isCreated: true } });
    const preview = await go([...BASE, '--uid', U2, '--leave-all-creators'], state);
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r, U2).blocked, false);
    assert.equal(preview.r.json().channelGoods.leavesAllCreators, true);
    assert.match(preview.r.json().channelGoods.warnings.join(' '), /takes the channel product OUT of 全部达人 \(authors\/detail scope 1\).*isSelfAll false.*--all-creators/);
    assert.match(preview.r.err, /warning: this run takes the channel product OUT of 全部达人/);
    const run = stateWith({ bound: [] }, { authorsDetail: { isSpecial: false, scope: 1, channels: 0, isCreated: true } });
    const { r, p } = await go([...BASE, '--uid', U2, '--leave-all-creators', '--execute'], run.state);
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(p)[0].body, T({ authors: [U2], add: [U2] }), 'isSelfAll false with the list after the change');
    assert.equal(item(r, U2).outcome, 'VERIFIED_SUCCESS');
    const res = r.json();
    assert.deepEqual(res.restoreAgreement, { productId: MAIN, channelId: CH, allCreators: true });
    assert.equal(res.channelGoods.restoreCommand, `dy fxg channel-goods-bind --product-id ${MAIN} --channel-id ${CH} --all-creators --execute`);
    assert.match(res.restoreNote, /took the channel product out of 全部达人.*swapped add \/ remove lists in `restore` alone would not bring 全部达人 back/);
    assert.deepEqual(res.restore, [{ targetId: U2, to: 'not-bound', from: 'bound' }], 'the per-target restore is still there');
    // the restore agreement is one the command reads: 全部达人, no lists
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cg-leave-')), 'restore.json');
    fs.writeFileSync(file, JSON.stringify(res.restoreAgreement));
    const back = bind.readBindRequest({ agreement: file });
    assert.deepEqual([back.allCreators, back.add, back.remove, back.leaveAllCreators], [true, [], [], false]);
    // a run that does not leave 全部达人 keeps the swapped lists as its restore, flag or not
    const plain = stateWith({ bound: [U1] });
    const q = await go([...BASE, '--uid', U2, '--leave-all-creators', '--execute'], plain.state);
    assert.equal(q.r.json().channelGoods.leavesAllCreators, false);
    assert.deepEqual(q.r.json().restoreAgreement, { productId: MAIN, channelId: CH, add: [], remove: [U2] });
    assert.equal(q.r.json().channelGoods.warnings, undefined);
});

test('--leave-all-creators: it contradicts --all-creators, it is an agreement key too (a boolean), it needs a UID to mean anything, and the help says what it does', async () => {
    await assert.rejects(async () => bind.readBindRequest({ 'product-id': MAIN, 'channel-id': CH, 'all-creators': true, 'leave-all-creators': true }), /contradict each other/);
    assert.equal(bind.readBindRequest({ 'product-id': MAIN, 'channel-id': CH, uid: U1, 'leave-all-creators': true }).leaveAllCreators, true);
    assert.equal(bind.readBindRequest({ 'product-id': MAIN, 'channel-id': CH, uid: U1 }).leaveAllCreators, false);
    assert.throws(() => bind.readBindRequest({ 'product-id': MAIN, 'channel-id': CH, 'leave-all-creators': true }), /nothing to do/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-leave-'));
    const file = (o) => { const f = path.join(dir, `${Math.random().toString(16).slice(2)}.json`); fs.writeFileSync(f, JSON.stringify(o)); return f; };
    assert.equal(bind.readBindRequest({ agreement: file({ productId: MAIN, channelId: CH, add: [U1], leaveAllCreators: true }) }).leaveAllCreators, true);
    assert.throws(() => bind.readBindRequest({ agreement: file({ productId: MAIN, channelId: CH, add: [U1], leaveAllCreators: 'yes' }) }), /"leaveAllCreators" must be true or false/);
    assert.throws(() => bind.readBindRequest({ agreement: file({ productId: MAIN, channelId: CH, add: [U1] }), 'leave-all-creators': true }), /--leave-all-creators/);
    for (const part of ['--leave-all-creators', 'OUT of 全部达人', 'isSelfAll false', '--all-creators (the swapped lists']) assert.ok(bind.help.includes(part), part);
});

test('all creators is refused where the page refuses it: an exclusive channel product, scope 2 with channels above 0, a scope or channels the platform did not say', async () => {
    const excl = stateWith({ exclusive: true });
    const e = await go([...BASE, '--all-creators', '--execute'], excl.state);
    assert.equal(item(e.r, CH).outcome, 'FAILED');
    assert.match(item(e.r, CH).detail, /no 全部达人 for a 专属达人带货/);
    const twice = stateWith({}, { authorsDetail: { isSpecial: false, scope: 2, channels: 1 } });
    const t = await go([...BASE, '--all-creators', '--execute'], twice.state);
    assert.match(item(t.r, CH).detail, /已设置全部达人生效的渠道商品，不可重复设置/);
    const none = stateWith({}, { authorsDetail: { isSpecial: false } });
    const n = await go([...BASE, '--all-creators', '--execute'], none.state);
    assert.match(item(n.r, CH).detail, /did not say scope and channels/);
    const plan = stateWith({}, { authorsDetail: { isSpecial: true, scope: 1, channels: 0, isCreated: true } });
    const k = await go([...BASE, '--all-creators', '--execute'], plan.state);
    assert.equal(item(k.r, CH).outcome, 'FAILED');
    assert.match(item(k.r, CH).detail, /exclusive plan in 联盟.*block w.*no 全部达人/);
    for (const x of [excl, twice, none, plan]) assert.deepEqual(x.state.writes, []);
    // scope 2 with no other channel product, and scope 1 / 3, are not refused
    for (const detail of [{ scope: 2, channels: 0 }, { scope: 1, channels: 5 }, { scope: 3, channels: 1 }]) {
        const ok = stateWith({}, { authorsDetail: { isSpecial: false, ...detail } });
        const g = await go([...BASE, '--all-creators'], ok.state);
        assert.equal(item(g.r, CH).blocked, false, JSON.stringify(detail));
    }
});

test('all creators on a channel product that already reads 全部达人 before the write: a clean answer is only ACCEPTED_UNVERIFIED — the read cannot show this write did anything; a scope that does not change after the write says so', async () => {
    const already = stateWith({}, { authorsDetail: { isSpecial: false, scope: 3, channels: 0 }, bind: 'ok' });
    const a = await go([...BASE, '--all-creators', '--execute'], already.state);
    assert.equal(a.r.code, 1);
    assert.equal(item(a.r, CH).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a.r, CH).detail, /it already read 全部达人 before the write/);
    assert.deepEqual(a.sleeps, [], 'no wait: it already read so');
    const ignored = stateWith({}, { authorsDetail: { isSpecial: false, scope: 2, channels: 0 }, bind: 'ok' });
    const i = await go([...BASE, '--all-creators', '--execute'], ignored.state);
    assert.equal(item(i.r, CH).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(i.r, CH).detail, /scope 2: not 全部达人/);
    assert.deepEqual(i.sleeps, [2500, 4000, 6000]);
});

test('a 全部达人 request whose answer lists refused talents is an answer the run cannot attribute (no talent is a target of it): the target is not called accepted, and the talents are in the result', async () => {
    const state = freshState({ authorsDetail: { isSpecial: false, scope: 2, channels: 0 }, bind: 'failed', bindFailed: U4 });
    addChannel(state, {});
    const { r } = await go([...BASE, '--all-creators', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, CH).outcome, 'INDETERMINATE');
    assert.match(item(r, CH).detail, /which was not a target of this write/);
    assert.deepEqual(r.json().channelGoods.failedTalents.map((f) => f.uid), [U4]);
    assert.equal(state.writes.length, 1);
});

// ---- the row's own `edit` operation (the 渠道商品管理 page offers 编辑达人 only where it is enabled; the create page's binding step does not ask)

test('the row\'s edit operation disabled or missing is a warning in the result and on stderr, not a stop: the write goes and the platform answers it', async () => {
    const off = stateWith({ bound: [U1] });
    off.state.opsOverride = (ch) => opsOf(ch.status).map((o) => (o.key === 'edit' ? { ...o, status: 'disable', reason: '审核中不可编辑' } : o));
    const a = await go([...BASE, '--uid', U2, '--execute'], off.state);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r, U2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(a.r.json().channelGoods.editOperation, { status: 'disable', reason: '审核中不可编辑' });
    assert.match(a.r.json().channelGoods.warnings.join(' '), /marks "edit" as disable \(审核中不可编辑\).*would not offer 编辑达人.*not stopped by it/);
    assert.match(a.r.err, /warning: the platform's operation list for this channel product marks "edit" as disable/);
    assert.equal(a.state.writes.length, 1);
    const none = stateWith({});
    none.state.opsOverride = (ch) => opsOf(ch.status).filter((o) => o.key !== 'edit');
    const m = await go([...BASE, '--uid', U1], none.state);
    assert.deepEqual(m.r.json().channelGoods.editOperation, { present: false });
    assert.match(m.r.json().channelGoods.warnings.join(' '), /has no "edit" operation/);
    const fine = stateWith({});
    const f = await go([...BASE, '--uid', U1], fine.state);
    assert.deepEqual(f.r.json().channelGoods.editOperation, { status: 'enable', reason: '' });
    assert.equal(f.r.json().channelGoods.warnings, undefined);
    const bare = stateWith({}, { noOperations: true });
    const n = await go([...BASE, '--uid', U1], bare.state);
    assert.equal(n.r.json().channelGoods.editOperation, null, 'a row without operations says nothing about edit');
    assert.equal(n.r.json().channelGoods.warnings, undefined);
});

// ---- what stops the run before anything is sent

test('a row without is_kol_exclusive is SCHEMA_MISMATCH for a bind (the flag picks the page\'s block and is_new): nothing is sent', async () => {
    const { state } = stateWith({}, { listRowEdit: 'no-exclusive' });
    const { r } = await go([...BASE, '--uid', U1, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*no is_kol_exclusive/);
    assert.deepEqual(state.writes, []);
});

test('a channel product that is not 达人带货 / 专属达人带货 (商家自卖, type 3) is blocked with the reason; one that does not exist is not found; neither is written', async () => {
    const shop = stateWith({ type: 3 });
    const s = await go([...BASE, '--uid', U1, '--execute'], shop.state);
    assert.equal(s.r.code, 1);
    assert.equal(item(s.r, U1).outcome, 'FAILED');
    assert.match(item(s.r, U1).detail, /channel product of type 3 \(商家自卖\).*binds the shop's own accounts, not 达人/);
    assert.deepEqual(pathsOf(s.p), [ROW]);
    assert.deepEqual(shop.state.writes, []);
    const all = await go([...BASE, '--all-creators', '--execute'], shop.state);
    assert.match(item(all.r, CH).detail, /binds the shop's own accounts/);
    const gone = freshState();
    const g = await go([...BASE, '--uid', U1, '--execute'], gone);
    assert.equal(item(g.r, U1).outcome, 'FAILED');
    assert.equal(item(g.r, U1).notSent, true);
    assert.match(item(g.r, U1).detail, /no channel product with this id under this main product/);
    assert.deepEqual(gone.writes, []);
});

test('a bound list shorter than the total the answer reports is not complete: nothing is sent when it is read first, when it is read again right before the send; after the write it only makes the read-back unverified', async () => {
    const make = (when) => {
        const state = freshState();
        addChannel(state, { bound: [U1, U2] });
        state.onBound = (n) => { if (n === when) state.boundMode = 'short'; };
        return state;
    };
    const first = make(1);
    const a = await go([...BASE, '--uid', U3, '--execute'], first);
    assert.equal(a.r.code, 1);
    assert.match(a.r.err, /\[SCHEMA_MISMATCH\].*lists 1 talent\(s\) but reports data\.total 2: the list is not complete/);
    assert.deepEqual(first.writes, []);
    assert.deepEqual(pathsOf(a.p), [ROW, DETAIL, BOUND]);
    const again = make(2);
    const b = await go([...BASE, '--uid', U3, '--execute'], again);
    assert.equal(b.r.code, 1);
    assert.equal(item(b.r, U3).outcome, 'STATE_CONFLICT');
    assert.match(item(b.r, U3).detail, /could not re-confirm current state: \[SCHEMA_MISMATCH\].*the list is not complete/);
    assert.deepEqual(again.writes, []);
    assert.equal(b.r.json().platformWrites, 0);
    // a 全部达人 request names the list too
    const all = freshState({ authorsDetail: { isSpecial: false, scope: 2, channels: 0 } });
    addChannel(all, { bound: [U1, U2] });
    all.onBound = (n) => { if (n === 2) all.boundMode = 'short'; };
    const c = await go([...BASE, '--all-creators', '--execute'], all);
    assert.equal(item(c.r, CH).outcome, 'STATE_CONFLICT');
    assert.deepEqual(all.writes, []);
    // after the write the short list is no proof of a removal: the read-back is not verified (a talent hiding behind the cut must not read as removed)
    const late = make(3);
    const d = await go([...BASE, '--remove-uid', U2, '--execute'], late);
    assert.equal(late.writes.length, 1);
    assert.notEqual(item(d.r, U2).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(d.r, U2).detail, /the list is not complete/);
});

test('a total given as a text of digits is the same count: a short list against it is not complete either, and nothing is sent', async () => {
    const state = freshState();
    addChannel(state, { bound: [U1, U2] });
    state.boundMode = 'short-text';
    const { r } = await go([...BASE, '--uid', U3, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*lists 1 talent\(s\) but reports data\.total 2: the list is not complete/);
    assert.deepEqual(state.writes, []);
});

test('a list of UIDs re-reads the scope right before the send: one that moved to 全部达人 since the first read (or away from it) is STATE_CONFLICT, nothing sent', async () => {
    // into 全部达人: the run was planned without --leave-all-creators and would now take the channel product out of it
    const into = freshState({ authorsDetail: { isSpecial: false, scope: 0, channels: 0, isCreated: true } });
    addChannel(into, { bound: [U1] });
    into.onDetail = (n) => { if (n === 2) into.authorsDetail = { ...into.authorsDetail, scope: 1 }; };
    const a = await go([...BASE, '--uid', U2, '--execute'], into);
    assert.equal(item(a.r, U2).outcome, 'STATE_CONFLICT');
    assert.match(item(a.r, U2).detail, /scope moved between the first read and the send \(authors\/detail scope 0 then, 1 now\)/);
    assert.deepEqual(into.writes, []);
    // out of 全部达人: --leave-all-creators was given for a scope that no longer reads 全部达人
    const out = freshState({ authorsDetail: { isSpecial: false, scope: 3, channels: 0, isCreated: true } });
    addChannel(out, { bound: [U1] });
    out.onDetail = (n) => { if (n === 2) out.authorsDetail = { ...out.authorsDetail, scope: 2 }; };
    const b = await go([...BASE, '--uid', U2, '--leave-all-creators', '--execute'], out);
    assert.equal(item(b.r, U2).outcome, 'STATE_CONFLICT');
    assert.deepEqual(out.writes, []);
    // a scope that did not move sends as before
    const same = freshState({ authorsDetail: { isSpecial: false, scope: 0, channels: 0, isCreated: true } });
    addChannel(same, { bound: [U1] });
    const c = await go([...BASE, '--uid', U2, '--execute'], same);
    assert.equal(item(c.r, U2).outcome, 'VERIFIED_SUCCESS', c.r.err);
    assert.equal(same.writes.length, 1);
});

test('the bound list changing between the read and the send is STATE_CONFLICT for every target, with nothing sent: the request carries the whole list, a stale one would undo the change', async () => {
    const state = freshState();
    const ch = addChannel(state, { bound: [U1] });
    state.onBound = (n) => { if (n === 2) ch.bound.push(U4); };
    const { r, p } = await go([...BASE, '--uid', `${U2},${U3}`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.deepEqual([item(r, U2).outcome, item(r, U3).outcome], ['STATE_CONFLICT', 'STATE_CONFLICT']);
    assert.match(item(r, U2).detail, /the list of talents bound to this channel product changed after it was read.*a stale one would undo that change/);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(pathsOf(p), [ROW, DETAIL, BOUND, BYIDS, BOUND]);
    assert.equal(r.json().platformWrites, 0);
});

test('a talent that is bound meanwhile (the list changed in exactly that way) is a conflict too, not a quiet success; an all-creators run is a conflict when scope or channels moved', async () => {
    const state = freshState();
    const ch = addChannel(state, { bound: [] });
    state.onBound = (n) => { if (n === 2) ch.bound.push(U2); };
    const { r } = await go([...BASE, '--uid', U2, '--execute'], state);
    assert.equal(item(r, U2).outcome, 'STATE_CONFLICT');
    const all = freshState({ authorsDetail: { isSpecial: false, scope: 2, channels: 0 } });
    addChannel(all, {});
    all.onDetail = (n) => { if (n === 2) all.authorsDetail = { isSpecial: false, scope: 2, channels: 1 }; };
    const a = await go([...BASE, '--all-creators', '--execute'], all);
    assert.equal(item(a.r, CH).outcome, 'STATE_CONFLICT');
    assert.deepEqual(all.writes, []);
    // the request names the talents bound when it was read (authorIDs): a list that changed since is a conflict as well
    const listed = freshState({ authorsDetail: { isSpecial: false, scope: 2, channels: 0 } });
    const lch = addChannel(listed, { bound: [U1] });
    listed.onBound = (n) => { if (n === 2) lch.bound.push(U2); };
    const l = await go([...BASE, '--all-creators', '--execute'], listed);
    assert.equal(item(l.r, CH).outcome, 'STATE_CONFLICT');
    assert.match(item(l.r, CH).detail, /the list of talents bound to this channel product changed after it was read/);
    assert.deepEqual(listed.writes, []);
    assert.deepEqual(pathsOf(l.p), [ROW, DETAIL, BOUND, DETAIL, BOUND]);
});

// ---- the answer and the read-back

test('the platform refuses some talents (data.failed with reasons and urls): those UIDs are FAILED with its words, the rest are judged by the read-back; the refusal\'s links are in the result', async () => {
    const state = freshState({ bind: 'failed', bindFailed: U3 });
    addChannel(state, { bound: [U1] });
    const { r } = await go([...BASE, '--uid', `${U2},${U3}`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, U3).outcome, 'FAILED');
    assert.match(item(r, U3).detail, /该达人已绑定该商品的其他渠道品/);
    assert.equal(item(r, U2).outcome, 'VERIFIED_SUCCESS', 'the read-back shows it bound');
    assert.deepEqual(r.json().channelGoods.failedTalents, [{ uid: U3, reason: '该达人已绑定该商品的其他渠道品', url: 'https://example.com/create-plan' }]);
    assert.equal(r.json().summary.overall, 'PARTIAL');
});

test('a read-back does not wait for a talent the answer named refused (it is FAILED whatever the list shows); a target nobody named that the list does not show yet still makes it wait', async () => {
    const refused = freshState({ bind: 'failed', bindFailed: U3 });
    addChannel(refused, { bound: [U1] });
    const a = await go([...BASE, '--uid', `${U2},${U3}`, '--execute'], refused);
    assert.equal(item(a.r, U3).outcome, 'FAILED');
    assert.equal(item(a.r, U2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(a.sleeps, [], 'the refused talent is no reason to wait');
    const only = freshState({ bind: 'failed', bindFailed: U2 });
    addChannel(only, { bound: [U1] });
    const b = await go([...BASE, '--uid', U2, '--execute'], only);
    assert.equal(item(b.r, U2).outcome, 'FAILED');
    assert.deepEqual(b.sleeps, []);
    // a removal that was refused is settled by the answer as well
    const removal = freshState({ bind: 'failed', bindFailed: U1 });
    addChannel(removal, { bound: [U1, U2] });
    const c = await go([...BASE, '--remove-uid', `${U1},${U2}`, '--execute'], removal);
    assert.equal(item(c.r, U1).outcome, 'FAILED');
    assert.deepEqual(c.sleeps, []);
    // nobody named: the list that has not changed yet is waited for
    const quiet = freshState({ bind: 'ok-ignored' });
    addChannel(quiet, { bound: [U1] });
    const d = await go([...BASE, '--uid', U2, '--execute'], quiet);
    assert.deepEqual(d.sleeps, [2500, 4000, 6000]);
});

test('a clean answer that did not change the list is ACCEPTED_UNVERIFIED after the waits; the write is not repeated', async () => {
    const state = freshState({ bind: 'ok-ignored' });
    addChannel(state, {});
    const { r, sleeps } = await go([...BASE, '--uid', U2, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, U2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(sleeps, [2500, 4000, 6000]);
    assert.equal(state.writes.length, 1);
    assert.match(item(r, U2).detail, /still shows the previous value|not the requested/);
});

test('a failed entry that names no talent, or a talent that is no target, is an answer the run cannot attribute: every target is INDETERMINATE', async () => {
    for (const bindMode of ['failed-nobody', 'failed-stranger']) {
        const state = freshState({ bind: bindMode });
        addChannel(state, {});
        const { r } = await go([...BASE, '--uid', `${U1},${U2}`, '--execute'], state);
        assert.equal(r.code, 1, bindMode);
        assert.deepEqual([item(r, U1).outcome, item(r, U2).outcome].map((o) => o === 'INDETERMINATE' || o === 'OBSERVED_DESIRED_STATE'), [true, true], bindMode);
        assert.equal(state.writes.length, 1);
    }
});

test('the platform says no, the answer is lost, a wall, a login: FAILED with its words and no wait; INDETERMINATE and the read-back; 76; 77', async () => {
    const refuse = freshState({ bind: 'refuse' });
    addChannel(refuse, {});
    const a = await go([...BASE, '--uid', U1, '--execute'], refuse);
    assert.equal(item(a.r, U1).outcome, 'FAILED');
    assert.match(item(a.r, U1).detail, /达人绑定失败/);
    assert.deepEqual(a.sleeps, []);
    const lost = freshState({ bind: 'lost' });
    addChannel(lost, {});
    const l = await go([...BASE, '--uid', U1, '--execute'], lost);
    assert.equal(l.r.code, 1);
    assert.equal(lost.writes.length, 1);
    assert.ok(['OBSERVED_DESIRED_STATE', 'INDETERMINATE'].includes(item(l.r, U1).outcome), item(l.r, U1).outcome);
    const wall = freshState({ bind: 'wall' });
    addChannel(wall, {});
    assert.equal((await go([...BASE, '--uid', U1, '--execute'], wall)).r.code, 76);
    const login = freshState({ bind: 'login' });
    addChannel(login, {});
    assert.equal((await go([...BASE, '--uid', U1, '--execute'], login)).r.code, 77);
});

test('a read of the bound talents that fails or is of another shape stops the run before anything is sent', async () => {
    const state = freshState({ boundMode: 'error' });
    addChannel(state, {});
    const { r } = await go([...BASE, '--uid', U1, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\]/);
    assert.deepEqual(state.writes, []);
    const detail = freshState({ detailMode: 'bad' });
    addChannel(detail, {});
    const d = await go([...BASE, '--uid', U1, '--execute'], detail);
    assert.match(d.r.err, /\[SCHEMA_MISMATCH\].*isSpecial/);
    assert.deepEqual(detail.writes, []);
    const absent = freshState({ boundMode: 'absent' });
    addChannel(absent, {});
    const ab = await go([...BASE, '--uid', U1], absent);
    assert.equal(ab.r.code, 0, 'no authors in the answer is no talent bound, as the page reads it');
    assert.equal(item(ab.r, U1).blocked, false);
});

test('identity: another login than expected is exit 79 and the platform sees the identity request and nothing else; no identity check says so on stderr', async () => {
    const other = stateWith({}, { shop: OTHER_SHOP });
    const o = await go([...BASE, '--uid', U1, '--execute', '--expect-shop-id', SHOP], other.state);
    assert.equal(o.r.code, 79);
    assert.deepEqual(pathsOf(o.p), [IDENTITY]);
    const none = stateWith({});
    const n = await go([...BASE, '--uid', U1, '--execute'], none.state);
    assert.match(n.r.err, /no identity check was requested for this write/);
});

// ---- usage errors, before any transport exists

const usage = async (argv, re) => {
    const { r, p } = await go(argv, freshState());
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, re);
    assert.deepEqual(p.requests, [], 'nothing was asked of the platform');
    assert.equal(p.made, 0, 'no transport was made');
};
const agreement = (obj) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-bind-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify(obj));
    return file;
};

test('usage errors: the ids, nothing to do, a UID in both lists, 全部达人 with a list, more than 200, not digits', async () => {
    await usage(['--channel-id', CH, '--uid', U1], /--product-id is required/);
    await usage(['--product-id', MAIN, '--uid', U1], /--channel-id is required/);
    await usage([...BASE], /nothing to do: give --uid and \/ or --remove-uid, or --all-creators/);
    await usage([...BASE, '--uid', `${U1},${U2}`, '--remove-uid', U2], /to be added and removed/);
    await usage([...BASE, '--all-creators', '--uid', U1], /全部达人 \(--all-creators\) takes no UID/);
    await usage([...BASE, '--all-creators', '--remove-uid', U1], /takes no UID/);
    await usage([...BASE, '--uid', Array.from({ length: 201 }, (_, i) => String(5300000000000000 + i)).join(',')], /--uid names 201 ids; this write takes at most 200/);
    await usage([...BASE, '--uid', 'abc'], /not an id/);
    await usage([...BASE, '--uid', `${U1},${U1}`], /names the same id twice/);
    await usage(['--product-id', `${MAIN},${MAIN}`, '--channel-id', CH, '--uid', U1], /names several ids: this command binds ONE channel product per run/);
    await usage(['--product-id', MAIN, '--channel-id', `${CH},${CHANNEL_IDS[1]}`, '--uid', U1], /binds ONE channel product per run/);
});

test('usage errors of an agreement: flags next to it, unknown or repeated keys, a list that is not UIDs, allCreators that is not true / false', async () => {
    const ok = { productId: MAIN, channelId: CH, add: [U1] };
    for (const flags of [['--product-id', MAIN], ['--channel-id', CH], ['--uid', U1], ['--remove-uid', U1], ['--all-creators']]) {
        await usage(['--agreement', agreement(ok), ...flags], /give --agreement or .*not both/);
    }
    await usage(['--agreement', agreement({ ...ok, extra: 1 })], /unknown key\(s\): extra/);
    await usage(['--agreement', agreement({ ...ok, add: [U1, 'x'] })], /not an id/);
    await usage(['--agreement', agreement({ ...ok, add: [[U1]] })], /must be one UID/);
    await usage(['--agreement', agreement({ ...ok, add: [] })], /nothing to do/);
    await usage(['--agreement', agreement({ ...ok, allCreators: 'yes' })], /"allCreators" must be true or false/);
    await usage(['--agreement', agreement({ ...ok, allCreators: true })], /takes no UID/);
    await usage(['--agreement', agreement({ productId: MAIN, add: [U1] })], /agreement "channelId" is required/);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-bind-')), 'dup.json');
    fs.writeFileSync(file, `{"productId":"${MAIN}","channelId":"${CH}","add":["${U1}"],"add":["${U2}"]}`);
    await usage(['--agreement', file], /names the key "add" twice/);
    const { state } = stateWith({});
    const all = await go(['--agreement', agreement({ productId: MAIN, channelId: CH, allCreators: true })], state);
    assert.equal(all.r.code, 0, all.r.err);
    assert.equal(JSON.stringify(all.r.json().channelGoods.requestBody), T({ authors: [], all: true }));
});

test('the help says what the command is, the page\'s rules it applies, that it was never run, and what a restore is', () => {
    for (const part of ['WRITE: a preview unless --execute', '--uid', '--remove-uid', '--all-creators', '--agreement', 'at most 200', 'exactly ONE', 'STATE_CONFLICT', 'never retried', 'restoreAgreement', 'never run against the platform',
        'grade B', '商家自卖', 'already-bound:<uid>', 'never captured', '__token and _lid']) {
        assert.ok(bind.help.includes(part), part);
    }
    assert.ok(['execute', 'agreement', 'expect-shop-id', 'uid', 'remove-uid', 'all-creators'].every((o) => Object.hasOwn(bind.options, o)));
});

test('the pure split of the UIDs by what is bound, and the page\'s refusals', () => {
    const bound = [{ id: U1 }, { id: U2 }];
    assert.deepEqual(bind.splitTargets({ add: [U2, U3], remove: [U1, U4] }, bound), { alreadyBound: [U2], toAdd: [U3], toRemove: [U1], notBound: [U4] });
    assert.deepEqual(bind.allCreatorsProblems({ exclusive: false, detail: { scope: 1, channels: 0 } }), []);
    assert.equal(bind.allCreatorsProblems({ exclusive: true, detail: { scope: 1, channels: 0 } }).length, 1);
    assert.equal(bind.allCreatorsProblems({ exclusive: false, detail: { scope: 2, channels: 3 } }).length, 1);
    assert.equal(bind.allCreatorsProblems({ exclusive: false, detail: { scope: 2, channels: 0 } }).length, 0);
    const authors = { reasons: new Map([[U1, 'no plan']]), accepted: new Map([[U2, {}]]) };
    const problems = bind.addProblems({ toAdd: [U1, U2], authors, exclusive: false, remaining: [], special: false, candidates: [] });
    assert.deepEqual([...problems.keys()], [U1]);
    assert.deepEqual([...bind.addProblems({ toAdd: [U2], authors, exclusive: true, remaining: [U3], special: false, candidates: [] }).keys()], [U2]);
    assert.deepEqual([...bind.addProblems({ toAdd: [U2], authors, exclusive: true, remaining: [], special: false, candidates: [] }).keys()], []);
});

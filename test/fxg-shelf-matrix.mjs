// The matrix of test/write-reference.test.mjs for the 抖店 shelf / delete commands (product-offline, product-online, product-delete, product-purge, product-recover), written once and
// run for each: preview, identity, conflict, per-target attribution, answers that are lost / empty / refused / not the shape the page reads, walls and logins at every step, the
// anti-forgery token step, an agreement, the reads made a few at a time, usage errors before a transport exists, HTTP refused, no secrets in the result. Not a test file (no ".test."
// in the name): each command's own test file calls defineShelfMatrix(config) and adds what is specific to it (the literal request, its states, its own pre-check).
//
// The platform is a stand-in BEHIND the real PageTransport (a fake DevTools connection answers Runtime.evaluate), so the transport's bookkeeping — request counting, the ledger,
// outcomeUnknown, the result shapes — is the real one. It holds `state.products` (Map id -> { status, check_status, name }) and answers the stock list, the recycle-bin listing and the
// write in the shapes the page's code shows. Every id, name and number here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, formPairs, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-shelf-helpers.mjs';

export const IDS = {
    A: '2000000000000000201', B: '2000000000000000202', C: '2000000000000000203', D: '2000000000000000204', GONE: '2000000000000000299',
};
export const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
export const STOCK = 'POST /stock/manage/list';
export const BIN = 'GET /product/tproduct/list';

const productRow = (id, p) => ({
    product_id: id, product_name: p.name ?? '测试商品', status: p.status, check_status: p.check_status, draft_status: 0, stock_type: 0, total_stock_num: 30, spot_stock_num: 10,
    future_stock_num: 20, total_occupied_stock_num: 5, total_unoccupied_stock_num: 25, is_alarming: false, forbid_edit: false, skus: [],
});

/** What the 库存管理 list holds: products with status 0 or 1 (a product in the recycle bin, status 2, is not listed). */
export function stockAnswer(url, body, products) {
    const ids = JSON.parse(body).product_id_name_list;
    const rows = ids.filter((id) => products.has(id) && [0, 1].includes(products.get(id).status)).map((id) => productRow(id, products.get(id)));
    return answered(url.href, { code: 0, msg: 'success', log_id: 'LOG-TEST', data: rows, total: rows.length, page: 1, size: 10 });
}

/** The goods list's row: the on-sale list's captured columns that matter, and the row's own operations (the platform's per-row gate). */
export const binRow = (id, p) => ({
    product_id: id, name: p.name ?? '测试商品', status: p.status, check_status: p.check_status, draft_status: 3, is_prize: false, with_ad: false,
    operations: p.operations ?? [
        { name: '恢复', key: 'recover', status: 'enable', reason: '' }, { name: '删除', key: 'complete_delete', status: 'enable', reason: '' },
    ],
});

/** What the goods list's 回收站 tab holds: the products with status 2, asked for by product_id[]. */
export function binAnswer(url, products, { emptyIsError = false } = {}) {
    const ids = url.searchParams.getAll('product_id[]');
    const rows = ids.filter((id) => products.has(id) && products.get(id).status === 2).map((id) => binRow(id, products.get(id)));
    if (rows.length === 0 && emptyIsError) return answered(url.href, { st: 1, code: 500, msg: '商品查询失败' });
    return answered(url.href, { st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 10 });
}

export const okRows = (ids) => ids.map((id) => ({ product_id: id, code: 0, msg: '' }));

/**
 * The write endpoint of a world. `state.write` decides what it does (the modes of the reference test): ok, ignored, named-failure, unnamed-failure, not-a-list, no-data, empty-list,
 * bad-rows, stranger, twice, huge-id, refuse, lost, lost-unapplied, empty, wall, login, server-error, not-started, token-login, token-wall.
 */
function writeAnswer(cfg, state, { url, headers, body }) {
    const pairs = formPairs(body);
    const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
    const fields = Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]'));
    state.writes.push({ query: [...url.searchParams], pairs, body, ids, fields, contentType: headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] });
    const apply = (skip = []) => { for (const id of ids) if (!skip.includes(id) && state.products.has(id)) cfg.apply(state, id); };
    const ok = (data) => answered(url.href, { code: 0, msg: 'success', ...(data === undefined ? {} : { data }) });
    const rows = () => cfg.okAnswer(ids);
    switch (state.write) {
        case 'ok': apply(); return ok(rows());
        case 'ignored': return ok(rows());
        case 'named-failure':
            apply([ids[0]]);
            return ok([{ product_id: ids[0], code: 5001, msg: `商品正在活动中 ${state.shop ?? SHOP}` }, ...okRows(ids.slice(1))]);
        case 'unnamed-failure': apply(); return ok([{ code: 5002, msg: 'system busy' }, ...okRows(ids)]);
        case 'not-a-list': apply(); return ok({});
        case 'no-data': apply(); return ok();
        case 'empty-list': apply(); return ok([]);
        case 'bad-rows': apply(); return ok([null, { product_id: ids[0], code: '0' }, ...okRows(ids)]);
        case 'stranger': apply(); return ok([...okRows(ids), { product_id: IDS.D, code: 0, msg: '' }]);
        case 'twice': apply(); return ok([...okRows(ids), ...okRows(ids.slice(0, 1))]);
        case 'huge-id': apply(); return answered(url.href, null, { text: `{"code":0,"msg":"success","data":[{"product_id":${ids[0]},"code":0,"msg":""}]}` });
        case 'refuse': return answered(url.href, { code: 40001, msg: `操作失败 ${state.shop ?? SHOP}` });
        case 'lost': apply(); return loseConnection();
        case 'lost-unapplied': return loseConnection();
        case 'empty': apply(); return answered(url.href, null, { text: '' });
        case 'wall': return answered(url.href, {}, { status: 429 });
        case 'login': return answered(url.href, LOGIN_ANSWER);
        case 'server-error': apply(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
        case 'not-started': return refusedBeforeStart;
        case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
        case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
        default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
    }
}

export const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-shelf-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

/**
 * @param {object} cfg
 *   name, mod, commands            the CLI name, the module, the io.commands map (it must hold every command the run needs)
 *   writePath                      the write endpoint
 *   products()                     the starting Map: A and B changeable, C already at the requested state (or absent from the map when there is no such state), D in a state the command blocks
 *   apply(state, id)               what the platform does to a product when it applies the write
 *   isApplied(state, id)           whether it did
 *   okAnswer(ids)                  the clean answer's data
 *   listRequired                   true when the page reads the answer as a per-product list (an answer that is not one is then UNCERTAIN)
 *   hasNoop, hasBlocked            whether C is "already there" and D "blocked" in this world
 *   staleFrom                      a --from value the command accepts that A does NOT read (an approved baseline that no longer holds), or null when the command accepts only the value A reads
 *   goodFrom                       a --from value that A reads
 *   drift(state, id)               moves product `id` between the pre-read and the conflict re-read, so that the approved baseline no longer holds
 *   driftDetail                    what the drifted target's detail says
 *   before, after                  A's state text before the write and as read back after it
 *   restore                        the restore entry of a target (id) => { targetId, to, from }, or null when the command is not restorable
 *   reads                          { before: [request signatures the pre-read of ONE target makes], beforeWrite: [requests just before the write], after: [read-back of ONE target] }
 *   agreementTo, agreementFrom     the "to" of an agreement and a good "from"
 *   badAgreements                  agreement entries that are usage errors
 *   badArgv                        argv (after the command) that are usage errors
 */
export function defineShelfMatrix(cfg) {
    const WRITE = `POST ${cfg.writePath}`;
    const fresh = (write = 'ok', extra = {}) => ({ products: cfg.products(), write, writes: [], ...extra });
    const worldHandler = (state) => {
        let reads = 0;
        return async ({ url, body, headers }) => {
            if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
            if (url.pathname === cfg.writePath) return writeAnswer(cfg, state, { url, headers, body });
            reads += 1;
            if (state.wallAfter !== undefined && reads > state.wallAfter) return answered(url.href, {}, { status: 429 });
            state.onRead?.(url, body, reads);
            if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
            if (url.pathname === '/product/tproduct/list') return binAnswer(url, state.products, { emptyIsError: state.binEmptyIsError });
            return cfg.handleRead?.(state, { url, body, headers }) ?? answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        };
    };
    const world = (state) => makePlatform(worldHandler(state));
    const go = async (argv, state, { env } = {}) => {
        const p = world(state);
        const r = await runCli(['fxg', cfg.name, ...argv], p, cfg.commands, { env });
        assert.equal(p.closed, p.made, 'every transport that was made was closed');
        return { r, p, state };
    };
    const item = (r, id = IDS.A) => r.json().items.find((it) => it.targetId === id);
    const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-/);
    const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
    const writesSent = (p) => paths(p).filter((x) => x === WRITE).length;
    const ids = (...list) => ['--product-id', list.join(',')];
    const { A, B, C, D, GONE } = IDS;
    const label = (s) => `${cfg.name}: ${s}`;

    test(label('the fixture tells its fields apart: A and B change, C is already there (when this world has one), D is blocked (when it has one)'), () => {
        const products = cfg.products();
        assert.ok(products.has(A) && products.has(B));
        assert.notEqual(A, B);
        assert.equal(new Set([...products.values()].map((p) => p.name)).size, products.size, 'every product has its own name');
        assert.equal(cfg.hasNoop, products.has(C));
        assert.equal(cfg.hasBlocked, products.has(D));
        assert.equal(products.has(GONE), false);
    });

    test(label('a preview reads each target and writes nothing: no write request, no pre-check POST that is not a read, exit 0, the current and requested values side by side'), async () => {
        const { r, p, state } = await go(ids(A, B), fresh());
        assert.equal(r.code, 0, r.err);
        assert.equal(paths(p).includes(WRITE), false, 'no write request');
        assert.deepEqual(state.writes, []);
        assert.deepEqual([...paths(p)].sort(), [...cfg.reads.before, ...cfg.reads.before].sort(), 'reads only: the pre-read of each target');
        const res = r.json();
        assert.equal(res.executed, false);
        assert.equal(res.overall, 'PREVIEW_ONLY');
        assert.equal(res.platformWrites, 0);
        assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], [cfg.before, cfg.mod.SPEC.to, 'PREVIEW']);
        assert.equal(res.items[0].targetKind, 'product_id');
        assert.equal(res.request.method, 'POST');
        assert.equal(res.request.path, cfg.writePath);
        assert.deepEqual(res.request.query, { appid: '1', _bid: 'ffa_goods' });
        assert.deepEqual(res.request.body.product_ids, [A, B]);
        assert.match(res.note, /request: what a run with --execute would send/);
        assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
        noSecrets(r);
    });

    test(label('a real write: identity first, the reads, ONE write, the read-back — VERIFIED_SUCCESS, with the way back exactly as this command promises it'), async () => {
        const { r, p, state } = await go([...ids(A, B), '--execute', '--expect-shop-id', SHOP], fresh());
        assert.equal(r.code, 0, r.err);
        const seen = paths(p);
        assert.equal(seen[0], IDENTITY);
        assert.equal(writesSent(p), 1);
        assert.deepEqual([...seen].sort(), [IDENTITY, ...[A, B].flatMap(() => [...cfg.reads.before, ...cfg.reads.after]), ...cfg.reads.beforeWrite, WRITE].sort());
        assert.equal(seen.indexOf(WRITE), 1 + 2 * cfg.reads.before.length + cfg.reads.beforeWrite.length, 'the identity, then every read the run needs, then the write');
        assert.equal(seen.length - seen.indexOf(WRITE) - 1, 2 * cfg.reads.after.length, 'and after the write only the read-back');
        assert.equal(state.writes.length, 1);
        assert.deepEqual(state.writes[0].ids, [A, B]);
        assert.equal(cfg.isApplied(state, A) && cfg.isApplied(state, B), true);
        const res = r.json();
        assert.equal(res.overall, 'VERIFIED');
        assert.equal(res.platformWrites, 1);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
        assert.equal(item(r).observedValue, cfg.after);
        if (cfg.restore === null) {
            assert.deepEqual(res.restore, [], 'not restorable: the run\'s restore is empty');
            assert.match(res.notes.join(' '), /restore is empty on purpose/);
            assert.match(r.err, /restore is empty on purpose/);
        } else {
            assert.deepEqual(res.restore, [cfg.restore(A), cfg.restore(B)]);
        }
        assert.equal(res.transport.identity.verdict, 'MATCH');
        assert.doesNotMatch(r.err, /no identity check was requested/);
        assert.deepEqual(p.ledger.filter((l) => l.purpose === 'write').length, 1, 'the ledger tells the one write from the reads');
        assert.equal(p.ledger[0].purpose, 'identity-precheck');
        noSecrets(r);
    });

    test(label('another login: exit 79 and NOTHING else is sent — not a read, not the write'), async () => {
        const { r, p, state } = await go([...ids(A), '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
        assert.equal(r.code, 79);
        assert.deepEqual(paths(p), [IDENTITY]);
        assert.deepEqual(state.writes, []);
        assert.equal(cfg.isApplied(state, A), false);
    });

    test(label('without --expect-* a real write says so once and still goes out (the tool adds no gate)'), async () => {
        const { r } = await go([...ids(A), '--execute'], fresh());
        assert.equal(r.code, 0, r.err);
        assert.match(r.err, /no identity check was requested for this write/);
        assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    });

    test(label('the states: what is already there is NO_CHANGE_NEEDED, a blocked state is never sent, a product no list holds is never sent'), async () => {
        const { r, p, state } = await go([...ids(A, ...(cfg.hasNoop ? [C] : []), ...(cfg.hasBlocked ? [D] : []), GONE), '--execute'], fresh());
        assert.equal(r.code, 1);
        assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
        if (cfg.hasNoop) {
            assert.equal(item(r, C).outcome, 'NO_CHANGE_NEEDED');
            assert.equal(item(r, C).currentValue, cfg.noopText);
        }
        if (cfg.hasBlocked) {
            assert.equal(item(r, D).outcome, 'FAILED');
            assert.equal(item(r, D).notSent, true);
            assert.equal(item(r, D).blocked, true);
            assert.match(item(r, D).detail, cfg.blockedDetail);
        }
        assert.equal(item(r, GONE).outcome, 'FAILED');
        assert.equal(item(r, GONE).unlocated, true);
        assert.equal(item(r, GONE).notSent, true);
        assert.deepEqual(state.writes[0].ids, [A], 'only the product that could change was in the request');
        assert.equal(r.json().overall, 'PARTIAL');
        assert.equal(writesSent(p), 1);
        if (cfg.hasBlocked) assert.equal(cfg.isApplied(state, D), false);
    });

    test(label('the approved state no longer holds: STATE_CONFLICT and no write; a preview says so and exits 0'), async () => {
        if (cfg.staleFrom !== null) {
            const stale = await go([...ids(A), '--from', cfg.staleFrom, '--execute'], fresh());
            assert.equal(stale.r.code, 1);
            assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
            assert.match(item(stale.r).detail, new RegExp(`the approved baseline was ${cfg.staleFrom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, but this target currently reads`));
            assert.equal(paths(stale.p).includes(WRITE), false);
            assert.deepEqual(stale.state.writes, []);
            const preview = await go([...ids(A), '--from', cfg.staleFrom], fresh());
            assert.equal(preview.r.code, 0);
            assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
            assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
        }
        // a baseline that holds passes, and a baseline that drifts between the pre-read and the send is caught by the conflict re-read
        const good = await go([...ids(A), '--from', cfg.goodFrom, '--execute'], fresh());
        assert.equal(good.r.code, 0, good.r.err);
        const moving = fresh('ok');
        let n = 0;
        moving.onRead = () => { n += 1; if (n === cfg.reads.before.length + 1) cfg.drift(moving, A); };
        const drifted = await go([...ids(A), '--from', cfg.goodFrom, '--execute'], moving);
        assert.equal(drifted.r.code, 1);
        assert.equal(item(drifted.r).outcome, 'STATE_CONFLICT');
        assert.match(item(drifted.r).detail, cfg.driftDetail);
        assert.equal(paths(drifted.p).includes(WRITE), false, 'nothing was written');
        assert.deepEqual(drifted.state.writes, []);
    });

    test(label('the platform names one product as failed and applies the other: that one FAILED with its words (an account id masked), the other VERIFIED — PARTIAL, exit 1'), async () => {
        const { r, state } = await go([...ids(A, B), '--execute'], fresh('named-failure'));
        assert.equal(r.code, 1);
        assert.equal(cfg.isApplied(state, A), false, 'the fake platform did not apply the one it failed');
        assert.equal(cfg.isApplied(state, B), true);
        assert.equal(item(r, A).outcome, 'FAILED');
        assert.match(item(r, A).detail, /^商品正在活动中 <digits>/);
        assert.doesNotMatch(item(r, A).detail, /reported no error/, 'the platform DID report an error for this target');
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
        assert.equal(r.json().overall, 'PARTIAL');
        assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
        assert.deepEqual(r.json().restore, cfg.restore === null ? [] : [cfg.restore(B)], 'only the product that may have changed keeps its way back');
    });

    test(label('an error the platform names nobody for while both products read back as requested: nobody is a success — UNCERTAIN, exit 1, the platform\'s words in a note'), async () => {
        const { r, state } = await go([...ids(A, B), '--execute'], fresh('unnamed-failure'));
        assert.equal(cfg.isApplied(state, A) && cfg.isApplied(state, B), true);
        assert.equal(r.code, 1);
        assert.deepEqual([item(r, A).outcome, item(r, B).outcome], ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
        assert.equal(r.json().overall, 'UNCERTAIN');
        assert.match(item(r, A).detail, /did not attribute to any target/);
        assert.match(r.err, /system busy/);
        assert.match(r.json().notes.join(' '), /system busy/, 'the words are in the result, not only on stderr');
    });

    test(label('an answer that is not the shape the page reads (or a stranger, a repeated id, rows without a numeric code) is never a success by itself: the read-back decides'), async () => {
        const shapes = cfg.listRequired ? ['not-a-list', 'no-data', 'bad-rows', 'stranger', 'twice'] : ['bad-rows', 'stranger', 'twice'];
        for (const mode of shapes) {
            const { r, state } = await go([...ids(A, B), '--execute'], fresh(mode));
            assert.equal(r.code, 1, mode);
            assert.equal(state.writes.length, 1, mode);
            for (const id of [A, B]) assert.equal(item(r, id).outcome, 'OBSERVED_DESIRED_STATE', `${mode} ${id}`);
            assert.match(item(r, A).detail, /structurally inconsistent|did not attribute/, mode);
        }
        if (!cfg.listRequired) {
            // The page never reads this answer, so one that is not a list is only "accepted": the read-back is what makes it VERIFIED
            for (const mode of ['not-a-list', 'no-data']) {
                const { r } = await go([...ids(A)], fresh(mode));
                assert.equal(r.code, 0, mode);
            }
            for (const mode of ['not-a-list', 'no-data']) {
                const { r } = await go([...ids(A), '--execute'], fresh(mode));
                assert.equal(r.code, 0, `${mode}: ${r.err}`);
                assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
            }
        }
        const empty = await go([...ids(A), '--execute'], fresh('empty-list'));
        assert.equal(empty.r.code, 0, empty.r.err);
        assert.equal(item(empty.r).outcome, 'VERIFIED_SUCCESS', 'an empty list says nothing: accepted, and the read-back makes it VERIFIED');
    });

    test(label('an id the platform sends as a number too large to be read exactly cannot be attributed: every target INDETERMINATE, no read-back is trusted, exit 1'), async () => {
        const { r, p } = await go([...ids(A), '--execute'], fresh('huge-id'));
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'INDETERMINATE');
        assert.match(item(r).detail, /the answer could not be read/);
        assert.equal(paths(p).at(-1), WRITE, 'no read-back after an unreadable answer');
    });

    test(label('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1'), async () => {
        const { r, p, state } = await go([...ids(A, B), '--execute'], fresh('refuse'));
        assert.equal(r.code, 1);
        for (const id of [A, B]) {
            assert.equal(item(r, id).outcome, 'FAILED');
            assert.match(item(r, id).detail, /the platform refused this write and said why: code 40001 — 操作失败 <digits>/);
            assert.match(item(r, id).detail, /A later read confirms the value did not change/);
        }
        assert.equal(writesSent(p), 1, 'never retried');
        assert.equal(cfg.isApplied(state, A), false);
        assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
        assert.deepEqual(r.json().restore, []);
    });

    test(label('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; lost and not applied: INDETERMINATE, counted'), async () => {
        const lost = await go([...ids(A), '--execute'], fresh('lost'));
        assert.equal(cfg.isApplied(lost.state, A), true, 'the fake platform did apply it');
        assert.equal(lost.r.code, 1);
        assert.equal(item(lost.r).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(lost.r.err, /OUTCOME_UNKNOWN/);
        assert.equal(writesSent(lost.p), 1);
        assert.equal(lost.r.json().platformWrites, 1);
        assert.deepEqual(lost.r.json().restore, cfg.restore === null ? [] : [cfg.restore(A)]);
        const unapplied = await go([...ids(A), '--execute'], fresh('lost-unapplied'));
        assert.equal(unapplied.r.code, 1);
        assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
        assert.notEqual(item(unapplied.r).notSent, true, 'never "not sent"');
        assert.equal(unapplied.r.json().platformWrites, 1);
        assert.equal(cfg.isApplied(unapplied.state, A), false);
        assert.equal(writesSent(unapplied.p), 1);
    });

    test(label('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed'), async () => {
        const empty = await go([...ids(A), '--execute'], fresh('empty'));
        assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
        const server = await go([...ids(A), '--execute'], fresh('server-error'));
        assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
        assert.equal(server.r.code, 1);
    });

    test(label('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old state), exit 1'), async () => {
        const { r } = await go([...ids(A), '--execute'], fresh('ignored'));
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(item(r).detail, /a later read still shows the previous value/);
        assert.equal(r.json().overall, 'UNCERTAIN');
    });

    test(label('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent'), async () => {
        const wall = await go([...ids(A), '--execute'], fresh('wall'));
        assert.equal(wall.r.code, 76);
        assert.equal(item(wall.r).outcome, 'INDETERMINATE');
        assert.equal(wall.r.json().stop.kind, 'wall');
        assert.equal(wall.r.json().stop.requestSent, true);
        assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
        assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
        const login = await go([...ids(A), '--execute'], fresh('login'));
        assert.equal(login.r.code, 77);
        assert.equal(login.r.json().stop.kind, 'login');
        assert.equal(login.r.json().stop.requestSent, true);
        assert.equal(paths(login.p).at(-1), WRITE);
    });

    test(label('a wall met by the read-back stops the run: the write was sent, the row says the read stopped, exit 76'), async () => {
        const state = fresh('ok', { wallAfter: cfg.reads.before.length + cfg.reads.beforeWrite.length });
        const { r, p } = await go([...ids(A), '--execute'], state);
        assert.equal(r.code, 76);
        assert.equal(r.json().platformWrites, 1);
        assert.equal(r.json().stop.kind, 'wall');
        assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
        assert.match(item(r).detail, /verification read stopped/);
        assert.equal(state.writes.length, 1);
        assert.equal(writesSent(p), 1);
    });

    test(label('a wall met by the pre-read stops before anything is written: exit 76, no write'), async () => {
        const state = fresh('ok', { wallAfter: 0 });
        const { r, p } = await go([...ids(A), '--execute'], state);
        assert.equal(r.code, 76);
        assert.deepEqual(state.writes, []);
        assert.equal(paths(p).includes(WRITE), false);
    });

    test(label('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1'), async () => {
        const { r } = await go([...ids(A), '--execute'], fresh('not-started'));
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'FAILED');
        assert.equal(item(r).notSent, true);
        assert.equal(r.json().platformWrites, 0);
        assert.equal(r.json().summary.wroteToPlatform, false);
    });

    test(label('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76'), async () => {
        const login = await go([...ids(A), '--execute'], fresh('token-login'));
        assert.equal(login.r.code, 77);
        assert.equal(item(login.r).outcome, 'FAILED');
        assert.equal(item(login.r).notSent, true);
        assert.equal(login.r.json().platformWrites, 0);
        assert.equal(login.r.json().stop.requestSent, false);
        const wall = await go([...ids(A), '--execute'], fresh('token-wall'));
        assert.equal(wall.r.code, 76);
        assert.equal(item(wall.r).notSent, true);
        assert.equal(wall.r.json().stop.requestSent, false);
    });

    test(label('a written agreement: several targets, each with its own baseline; the one already there needs no change (when this world has one), the others are written'), async () => {
        const targets = [{ id: A, to: cfg.agreementTo, from: cfg.agreementFrom }, { id: B, to: cfg.agreementTo }];
        if (cfg.hasNoop) targets.push({ id: C, to: cfg.agreementTo, from: cfg.agreementFrom });
        const { r, state } = await go(['--agreement', agree(targets), '--execute'], fresh());
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
        if (cfg.hasNoop) assert.equal(item(r, C).outcome, 'NO_CHANGE_NEEDED');
        assert.deepEqual(state.writes[0].ids, [A, B], 'only the products that could change were in the request');
    });

    test(label('the reads before a write are made a few at a time: twenty products, at most four in flight'), async () => {
        const many = Array.from({ length: 20 }, (_, i) => `20000000000000003${String(i).padStart(2, '0')}`);
        const state = fresh('ok');
        state.products = new Map(many.map((id, i) => [id, { ...cfg.products().get(A), name: `测试商品${String(i).padStart(2, '0')}` }]));
        const handler = worldHandler(state);
        let inFlight = 0;
        let peak = 0;
        const p = makePlatform(async (req) => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await new Promise((resolve) => setTimeout(resolve, 3));
            try {
                return await handler(req);
            } finally { inFlight -= 1; }
        });
        const r = await runCli(['fxg', cfg.name, '--product-id', many.join(','), '--execute'], p, cfg.commands);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().items.length, 20);
        assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
        assert.equal(p.requests.filter((x) => x.method === 'POST' && x.url.includes(cfg.writePath)).length, 1);
    });

    test(label('usage errors come before anything is opened or sent (and before a transport is made)'), async () => {
        const tooMany = Array.from({ length: 21 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
        const cases = [
            [], ['--from', cfg.goodFrom], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', `${A},${A}`], ['--product-id', tooMany],
            ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--product-id', 'toString'],
            ['--product-id', A, '--from', ''], ['--product-id', A, '--from', '__proto__'], ['--product-id', A, '--from', 'constructor'], ['--product-id', A, '--from', 'nonsense'],
            ['--product-id', A, '--from', 'PROTOTYPE'],
            ['--product-id', A, '--transport', 'http'], ['--product-id', A, '--transport', 'http', '--session-file', '/x'], ['--product-id', A, '--session-file', '/x'],
            ['--agreement', '/nonexistent/agreement.json'],
            ['--agreement', agree([{ id: A, to: 'nonsense' }])], ['--agreement', agree([{ id: A, to: cfg.agreementTo, from: 'nonsense' }])], ['--agreement', agree([{ id: A, to: 7 }])],
            ['--agreement', agree([{ id: A, to: cfg.agreementTo, from: 5 }])],
            ['--agreement', agree([{ id: A, to: cfg.agreementTo }]), '--product-id', A], ['--agreement', agree([{ id: A, to: cfg.agreementTo }]), '--from', cfg.goodFrom],
            ['--product-id', A, '--execute=maybe'], ['--product-id', A, '--bogus'],
            ...(cfg.badArgv ?? []),
        ];
        for (const argv of cases) {
            const p = world(fresh());
            const r = await runCli(['fxg', cfg.name, ...argv], p, cfg.commands);
            assert.equal(r.code, 2, `${argv.join(' ').slice(0, 120)}: ${r.err}`);
            assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 120));
            assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 120)}`);
        }
    });

    test(label('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one'), async () => {
        const p = world(fresh());
        const r = await runCli(['fxg', cfg.name, '--product-id', A, '--execute', '--transport', 'http'], p, cfg.commands);
        assert.equal(r.code, 2);
        assert.match(r.err, /--transport http is not available for this write command/);
        assert.equal(p.made, 0);
        const env = await runCli(['fxg', cfg.name, '--product-id', A], world(fresh()), cfg.commands, { env: { DY_TRANSPORT: 'http' } });
        assert.equal(env.code, 0);
    });

    test(label('the result and stderr carry no cookie, token, header or account id; the request in the result has no headers'), async () => {
        const { r } = await go([...ids(A), '--execute'], fresh());
        noSecrets(r);
        assert.equal(r.json().request.headers, undefined);
        assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
        assert.match(r.json().requestContentType, /application\/x-www-form-urlencoded/);
        assert.equal(typeof r.json().platformFunction, 'string');
        assert.equal(r.json().evidence.grade, 'B');
    });

    test(label('what the request lacks of the page\'s own is said, in the help and in the result, and it really is lacking: the goods app\'s request class adds __token / _lid and four X-TT-From-* headers, and this write sends Content-Type only'), async () => {
        const { r, p } = await go([...ids(A), '--execute'], fresh());
        const lacking = r.json().evidence.notSent;
        assert.equal(typeof lacking, 'string');
        assert.match(lacking, /__token and _lid \(query and body\)/);
        assert.match(lacking, /X-TT-From-Appid \/ -End \/ -Page \/ -Version request headers/);
        assert.match(lacking, /this tool sends none of them; whether a write needs them is not known/);
        const help = cfg.mod.help.replace(/\s+/g, ' ');
        assert.match(help, /Not sent, unlike the page's own request: the request class's __token and _lid \(query and body\) and its X-TT-From-Appid \/ -End \/ -Page \/ -Version headers; whether the platform requires any of them for a write is not known/);
        const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === cfg.writePath);
        assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']], 'nothing but the content type is set on the request');
        assert.equal(new URL(sent.url).searchParams.has('__token'), false);
        assert.doesNotMatch(sent.body, /__token|_lid/);
    });

    test(label('the way back and the undo note are what the command says: the restore is an agreement its sibling takes, or empty on purpose'), async () => {
        const { r } = await go([...ids(A), '--execute'], fresh());
        assert.equal(typeof r.json().undo, 'string');
        if (cfg.restore !== null) {
            const back = r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }));
            assert.deepEqual(back, [{ id: A, to: cfg.restore(A).to, from: cfg.restore(A).from }]);
        } else {
            assert.deepEqual(r.json().restore, []);
        }
    });
}

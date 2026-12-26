import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeHttpRequest, dryExecute, readOnlyTransport, transportProblem } from '../tools/dry-execute.mjs';
import { SESSION } from './support/datacenter-platform.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';

const site = getSite('ark');
const get = (path) => buildRequest({ site, path, method: 'GET', query: {}, headers: [] });
const post = (path, body) => buildRequest({ site, path, method: 'POST', query: {}, body, headers: [] });

/** A transport that records what reaches it. */
function recorder() {
    const seen = [];
    return { seen, async request(req) { seen.push(`${req.method} ${new URL(req.url).pathname}`); return { sent: true, status: 200, text: '{"code":0,"success":true,"data":{}}' }; }, close() { seen.push('closed'); } };
}

test('readOnlyTransport lets a GET and a registered read POST through and refuses everything else before the transport is touched', async () => {
    const real = recorder();
    const reads = [];
    const refused = [];
    const t = readOnlyTransport(real, { onRead: (w) => reads.push(w), onRefused: (w) => refused.push(w) });
    await t.request(get('edith:/seller/info/v2'));
    await t.request(post('edith:/fulfillment/order/detail', { package_id: 'P1', need_sku_electronic_pick_status: true }));
    for (const bad of [post('edith:/fulfillment/order_delivering_api', { package_id: 'P1' }), post('edith:/coupon/templates/v2', {}), buildRequest({ site, path: 'edith:/promotion/group/g1', method: 'DELETE', query: {}, headers: [] })]) {
        await assert.rejects(() => t.request(bad), /\[DRY-EXECUTE\] refused a non-read/);
    }
    assert.deepEqual(real.seen, ['GET /api/edith/seller/info/v2', 'POST /api/edith/fulfillment/order/detail']);
    assert.deepEqual(reads, real.seen);
    assert.deepEqual(refused, ['POST /api/edith/fulfillment/order_delivering_api', 'POST /api/edith/coupon/templates/v2', 'DELETE /api/edith/promotion/group/g1']);
    t.close();
    assert.equal(real.seen.at(-1), 'closed', 'the other methods are the real transport\'s');
});

test('dryExecute runs a command with --execute, reports its reads and the writes it tried, and the real transport never sees a write', async () => {
    const real = recorder();
    const mod = {
        options: { id: { type: 'string' }, execute: { type: 'boolean' } },
        async run(opts, ctx) {
            const t = ctx.transportFactory({ site });
            await t.request(get('edith:/seller/info/v2'));
            let write = null;
            if (opts.execute) { try { await t.request(post('edith:/fulfillment/order_delivering_api', { package_id: opts.id })); } catch (e) { write = e.message; } }
            return { result: { id: opts.id, executed: Boolean(opts.execute), write }, exitCode: 0 };
        },
    };
    const r = await dryExecute({ mod, argv: ['--id', 'P1'], makeTransport: () => real, note: () => {} });
    assert.deepEqual(r.result, { id: 'P1', executed: true, write: '[DRY-EXECUTE] refused a non-read: POST /api/edith/fulfillment/order_delivering_api' });
    assert.deepEqual(r.reads, ['GET /api/edith/seller/info/v2']);
    assert.deepEqual(r.refused, ['POST /api/edith/fulfillment/order_delivering_api']);
    assert.deepEqual(real.seen, ['GET /api/edith/seller/info/v2']);
    assert.equal(r.error, null);
});

test('dryExecute reports an error the command throws and still lists what was asked', async () => {
    const real = recorder();
    const mod = {
        options: {},
        async run(opts, ctx) {
            await ctx.transportFactory({ site }).request(get('edith:/seller/info/v2'));
            throw Object.assign(new Error('boom'), { code: 'X' });
        },
    };
    const r = await dryExecute({ mod, argv: [], makeTransport: () => real, note: () => {} });
    assert.equal(r.error.message, 'boom');
    assert.equal(r.result, null);
    assert.deepEqual(r.reads, ['GET /api/edith/seller/info/v2']);
});

test('transportProblem: a command that builds its own transport (api, capture, session-export) or takes none from the context is refused by its source; the write commands are fine', () => {
    for (const bad of ['api', 'capture', 'session-export']) assert.match(String(transportProblem(bad)), /builds its own transport/, bad);
    assert.match(String(transportProblem('no-such-command')), /does not exist/);
    for (const good of ['order-mark', 'order-ship', 'aftersale-agree', 'item-delete', 'stock-adjust', 'review-reply']) assert.equal(transportProblem(good), null, good);
});

// ════════ --transport http: the preflight of a write's acceptance run ════════

const BUDGET = { budgetList: [{ campaignId: 230000001, campaignDayBudget: 35000, limitDayBudget: 1 }] };
const OK_BODY = '{"code":0,"success":true,"data":{}}';

test('describeHttpRequest: method, path, body, header NAMES and how it is signed — an md5 app is signed here, an XYS app is not, and no value of a credential is in it', () => {
    const write = describeHttpRequest(post('ad:/campaign/update/budget', BUDGET), SESSION, { app: 'ads-cf' });
    assert.equal(write.method, 'POST');
    assert.match(write.path, /^\/api\/edith\/ad\/campaign\/update\/budget$/);
    assert.equal(write.body, JSON.stringify(BUDGET));
    for (const name of ['x-s', 'x-t', 'x-s-common', 'cookie', 'content-type']) assert.ok(write.headerNames.includes(name), name);
    assert.deepEqual([...write.headerNames].sort(), write.headerNames, 'sorted');
    assert.deepEqual([write.signedWith.format, write.signedWith.signedLocally], ['md5', true]);
    const text = JSON.stringify(write);
    for (const secret of [SESSION.cookie, SESSION.a1, SESSION.b1, SESSION.accessToken]) assert.equal(text.includes(secret), false, 'no credential value');
    const xys = describeHttpRequest(post('edith:/product/search_item_v2', { page_no: 1, page_size: 20 }), SESSION);
    assert.deepEqual([xys.signedWith.format, xys.signedWith.signedLocally, xys.signedWith.unsigned], ['xys', false, true]);
    assert.equal(xys.headerNames.includes('x-s'), false);
});

test('dryExecute --transport http: reads go out through the HTTP transport, a write is refused and described, and the sender never sees it', async () => {
    const sent = [];
    const httpSend = async (r) => { sent.push(`${r.method} ${new URL(r.url).pathname}`); return { statusCode: 200, headers: {}, body: OK_BODY }; };
    const mod = {
        options: { transport: { type: 'string' }, execute: { type: 'boolean' } },
        async run(opts, ctx) {
            const t = ctx.transportFactory({ site, transport: 'http' });
            const read = await t.request(get('edith:/seller/info/v2'));
            let write = null;
            try { await t.request(post('ad:/campaign/update/budget', BUDGET), { app: 'ads-cf' }); } catch (e) { write = e.message; }
            return { result: { read: read.status, write, transport: opts.transport }, exitCode: 0 };
        },
    };
    const notes = [];
    const r = await dryExecute({ mod, argv: ['--transport', 'http'], env: {}, session: SESSION, httpSend, note: (m) => notes.push(m) });
    assert.deepEqual(r.result, { read: 200, write: '[DRY-EXECUTE] refused a non-read: POST /api/edith/ad/campaign/update/budget', transport: 'http' });
    assert.deepEqual(sent, ['GET /api/edith/seller/info/v2'], 'only the read reached the sender');
    assert.deepEqual(r.reads, ['GET /api/edith/seller/info/v2']);
    assert.deepEqual(r.refused, ['POST /api/edith/ad/campaign/update/budget']);
    assert.equal(r.wouldSend.length, 1);
    assert.equal(r.wouldSend[0].where, 'POST /api/edith/ad/campaign/update/budget');
    assert.equal(r.wouldSend[0].body, JSON.stringify(BUDGET));
    assert.equal(r.wouldSend[0].signedWith.signedLocally, true);
    assert.ok(r.wouldSend[0].headerNames.includes('x-s'));
    assert.ok(notes.some((n) => /--transport http/.test(n)));
});

test('dryExecute: XHS_TRANSPORT=http selects the HTTP transport too, and the page transport is used when neither says so', async () => {
    const sent = [];
    const httpSend = async (r) => { sent.push(r.method); return { statusCode: 200, headers: {}, body: OK_BODY }; };
    const real = recorder();
    const mod = { options: { transport: { type: 'string' } }, async run(opts, ctx) { await ctx.transportFactory({ site }).request(get('edith:/seller/info/v2')); return { result: { transport: opts.transport ?? null }, exitCode: 0 }; } };
    await dryExecute({ mod, argv: [], env: { XHS_TRANSPORT: 'http' }, session: SESSION, httpSend, note: () => {} });
    assert.deepEqual(sent, ['GET']);
    // an injected transport wins: the http branch is for the transport the command would build itself
    const injected = await dryExecute({ mod, argv: ['--transport', 'http'], env: {}, makeTransport: () => real, session: SESSION, httpSend, note: () => {} });
    assert.deepEqual(real.seen, ['GET /api/edith/seller/info/v2']);
    assert.deepEqual(injected.wouldSend, []);
    assert.deepEqual(sent, ['GET'], 'the HTTP sender was not used again');
});

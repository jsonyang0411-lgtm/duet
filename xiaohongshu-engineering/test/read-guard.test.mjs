// A read cannot send a write. (2026-09-29: a probe POSTed to coupon/templates/v2 believing it was the list; it is the
// coupon CREATE call. Rejected by the platform's required-parameter check, but it must never have been sent.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { READ_POSTS, assertReadRequest, getLooksLikeWrite, isReadRequest, readCondition } from '../src/read-guard.mjs';
import { WRITES } from '../src/write-guard.mjs';
import { readPlatform, callPlatform } from '../src/platform.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { ITEM_PATHS } from '../src/ark/items.mjs';
import { ORDER_PATHS } from '../src/ark/orders.mjs';
import { CAMPAIGN_PATHS } from '../src/ad/campaigns.mjs';
import { R2_PATHS } from '../src/ad/r2.mjs';
import { DATA_PATH } from '../src/ark/datacenter.mjs';
import { MARKETING_PATHS, MKT_PATHS, PROMOTION_PATHS } from '../src/ark/marketing.mjs';
import { PLAN_PATHS } from '../src/ark/activity-plans.mjs';
import { STOCK_PATHS } from '../src/ark/stock.mjs';
import { INVENTORY_PATHS } from '../src/ark/inventory.mjs';
import { WAREHOUSE_KINDS } from '../src/ark/warehouse.mjs';
import { LOGISTICS_ABNORMAL_PATHS } from '../src/ark/logistics-abnormal.mjs';
import { SHIPPING_PATHS } from '../src/ark/shipping.mjs';
import { WAYBILL_PATHS } from '../src/ark/waybill.mjs';
import { DISPUTE_PATHS } from '../src/ark/disputes.mjs';

const ark = getSite('ark');
const build = (path, method) => buildRequest({ site: ark, path, method, query: {}, body: method === 'GET' ? undefined : {}, headers: [] });
const pathnameOf = (path) => new URL(build(path, 'GET').url).pathname;

test('GET is a read unless its path names a change; PUT, PATCH and DELETE never are — whatever the path', () => {
    for (const p of ['edith:/coupon/templates/v2', 'edith:/coupon/templates/abc123', 'edith:/anything/at/all']) {
        assert.equal(isReadRequest('GET', pathnameOf(p)), true, p);
        for (const m of ['PUT', 'PATCH', 'DELETE']) assert.equal(isReadRequest(m, pathnameOf('edith:/product/search_item_v2')), false, `${m} to a registered read path`);
    }
});

test('a GET to a path that names a change is refused (create_x, delete_x, cancel_x, save_x, submit, export_x, a message marked read…); names that only begin like one are reads', () => {
    for (const p of ['ad:/r2/ad/create', 'edith:/product/export_stock_log', 'edith:/open/message/msg/read', 'edith:/open/message/v2/msgs/read', 'edith:/ark/violation/read_mark',
        'edith:/logistics/abnormal/mark', 'edith:/x/delete_strategy', 'edith:/x/create_strategy', 'edith:/x/cancel_order', 'edith:/x/save', 'edith:/long_task/task/submit', 'edith:/x/upsert',
        'edith:/x/confirm_delivery', 'edith:/x/approve', 'edith:/x/audit', 'edith:/x/publish_async_operate', 'edith:/x/claim_reward', 'edith:/x/draw', 'edith:/violation/punish', 'edith:/x/export']) {
        assert.equal(isReadRequest('GET', pathnameOf(p)), false, p);
        assert.throws(() => assertReadRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${pathnameOf(p)}` }), (e) => e.code === 'READ_GUARD' && e.exitCode === 2 && /GET .* is not a registered read query/.test(e.message), p);
    }
    for (const p of ['edith:/fulfillment/mark/history', 'edith:/data-report/update-time', 'edith:/x/update_time', 'edith:/after-sales/reject-reasons/ABC123', 'edith:/after-sales/returns/v3',
        'edith:/governance/memt/ship_item_list', 'edith:/x/list_cancel_reason', 'edith:/x/exportation_status', 'edith:/x/query_created_orders', 'edith:/x/getAuditList', 'edith:/x/apply_status']) {
        assert.equal(isReadRequest('GET', pathnameOf(p)), true, p);
    }
    // the verbs are matched on the LAST segment only: a path that merely passes through one is not a change
    assert.equal(isReadRequest('GET', '/api/edith/export/records'), true);
    assert.equal(isReadRequest('GET', '/api/edith/delete/list'), true);
    // POST is untouched by this: a registered read is a read whatever it is called (list_cancel_reason style names are common)
    assert.equal(isReadRequest('POST', '/api/edith/product/search_item_v2'), true);
});

test('every GET path a command sends passes the guard: the literal paths of src/ark, src/ad and src/commands, none caught by the names of a change', () => {
    const walk = (dir, out = []) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = `${dir}/${e.name}`;
            if (e.isDirectory()) walk(full, out); else if (e.name.endsWith('.mjs')) out.push(full);
        }
        return out;
    };
    const root = new URL('..', import.meta.url).pathname;
    const literals = new Set();
    for (const f of ['src/ark', 'src/ad', 'src/commands'].flatMap((d) => walk(`${root}${d}`))) {
        const text = fs.readFileSync(f, 'utf8');
        for (const m of text.matchAll(/['"`]((?:ad:|edith:|ark:)?\/(?:app_api\/edith|api\/edith|edith\/api|api\/suez|api\/ark|ark\/api)[A-Za-z0-9_\/\-.]*)['"`]/g)) literals.add(m[1]);
    }
    assert.ok(literals.size > 80, `found ${literals.size} literal paths`);
    const caught = [];
    for (const lit of literals) {
        let pathname;
        try { pathname = lit.includes(':/') && !lit.startsWith('/') ? new URL(build(lit, 'GET').url).pathname : lit.split('?')[0]; } catch { continue; }
        if (readCondition(pathname)) continue;   // a conditional read is a POST with an exact body, not a GET
        if (!isReadRequest('GET', pathname) && !READ_POSTS.some(([p]) => new RegExp(`^${p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`).test(pathname))) caught.push(pathname);
    }
    // a path caught here is either a real change (a write command's own path, listed in the registry) or a read to be exempted in GET_READ_EXEMPT with its reason
    const writePaths = new Set(WRITES.map((w) => w.path));
    const strays = caught.filter((p) => ![...writePaths].some((w) => new RegExp(`^${w.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`).test(p)));
    assert.deepEqual(strays, [], 'a GET path of a read command is caught by the names of a change: exempt it in GET_READ_EXEMPT (with why) or fix the path');
});

test('every POST that a read command sends is registered (paths built the way the commands build them)', () => {
    const posts = [
        ITEM_PATHS.list, ITEM_PATHS.skus, ORDER_PATHS.page, ORDER_PATHS.detail,
        CAMPAIGN_PATHS.list, CAMPAIGN_PATHS.r2Detail, CAMPAIGN_PATHS.report, R2_PATHS.suggest, R2_PATHS.detail,
        'ad:/roi/suggest', 'ad:/new/customer/v2', 'ad:/coupon/querylist_new_cust', 'ad:/common/whitelist/userid', 'ad:/note/query_recommend_note',
        DATA_PATH, MARKETING_PATHS.activities, PROMOTION_PATHS.toolsEffective, PROMOTION_PATHS.mixCouponActivities, MKT_PATHS.activityDetail,
        'edith:/campaign/sub_activity/b0b0b0b0b0b0b0b0b0b0b001/pool-item', 'edith:/campaign/search-signup-target',
        ...Object.values(PLAN_PATHS), ...Object.values(STOCK_PATHS),
        INVENTORY_PATHS.rollbackGray, INVENTORY_PATHS.rollbackStrategy, INVENTORY_PATHS.log,
        // the order side's shipping pages: badges, merge orders, pickup summary, order stats, the abnormal-logistics reads, the e-waybill switch and account state
        LOGISTICS_ABNORMAL_PATHS.count, LOGISTICS_ABNORMAL_PATHS.query, LOGISTICS_ABNORMAL_PATHS.delay, LOGISTICS_ABNORMAL_PATHS.companies,
        SHIPPING_PATHS.count, SHIPPING_PATHS.merge, SHIPPING_PATHS.pickup, SHIPPING_PATHS.stats, WAYBILL_PATHS.gray, WAYBILL_PATHS.account,
    ];
    for (const p of posts) assert.equal(isReadRequest('POST', pathnameOf(p)), true, p);
    // the two GET reads of the stock settings and the two warehouse lists are reads by their method
    for (const p of [INVENTORY_PATHS.grayConfig, INVENTORY_PATHS.lowAlarm, ...Object.values(WAREHOUSE_KINDS).map((k) => k.path)]) assert.equal(isReadRequest('GET', pathnameOf(p)), true, p);
    for (const p of [SHIPPING_PATHS.priority, SHIPPING_PATHS.discount, WAYBILL_PATHS.applied, WAYBILL_PATHS.companies, ...Object.values(DISPUTE_PATHS)]) assert.equal(isReadRequest('GET', pathnameOf(p)), true, p);
});

test('the create / edit / end / status calls are refused as reads, including the ones that look like the lists', () => {
    for (const [method, p] of [
        ['POST', 'edith:/coupon/templates/v2'],                                  // creates a coupon template (the near miss)
        ['DELETE', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01'],          // ends a coupon activity
        ['POST', R2_PATHS.create], ['POST', R2_PATHS.edit], ['POST', CAMPAIGN_PATHS.status],
        ['POST', 'edith:/live-flash/group'], ['PUT', 'edith:/live-flash/group/abc/active'],   // create / pause-resume a flash sale
        ['POST', 'edith:/campaign/sign_protocol'], ['POST', 'edith:/campaign/sub_activity/abc/target'],
        ['POST', 'edith:/hubble/activity/seller/submit'], ['POST', 'edith:/review/v2/activity'],
        // the stock pages' own writes: POST low_inventory_alarm SETS the alarm the GET on the same path reads; the rest adjust, clear, set, export
        ['POST', INVENTORY_PATHS.lowAlarm], ['POST', 'edith:/inventory/set_rollback_strategy'], ['POST', 'edith:/product/export_stock_log'],
        ['POST', 'edith:/product/export_stock_details'], ['POST', 'edith:/product/adjust_sku_stock'], ['POST', 'edith:/product/batch_clear_sku_stock'],
        ['POST', 'edith:/product/batch_update_stock'],
        ['POST', 'edith:/logistics/warehouse/seller_warehouse/list'],                 // the warehouse lists are GETs: a POST to them is not the page's read
        // the order side's own writes and near misses: 标记为已处理 changes a record; a pickup fee ESTIMATE is a quote request the page makes with a body, not a list
        ['POST', LOGISTICS_ABNORMAL_PATHS.query.replace('/query', '/mark')], ['POST', 'edith:/pickup/estimateminfee'],
        ['POST', 'edith:/fulfillment/order/ship'], ['POST', 'edith:/v1/electronic_bill/apply'], ['POST', 'edith:/fulfillment/merge/dispatch'],
        ['POST', 'edith:/logistics/abnormal/export'],
        ['POST', 'edith:/cs/ticket/node/finish'], ['POST', 'edith:/cs/ticket/create'], ['POST', 'edith:/upload/web/permit'],      // answering a ticket, creating one, an upload permit: not reads
    ]) {
        assert.equal(isReadRequest(method, pathnameOf(p)), false, `${method} ${p}`);
        assert.throws(() => assertReadRequest({ method, url: build(p, method).url }), (e) => e.code === 'READ_GUARD' && e.exitCode === 2 && /nothing was sent/.test(e.message), `${method} ${p}`);
    }
});

test('"*" matches exactly one path segment', () => {
    assert.equal(isReadRequest('POST', '/api/edith/campaign/sub_activity/abc123/pool-item'), true);
    assert.equal(isReadRequest('POST', '/api/edith/campaign/sub_activity/a/b/pool-item'), false);
    assert.equal(isReadRequest('POST', '/api/edith/campaign/sub_activity//pool-item'), false);
    assert.equal(isReadRequest('POST', '/api/edith/campaign/sub_activity/abc123/pool-item/extra'), false);
    assert.equal(isReadRequest('POST', '/x/api/edith/campaign/search-signup-target'), false, 'anchored at the start');
});

test('readPlatform refuses before the transport is touched; callPlatform (writes) is not a reader and is unaffected', async () => {
    let sent = 0;
    const transport = { request: async () => { sent += 1; return { sent: true, status: 200, responseURL: '', text: '{"code":0,"success":true,"data":{}}', wire: {} }; } };
    await assert.rejects(() => readPlatform(transport, build('edith:/coupon/templates/v2', 'POST'), {}), (e) => e.code === 'READ_GUARD');
    assert.equal(sent, 0, 'the transport must not have been called');
    await readPlatform(transport, build('edith:/coupon/templates/v2', 'GET'), {});
    assert.equal(sent, 1);
    await callPlatform(transport, build(R2_PATHS.create, 'POST'), {});
    assert.equal(sent, 2, 'a write command sends through callPlatform, which the guard does not touch');
});

test('the registry is well-formed: unique, absolute /api/edith, /api/suez, /app_api/edith (the 买手合作 frontend\'s second base path) or (the 首页 service, which has no /api prefix) /edith/api/seller paths, each with its evidence', () => {
    const paths = READ_POSTS.map(([p]) => p);
    assert.equal(new Set(paths).size, paths.length, 'no duplicates');
    for (const [p, evidence] of READ_POSTS) {
        assert.match(p, /^\/((app_)?api\/(edith|suez)|edith\/api\/seller)\/[A-Za-z0-9_\-/*]+$/, p);
        assert.ok(typeof evidence === 'string' && evidence.length >= 8, `${p} needs its evidence`);
        assert.equal(p.includes('${'), false);
    }
});

test('an unreadable request is refused, not waved through', () => {
    assert.throws(() => assertReadRequest({ method: 'POST', url: 'not a url' }), (e) => e.code === 'READ_GUARD');
});

// ── the guard cannot be left out by accident: every place that sends is accounted for ──

test('only these commands send without readPlatform: api (the general tool), probe and sign-check (guarded first); the writes send through writePlatform (test/write-guard.test.mjs lists them)', () => {
    const dir = new URL('../src/commands/', import.meta.url);
    const sends = /\bcallPlatform\(|\bwritePlatform\(|\.request\(|\bprobeRead\(/;
    const direct = /\bcallPlatform\(|\.request\(|\bprobeRead\(/;
    const senders = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && direct.test(fs.readFileSync(new URL(f, dir), 'utf8'))).sort();
    assert.deepEqual(senders, ['api.mjs', 'probe.mjs', 'sign-check.mjs'],
        'a command that sends by itself must be added here on purpose — and be behind the read guard unless it is the general tool; a command that changes the platform sends through writePlatform');
    for (const sub of ['../src/ark/', '../src/ad/']) {
        const d = new URL(sub, import.meta.url);
        const bad = fs.readdirSync(d).filter((f) => f.endsWith('.mjs') && sends.test(fs.readFileSync(new URL(f, d), 'utf8')));
        assert.deepEqual(bad, [], `${sub} builds requests; it does not send them`);
    }
});

test('sign-check and probe apply the guard before anything else can happen (before a transport, and before the preview)', () => {
    const dir = new URL('../src/commands/', import.meta.url);
    const signCheck = fs.readFileSync(new URL('sign-check.mjs', dir), 'utf8');
    assert.ok(signCheck.indexOf('assertReadRequest(request)') !== -1);
    assert.ok(signCheck.indexOf('assertReadRequest(request)') < signCheck.indexOf('!opts.execute'), 'before the preview branch');
    assert.ok(signCheck.indexOf('assertReadRequest(request)') < signCheck.indexOf('new PageTransport('), 'before a transport is made');
    assert.ok(signCheck.indexOf('assertReadRequest(request)') < signCheck.indexOf("opts['read-only']"), 'before --read-only is even looked at');
    const probe = fs.readFileSync(new URL('probe.mjs', dir), 'utf8');
    assert.ok(probe.indexOf('assertReadRequest(request)') !== -1);
    assert.ok(probe.indexOf('assertReadRequest(request)') < probe.indexOf('!opts.execute'), 'before the preview branch');
    assert.ok(probe.indexOf('assertReadRequest(request)') < probe.indexOf('withPage('), 'before a transport is made');
    const platform = fs.readFileSync(new URL('../src/platform.mjs', import.meta.url), 'utf8');
    for (const fn of ['readPlatform', 'probeRead']) {
        const at = platform.indexOf(`export async function ${fn}(`);
        assert.ok(at !== -1, fn);
        const body = platform.slice(at, platform.indexOf('\n}\n', at));
        assert.ok(body.indexOf('assertReadRequest(request)') !== -1 && body.indexOf('assertReadRequest(request)') < body.search(/transport\.request\(|callPlatform\(/), `${fn}: the guard comes before the send`);
    }
});

// ── conditional reads: the same path queries with these body values and writes otherwise ──

test('a conditional read path is a read only with EXACTLY the page\'s body and no query string: switch_type queries with {group_type: 3, source: 5, is_query: true} and switches the fan group otherwise', async () => {
    const { CONDITIONAL_READ_POSTS, readCondition } = await import('../src/read-guard.mjs');
    const path = '/api/edith/shopping_fans_group/switch_type';
    assert.deepEqual(readCondition(path), { group_type: 3, source: 5, is_query: true });
    assert.equal(readCondition('/api/edith/display'), null, 'an unconditional read has no condition');
    const page = JSON.stringify({ group_type: 3, source: 5, is_query: true });
    assert.equal(isReadRequest('POST', path, page), true, 'the page\'s own query');
    assert.equal(isReadRequest('POST', path, { is_query: true, source: 5, group_type: 3 }), true, 'an object body, in any key order');
    for (const body of [null, '', '{}', JSON.stringify({ group_type: 3, source: 5, is_query: false }), JSON.stringify({ group_type: 3, source: 5 }), JSON.stringify({ is_query: true }),
        JSON.stringify({ is_query: 'true' }), JSON.stringify({ is_query: 1 }), '[{"is_query":true}]', 'is_query=true', 'not json',
        // extra keys: the server may read them (a second group type, a camelCase twin that says false)
        JSON.stringify({ group_type: 3, source: 5, is_query: true, to: 'new' }), JSON.stringify({ group_type: 99, source: 1, is_query: true }),
        JSON.stringify({ group_type: 3, source: 5, is_query: true, isQuery: false }),
        // a repeated key: JSON.parse keeps the last, a server may keep the first — and a text that is not the compact JSON of its own parse is not trusted
        '{"group_type":3,"source":5,"is_query":false,"is_query":true}', '{"group_type":3,"source":5,"is_query":true,"is_query":false}', '{ "group_type": 3, "source": 5, "is_query": true }']) {
        assert.equal(isReadRequest('POST', path, body), false, String(body));
        assert.throws(() => assertReadRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body }), (e) => e.code === 'READ_GUARD' && e.exitCode === 2 && /is_query/.test(e.message), String(body));
    }
    assert.doesNotThrow(() => assertReadRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: page }));
    // a query string is one more place a flag can hide
    for (const search of ['?is_query=false', '?x=1']) {
        assert.throws(() => assertReadRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${path}${search}`, body: page }), (e) => e.code === 'READ_GUARD' && e.exitCode === 2, search);
    }
    // a GET has no body to say which of the two this path is: it is not a read here, whatever the query says
    assert.equal(isReadRequest('GET', path), false);
    assert.throws(() => assertReadRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${path}?is_query=true` }), (e) => e.code === 'READ_GUARD' && /body decides read or write/.test(e.message));
    assert.equal(isReadRequest('GET', '/api/edith/display'), true, 'GET of an ordinary path is still a read');
    assert.equal(READ_POSTS.some(([p]) => p === path), false, 'never registered unconditionally');
    for (const [p, body, evidence] of CONDITIONAL_READ_POSTS) {
        assert.match(p, /^\/api\/edith\/[A-Za-z0-9_\-/]+$/, p);
        assert.ok(body && typeof body === 'object' && Object.keys(body).length > 0, `${p} needs its body condition`);
        assert.ok(typeof evidence === 'string' && evidence.length >= 8, `${p} needs its evidence`);
    }
});

test('the user module\'s writes on the same paths as its reads are refused: creating an operation plan, a crowd, an SMS template; sending an SMS', () => {
    for (const p of ['/api/edith/crm/activity', '/api/edith/crm/crowd', '/api/edith/crm/sms_template', '/api/edith/crm/sms_test_send', '/api/edith/crm/crowd_insight', '/api/edith/crm/crowd_estimate',
        '/api/edith/crm/activity_cancel', '/api/edith/earlybird/upsert']) {
        assert.equal(isReadRequest('POST', p), false, p);
    }
    for (const m of ['PUT', 'DELETE']) for (const p of ['/api/edith/crm/crowd', '/api/edith/crm/activity_cancel', '/api/edith/crm/sms_template']) assert.equal(isReadRequest(m, p), false, `${m} ${p}`);
    for (const p of ['/api/edith/crm/crowd_v2', '/api/edith/crm/activity', '/api/edith/crm/sms_template', '/api/edith/crm/user_crowd_asset_config_v2']) assert.equal(isReadRequest('GET', p), true, p);
});

test('a read goes only to a covered origin: another host, another scheme and a relative URL are refused before anything is sent — a GET and a registered POST alike', () => {
    for (const request of [
        { method: 'GET', url: 'https://other.example/api/edith/anything' },
        { method: 'POST', url: 'https://other.example/api/edith/product/search_item_v2', body: {} },
        { method: 'GET', url: 'http://ark.xiaohongshu.com/api/edith/anything' },
        { method: 'GET', url: 'https://ark.xiaohongshu.com.evil.example/api/edith/anything' },
        { method: 'GET', url: '/api/edith/anything' },
        { method: 'GET', url: '' },
        { method: 'GET' },
    ]) {
        assert.throws(() => assertReadRequest(request), (e) => e.code === 'READ_GUARD' && e.exitCode === 2 && /not an origin of a covered site/.test(e.message), JSON.stringify(request));
    }
    assertReadRequest({ method: 'GET', url: 'https://ark.xiaohongshu.com/api/edith/anything' });
    assertReadRequest({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/product/search_item_v2', body: {} });
});

test('a GET read that is caught by its name is exempted by listing its pathname with the reason; nothing else is exempted by it', () => {
    const path = '/api/edith/x/cancel_reason_list';
    assert.equal(getLooksLikeWrite(path), true, 'by its name it is a change');
    assert.equal(getLooksLikeWrite(path, [[path, 'a list of the reasons a buyer can pick (page code: only displayed)']]), false, 'exempted by its pathname');
    assert.equal(getLooksLikeWrite('/api/edith/x/cancel_order', [[path, 'why']]), true, 'another path is not exempted by this one');
    assert.equal(getLooksLikeWrite('/api/edith/x/cancel_reason_list/', []), true, 'an empty exemption list exempts nothing (a trailing slash is the same last segment)');
    assert.equal(getLooksLikeWrite('/', []), false, 'a root path has no last segment to name anything');
});

test('a request with an empty method is not a GET by default: it is refused, not read as one', () => {
    for (const method of ['', ' ', 'get ', 'FETCH']) {
        if (method.trim().toUpperCase() === 'GET') continue;
        assert.throws(() => assertReadRequest({ method, url: 'https://ark.xiaohongshu.com/api/edith/x/list' }), (e) => e.code === 'READ_GUARD', JSON.stringify(method));
    }
    assertReadRequest({ method: undefined, url: 'https://ark.xiaohongshu.com/api/edith/x/list' });   // no method at all is the default GET of a built request
});

test('a GET to the tool\'s own bulk-write paths (batch_*, bulk_*, copy_*) is refused by name; read names that merely contain such a word are not', () => {
    for (const path of ['/api/edith/product/batch_delete_sku', '/api/edith/product/batch_create_item', '/api/edith/product/batch_update_item', '/app_api/edith/distribution/plans/batch_create_plan',
        '/app_api/edith/distribution/plans/batch_update_plan', '/api/edith/product/copy_channel_sku', '/api/edith/x/bulk_cancel', '/api/edith/x/Batch-Remove']) {
        assert.equal(getLooksLikeWrite(path), true, path);
        assert.equal(isReadRequest('GET', path), false, `${path} is not a read by GET`);
    }
    for (const path of ['/api/edith/product/get_skus_by_item_ids', '/api/edith/product/query_task_status', '/api/edith/x/get_batch_status', '/api/edith/x/query_copy_rules', '/api/edith/x/batchsize']) {
        assert.equal(getLooksLikeWrite(path), false, `${path}: the word is not where a verb of change stands`);
    }
});

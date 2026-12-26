// `freight-insurance` (运费险 / 运费宝), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md): the shop-level answers, a package lookup that
// answers an unknown package exactly like a package without a policy, an order lookup that says 未找到订单信息。 for a package it does not know, and a policy shaped from the page
// code (none was ever seen live: the account has not enabled the service). Every value is invented. Asserted: what is sent (paths, queries and their order, the signing app of
// each request), that a package is read as an order before its insurance is asked, the strict readings, and that nothing is switched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import {
    INSURANCE_APP, INSURANCE_PATHS, LOOKUP_APP, ORDER_NOT_FOUND, PACKAGE_ID, POLICY_STATUS, lookupQuery, orderDetailBody, readActivityData, readLookup, readPackageKnown, readPolicy, readPremium,
    readShopInsurance,
} from '../src/ark/freight-insurance.mjs';
import * as insuranceCmd from '../src/commands/freight-insurance.mjs';
import { cli } from './support/cli.mjs';
import { NOW, failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const P = Object.fromEntries(Object.entries(INSURANCE_PATHS).map(([k, v]) => [k, v.replace('edith:', '/api/edith')]));
const NOW_MS = NOW.getTime();
const KNOWN = 'P100000000000000001';
const KNOWN_2 = 'P100000000000000002';
const UNKNOWN = 'P999999999999999999';

const shop = (over = {}) => ({ seller_carriage_insurance: { carriage_insurance_enabled: false, finance_balance_fen: 0, itemOpenCount: 3, insurance_update_time: NOW_MS, ...over } });
const premium = (over = {}) => ({
    red_origin_premium: 211, valid_types: ['STANDARD'], economy_premium: 233, economy_origin_premium: 233, red_premium: 211, enable_risk_rate_premium: true,
    applicableActivityList: [{
        estimatedDiscountPremium: 0, economyEstimatedDiscountPremium: 0,
        activity: { sellerPoolId: 1, discountDay: 15, priority: 1, carriageInsuranceExtraAttr: { bannerImage: 'http://img.example/fake' }, privilegeKey: 19, status: 1, endTime: NOW_MS + 86400e3, activityType: 3,
            discount: 0, createTime: NOW_MS - 86400e3, updateTime: NOW_MS - 86400e3, id: 7, name: 'fake activity', startTime: NOW_MS - 2 * 86400e3 },
    }],
    ...over,
});
const policy = (over = {}) => ({
    policy_no: 'fake-policy-1', status: 3, status_name: 'fake status', insurance_type: 1, effective_date: NOW_MS - 5 * 86400e3, give_money_at: NOW_MS - 86400e3, red_premium: 211, user_indemnity: 700,
    user_platform_indemnity: 100, user_indemnity_text: '', ...over,
});

/** cfg: shopEnabled, known (package ids the platform knows), policies { packageId: insurance object }, lookupEnabled override per package. */
function platform(cfg = {}) {
    const known = new Set(cfg.known ?? [KNOWN, KNOWN_2]);
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `GET ${P.shop}`) return ok(shop({ carriage_insurance_enabled: cfg.shopEnabled ?? false, ...(cfg.shopOver ?? {}) }));
        if (key === `GET ${P.premium}`) return ok(premium(cfg.premium));
        if (key === `GET ${P.activity}`) return cfg.activityData === undefined ? { code: 0, success: true, msg: 'ok' } : ok(cfg.activityData);
        if (key === `POST ${P.orderDetail}`) {
            if (!known.has(r.body.package_id)) return { code: 1132001, success: false, msg: '未找到订单信息。', data: null };
            return ok({ fulfillment_package: { package_id: cfg.detailPackageId ?? r.body.package_id, status: 6, status_desc: 'fake status text', receiver_name: 'fake-buyer-name' } });
        }
        if (key === `GET ${P.lookup}`) {
            const id = r.query.package_id;
            const insurance = cfg.policies?.[id];
            return ok({ seller_carriage_insurance_enabled: cfg.lookupEnabled?.[id] ?? cfg.shopEnabled ?? false, ...(insurance ? { insurance } : {}), ...(cfg.lookupOver ?? {}) });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(insuranceCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(insuranceCmd, platform, opts, cfg, check);
const sent = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

// ════════ the pure parts ════════

test('the queries and bodies are the page\'s: the lookup asks packageId then the shop flag, snake_case; the order detail asks the package', () => {
    assert.deepEqual(Object.entries(lookupQuery(KNOWN)), [['package_id', KNOWN], ['need_seller_carriage_insurance_enabled', true]]);
    assert.deepEqual(orderDetailBody(KNOWN), { package_id: KNOWN });
    assert.deepEqual(ORDER_NOT_FOUND, { message: '未找到订单信息。', code: 1132001, httpStatus: 200 });
    for (const good of [KNOWN, 'P100000000000000042']) assert.match(good, PACKAGE_ID);
    for (const bad of ['', 'p100000000000000001', 'P12', 'P1000000000000000010000000000', '100000000000000001', 'P100000000000000001 ', 'P1000000000a0000001']) assert.doesNotMatch(bad, PACKAGE_ID, bad);
});

test('the service state: the flag and the balance field are required, the open item count and the stamp are typed when present; the stamp that is the request time says so', () => {
    const r = readShopInsurance(shop(), NOW);
    assert.deepEqual([r.enabled, r.financeBalanceFen, r.openItemCount, r.updateTime.isRequestTime], [false, 0, 3, true]);
    assert.equal(readShopInsurance(shop({ insurance_update_time: NOW_MS - 3 * 3600e3 }), NOW).updateTime.isRequestTime, false);
    assert.equal(readShopInsurance(shop({ itemOpenCount: undefined, item_open_count: 4 }), NOW).openItemCount, 4, 'both casings are read');
    assert.equal(readShopInsurance(shop({ itemOpenCount: 0, item_open_count: 4 }), NOW).openItemCount, 0, 'a zero count is a count, not an absent one');
    assert.equal(readShopInsurance(shop({ itemOpenCount: undefined }), NOW).openItemCount, undefined);
    assert.deepEqual(readShopInsurance(shop({ brand_new: 1 }), NOW).otherFields, ['brand_new']);
    for (const bad of [null, {}, { seller_carriage_insurance: {} }, shop({ carriage_insurance_enabled: undefined }), shop({ carriage_insurance_enabled: 0 }), shop({ finance_balance_fen: undefined }),
        shop({ finance_balance_fen: '0' }), shop({ itemOpenCount: 'x' }), shop({ insurance_update_time: 'x' })]) {
        assert.throws(() => readShopInsurance(bad, NOW), mismatch, JSON.stringify(bad));
    }
});

test('the quote: numbers named premium are passed through (no unit is claimed), the activities are the ones the platform lists, a missing list or red_premium is SCHEMA_MISMATCH', () => {
    const r = readPremium(premium());
    assert.deepEqual([r.redPremium, r.redOriginPremium, r.economyPremium, r.economyOriginPremium, r.validTypes, r.riskRatePremiumEnabled], [211, 211, 233, 233, ['STANDARD'], true]);
    assert.equal(r.activities.length, 1);
    assert.deepEqual([r.activities[0].id, r.activities[0].name, r.activities[0].discountDay, r.activities[0].status], [7, 'fake activity', 15, 1]);
    assert.equal(r.activities[0].startTime.beijing.length, 19);
    assert.equal(JSON.stringify(r).includes('fake'), true);
    assert.equal(JSON.stringify(r).includes('img.example'), false, 'the banner picture is not output');
    assert.deepEqual(readPremium(premium({ applicableActivityList: [] })).activities, []);
    assert.equal(r.activities[0].estimatedDiscountPremium, 0, 'a zero estimate is shown');
    assert.equal('economyEstimatedDiscountPremium' in r.activities[0], true);
    const bare = readPremium(premium({ valid_types: undefined, enable_risk_rate_premium: undefined, applicableActivityList: [{ activity: { name: 'n' } }] }));
    assert.equal(bare.validTypes, undefined, 'an absent list of types is absent');
    assert.equal(bare.riskRatePremiumEnabled, undefined);
    assert.equal('estimatedDiscountPremium' in bare.activities[0], false, 'an estimate the answer does not carry is not invented');
    assert.deepEqual(readPremium(premium({ brand_new: 1 })).otherFields, ['brand_new']);
    for (const bad of [null, {}, premium({ red_premium: undefined }), premium({ applicableActivityList: undefined }), premium({ valid_types: 'STANDARD' }), premium({ enable_risk_rate_premium: 'y' }),
        premium({ applicableActivityList: [{ activity: null }] }), premium({ applicableActivityList: [{ activity: { name: 3 } }] }), premium({ applicableActivityList: [null] }), premium({ applicableActivityList: [7] })]) {
        assert.throws(() => readPremium(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
});

test('get_activity_data: an ok answer with no data is "ok-without-data" (not "no activity"); an object is named, anything else is SCHEMA_MISMATCH', () => {
    assert.deepEqual(readActivityData(undefined), { answered: 'ok-without-data' });
    assert.deepEqual(readActivityData(null), { answered: 'ok-without-data' });
    assert.deepEqual(readActivityData({ b: 1, a: 2 }), { answered: 'data', fieldNames: ['a', 'b'] });
    assert.throws(() => readActivityData([1]), mismatch);
    assert.throws(() => readActivityData('x'), mismatch);
});

test('an order answer must be the asked package: a missing package, another package, or no object is SCHEMA_MISMATCH', () => {
    assert.deepEqual(readPackageKnown({ fulfillment_package: { package_id: KNOWN, status: 4, status_desc: 'fake text', receiver_name: 'fake' } }, KNOWN), { found: true, orderStatus: 4, orderStatusText: 'fake text' });
    assert.deepEqual(readPackageKnown({ fulfillment_package: { package_id: KNOWN } }, KNOWN), { found: true });
    for (const bad of [null, {}, { fulfillment_package: null }, { fulfillment_package: { package_id: KNOWN_2 } }, { fulfillment_package: [] }]) {
        assert.throws(() => readPackageKnown(bad, KNOWN), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readPackageKnown({}, KNOWN), /no fulfillment_package/);
    assert.throws(() => readPackageKnown({ fulfillment_package: null }, KNOWN), /no fulfillment_package/);
    assert.throws(() => readPackageKnown({ fulfillment_package: { package_id: KNOWN_2 } }, KNOWN), /a package other than/);
});

test('a policy (shaped from the page code; never seen live): fields under either casing, amounts as 分, times as stamps, the page\'s status words; unknown fields are named', () => {
    const r = readPolicy(policy({ brand_new_field: 1 }));
    assert.deepEqual([r.policyNo, r.status, r.statusLabel, r.statusName, r.insuranceType, r.insuranceTypeName], ['fake-policy-1', 3, POLICY_STATUS[3], 'fake status', 1, 'SELLER']);
    assert.deepEqual([r.redPremiumFen, r.userIndemnityFen, r.userPlatformIndemnityFen, r.userIndemnityText], [211, 700, 100, '']);
    assert.equal(r.effectiveDate.ms, NOW_MS - 5 * 86400e3);
    assert.equal(r.giveMoneyAt.beijing.length, 19);
    assert.deepEqual(r.otherFields, ['brand_new_field']);
    const camel = readPolicy({ policyNo: 'p', status: 2, statusName: 's', insuranceType: 2, effectiveDate: 1, giveMoneyAt: 2, redPremium: 3, userIndemnity: 4, userPlatformIndemnity: 5 });
    assert.deepEqual([camel.policyNo, camel.insuranceTypeName, camel.redPremiumFen, camel.userPlatformIndemnityFen], ['p', 'PLATFORM', 3, 5]);
    assert.equal(readPolicy({ status: 99 }).statusLabel, null, 'a status the page does not name has no label');
    assert.deepEqual(Object.keys(POLICY_STATUS).map(Number), [1, 2, 3, 4, 5, 6, 7]);
    for (const bad of [null, 'x', [], policy({ status: '3' }), policy({ policy_no: 5 }), policy({ effective_date: 'x' }), policy({ red_premium: null, user_indemnity: 'x' })]) {
        assert.throws(() => readPolicy(bad), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
});

test('the lookup: the shop flag was asked for so it must be there; no insurance is null; unknown fields are named', () => {
    assert.deepEqual(readLookup({ seller_carriage_insurance_enabled: false }), { shopEnabled: false, policy: null });
    const r = readLookup({ seller_carriage_insurance_enabled: true, insurance: policy(), extra: 1 });
    assert.deepEqual([r.shopEnabled, r.policy.status, r.otherFields], [true, 3, ['extra']]);
    for (const bad of [null, {}, { insurance: policy() }, { seller_carriage_insurance_enabled: 'false' }]) assert.throws(() => readLookup(bad), mismatch);
});

// ════════ the command ════════

test('shop view: the service, the quote (with the page\'s cache-buster) and the activity data — three GETs, signed as the order frontend, no package asked', async () => {
    const { r, h } = await runWith({ view: 'shop' });
    assert.deepEqual(sent(h), ['GET fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2', 'GET fulfillment-data/premium', 'GET fulfillment-data/freight_insurance/get_activity_data']);
    assert.equal(h.seen[1].query.t, String(NOW_MS));
    for (const s of h.seen) {
        assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, INSURANCE_APP);
        assert.equal(s.rawBody, null);
    }
    assert.deepEqual([r.shop.service.enabled, r.shop.service.financeBalanceFen], [false, 0]);
    assert.equal(r.shop.premium.redPremium, 211);
    assert.deepEqual(r.shop.activityData, { answered: 'ok-without-data' });
    assert.equal(r.packages, undefined);
    assert.equal(r.crossChecks, undefined);
    assert.deepEqual(r.problems, []);
    assert.ok(r.units.absence && r.units.premium && r.units.policy);
});

test('a package is read as an order first, then its insurance; a known package without a policy is said to be exactly that', async () => {
    const { r, h } = await runWith({ view: 'packages', package: [KNOWN] });
    assert.deepEqual(sent(h), ['POST fulfillment/order/detail', 'GET fulfillment-data/carraige_insurance']);
    assert.equal(h.seen[0].rawBody, `{"package_id":"${KNOWN}"}`);
    assert.equal(h.seen[1].search, `?package_id=${KNOWN}&need_seller_carriage_insurance_enabled=true`);
    assert.equal(decodeXsCommon(h.seen[0].headers['x-s-common']).x3, INSURANCE_APP);
    assert.equal(decodeXsCommon(h.seen[1].headers['x-s-common']).x3, LOOKUP_APP, 'the lookup is signed as the after-sale page signs it');
    assert.deepEqual(r.packages, [{
        packageId: KNOWN, found: true, orderStatus: 6, orderStatusText: 'fake status text', shopEnabled: false, policy: null, meaning: 'a package the platform knows, with no policy on record',
    }]);
    assert.equal(r.shop, undefined);
    assert.equal(JSON.stringify(r).includes('fake-buyer-name'), false, 'nothing of the order but its status is output');
});

test('a package the platform does not know: said so with the platform\'s words, and its insurance is NOT asked (the platform would have answered "no policy")', async () => {
    const { r, h } = await runWith({ view: 'packages', package: [UNKNOWN] });
    assert.deepEqual(sent(h), ['POST fulfillment/order/detail']);
    assert.deepEqual(r.packages, [{ packageId: UNKNOWN, found: false, platformSaid: '未找到订单信息。', policy: null, meaning: 'the platform does not know this package; its insurance was not asked' }]);
});

test('the same words under another code are an error, not a "not found"', async () => {
    const wrong = (opts) => failsWithPlatform(insuranceCmd, () => (r) => (r.pathname.endsWith('/order/detail') ? { code: 500, success: false, msg: '未找到订单信息。', data: null } : ok({})), opts, {},
        (e) => e.code === 'PLATFORM_ERROR');
    await wrong({ view: 'packages', package: [KNOWN] });
});

test('all: the shop first, then each package; the flag in each package answer is compared with the service\'s', async () => {
    const { r, h } = await runWith({ package: [KNOWN, UNKNOWN, KNOWN_2] });
    assert.deepEqual(sent(h), [
        'GET fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2', 'GET fulfillment-data/premium', 'GET fulfillment-data/freight_insurance/get_activity_data',
        'POST fulfillment/order/detail', 'GET fulfillment-data/carraige_insurance', 'POST fulfillment/order/detail', 'POST fulfillment/order/detail', 'GET fulfillment-data/carraige_insurance',
    ]);
    assert.deepEqual(r.packages.map((p) => [p.packageId, p.found]), [[KNOWN, true], [UNKNOWN, false], [KNOWN_2, true]]);
    assert.deepEqual(r.crossChecks, [{ check: r.crossChecks[0].check, service: false, packagesAsked: 2, disagree: 0, agree: true }]);
    assert.deepEqual(r.problems, []);
});

test('a package answer that states another flag than the service is a problem the result carries; the packages are still shown', async () => {
    const { r } = await runWith({ package: [KNOWN, KNOWN_2] }, { shopEnabled: false, lookupEnabled: { [KNOWN_2]: true } });
    assert.deepEqual(r.crossChecks.map((c) => [c.disagree, c.agree]), [[1, false]]);
    assert.match(r.problems[0], /1 package answer\(s\) state a different seller_carriage_insurance_enabled/);
    assert.equal(r.packages[1].shopEnabled, true);
});

test('a policy that exists is shown with its fields (the shop has the service on)', async () => {
    const { r } = await runWith({ package: [KNOWN] }, { shopEnabled: true, policies: { [KNOWN]: policy() } });
    assert.equal(r.shop.service.enabled, true);
    const p = r.packages[0];
    assert.equal(p.meaning, undefined);
    assert.deepEqual([p.policy.policyNo, p.policy.statusLabel, p.policy.redPremiumFen, p.policy.userIndemnityFen, p.policy.insuranceTypeName], ['fake-policy-1', '已赔付', 211, 700, 'SELLER']);
    assert.deepEqual(r.crossChecks.map((c) => c.agree), [true]);
});

test('an order answered for another package, or an insurance answer without the flag, stops the run as a changed answer', async () => {
    await failsWith({ view: 'packages', package: [KNOWN] }, { detailPackageId: KNOWN_2 }, mismatch);
    const h = await failsWithPlatform(insuranceCmd, () => (r) => {
        if (r.pathname.endsWith('/order/detail')) return ok({ fulfillment_package: { package_id: r.body.package_id } });
        return ok({ insurance: policy() });
    }, { view: 'packages', package: [KNOWN] }, {}, mismatch);
    assert.equal(h.seen.length, 2);
});

test('nothing is switched: every request is a registered read and none is the switch', async () => {
    const { h } = await runWith({ package: [KNOWN, UNKNOWN] });
    for (const s of h.seen) {
        assert.equal(isReadRequest(s.method, s.pathname, s.body), true, `${s.method} ${s.pathname}`);
        assert.doesNotMatch(s.pathname, /switch|set_|update|create/);
    }
    for (const path of Object.values(INSURANCE_PATHS)) assert.doesNotMatch(path, /switch|set_|update|create|cancel/, path);
});

test('--raw: the insurance endpoints\' answers as they are, marked sensitive; the order answer (buyer data) is never in it', async () => {
    const { out, r, h } = await runWith({ package: [KNOWN], raw: true });
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /^\[RAW\]/.test(n)));
    assert.equal(r.raw.service.seller_carriage_insurance.itemOpenCount, 3);
    assert.equal(r.raw.activityData, null);
    assert.ok(r.raw[`lookup ${KNOWN}`]);
    assert.equal(JSON.stringify(r.raw).includes('fake-buyer-name'), false);
});

test('options are checked before anything is sent: view, package forms, the cap, and the views that need or refuse a package', async () => {
    const many = Array.from({ length: 21 }, (_, i) => `P1000000000000000${String(i).padStart(2, '0')}`);
    for (const bad of [{ view: '' }, { view: 'nope' }, { view: 'packages' }, { view: 'shop', package: [KNOWN] }, { package: ['not-a-package'] }, { package: [' '] }, { package: many }]) {
        const h = await failsWith(bad, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(bad));
    }
    const dup = await runWith({ view: 'packages', package: [`${KNOWN},${KNOWN}`] });
    assert.equal(dup.r.packages.length, 1, 'a package asked twice is read once');
    const exactly = await runWith({ view: 'packages', package: [many.slice(0, 20).join(',')] });
    assert.equal(exactly.r.packages.length, 20, 'the cap is 20: twenty are read');
    const none = await runWith({});
    assert.equal(none.r.packages, undefined, 'no package asked: no package block');
    assert.equal(none.r.crossChecks, undefined);
});

test('through the CLI: listed, with help, and a bad package id is a usage error (exit 2) before a browser is touched', async () => {
    const help = await cli(['freight-insurance', '--help'], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /freight-insurance/);
    const bad = await cli(['freight-insurance', '--package', 'zzz'], { XHS_CDP_ENDPOINT: 'http://127.0.0.1:1' });
    assert.equal(bad.code, 2);
});

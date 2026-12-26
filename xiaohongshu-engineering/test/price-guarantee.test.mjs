// `price-guarantee` (买贵必赔 / 价优, hubble) against a simulated platform that answers the shapes read live 2026-10-13 (the auto switch, the registered list — empty, the price list rows,
// the invitation, the pre-activity items) and what the page's code says for the rest (a registered row, the SKU-level qualification — which the real platform answered with an error).
// Every value is fictitious. What is asserted: the requests the page sends (one SKU each, camelCase on the wire), that nothing is sent unless the page's own rules let the SKU be
// picked / exited / changed, what is read before and after, the units (分 and 元), every outcome that is not clean, that no name of the account is in a result, that a write never goes
// over direct HTTP while the read action may, and the guard's body shapes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_SKUS, PRICE_LEVEL, QUALIFICATION, STATE, STATE_NAMES, SUBMIT_SOURCE, alreadyEnrolled, changePriceBody, changePriceRefusal, checkAction, checkSkuIds, enrollBody, enrollRefusal, fenToYuan,
    judgeAuto, judgeCancel, judgeChangePrice, judgeEnroll, parseAutoStatus, parseCanInvited, parseChangeFailures, parseInvitedList, parsePreSkus, parsePriceCompete, parseRegistered,
    parseSubmitResult, priceCompeteBody, registeredBody, yuanToFen,
} from '../src/ark/price-guarantee.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/price-guarantee.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const H = '/api/edith/hubble';
const SKU = '6cc000000000000000000a01';
const SKU2 = '6cc000000000000000000a02';
const SKU3 = '6cc000000000000000000a03';
const ITEM = '6cc000000000000000000b01';
const ITEM2 = '6cc000000000000000000b02';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const SECRETS = Object.freeze(['SKU-NAME-SECRET', 'ITEM-NAME-SECRET', 'https://img.example/secret.png', 'VARIANT-SECRET']);

/** The platform's envelope for hubble: {code 200, success, data: {response: {success, code, msg}, …}}. */
const okH = (data = {}) => ({ code: 200, success: true, msg: 'success', data: { response: { success: true, code: 200, msg: 'success' }, ...data } });
const priceRow = (skuId = SKU, over = {}) => ({
    skuId, itemId: ITEM, itemName: 'ITEM-NAME-SECRET', imageUrl: 'https://img.example/secret.png', variantTexts: 'VARIANT-SECRET',
    currentPriceCent: 8800, currentDiscountPriceCent: 8800, baseTargetDiscountPriceCent: 7900, finalTargetDiscountPriceCent: 7900, displayChangePrice: true, ...over,
});
const regSku = (skuId = SKU, state = 2, over = {}) => ({ skuId, skuName: 'SKU-NAME-SECRET', skuImage: 'https://img.example/secret.png', state, stateName: 'N', stateDesc: '', submitSource: 1, isAuditFree: false, latestSubmitTime: 1790000000, ...over });

/**
 * cfg: registered ([{itemId, skus}]), poor / medium (price rows), pre ({ [itemId]: { 1: [...], 2: [...] } }), preFails, auto (boolean), can (boolean), invited ([skuIds]),
 * enroll ('apply' | 'none' | 'fail'), cancel ('apply' | 'none'), autoSet ('apply' | 'none'), change ('apply' | 'none' | 'fail'), keywordApplied, lag (reads after a write that
 * still show the old state), answer (replaces a write's answer), data (extra data of a write's answer), readFailsAfter.
 */
function platform(cfg = {}) {
    const c = { registered: [], poor: [], medium: [], pre: {}, auto: false, can: false, invited: [], enroll: 'apply', cancel: 'apply', autoSet: 'apply', change: 'apply', keywordApplied: true, lag: 0, ...cfg };
    const st = { registered: c.registered.map((i) => ({ ...i, skus: i.skus.map((s) => ({ ...s })) })), poor: [...c.poor], medium: [...c.medium], auto: c.auto, writes: [], reads: [], old: null, stale: 0 };
    const snapshot = () => ({ registered: JSON.parse(JSON.stringify(st.registered)), poor: [...st.poor], medium: [...st.medium], auto: st.auto });
    const view = () => (st.stale > 0 ? st.old : st);
    const tick = () => { if (st.stale > 0) st.stale -= 1; };
    const handler = (r) => {
        const isWrite = ['batch_submit_sku_activity', 'change_auto_submit_status', 'activity/sku/cancel', 'batch_change_price'].some((p) => r.pathname.endsWith(p));
        if (!isWrite) st.reads.push(r.pathname.replace(`${H}/`, ''));
        if (c.readFailsAfter && st.writes.length && !isWrite) return { code: -1, success: false, msg: '[服务端处理失败] hubble' };
        if (r.pathname === `${H}/mgbp/query_auto_submit_status`) { const v = view(); tick(); return okH({ hasAutoSubmitted: v.auto }); }
        if (r.pathname === `${H}/mgbp/activity/sku/search`) {
            const v = view();
            tick();
            const f = r.body.searchFilter ?? {};
            let items = v.registered;
            if (c.keywordApplied && f.skuId) items = items.filter((i) => i.skus.some((s) => s.skuId === f.skuId)).map((i) => ({ ...i, skus: i.skus.filter((s) => s.skuId === f.skuId) }));
            if (c.keywordApplied && f.itemId) items = items.filter((i) => i.itemId === f.itemId);
            const size = c.pageCap ?? r.body.pageSize;
            const page = items.slice((r.body.pageNo - 1) * size, r.body.pageNo * size);
            return okH({ data: page, total: items.length });
        }
        if (r.pathname === `${H}/search_price_compete_sku`) {
            const v = view();
            tick();
            const rows = (r.body.priceCompetitiveType === 3 ? v.poor : v.medium).filter((x) => !c.keywordApplied || !r.body.keyword || x.skuId === r.body.keyword);
            return okH(rows.length === 0 ? { data: [] } : { data: rows, pageInfo: { pageNo: r.body.pageSize, pageSize: 1, total: rows.length }, priceTimestamp: 1790000000123 });
        }
        if (r.pathname === `${H}/search_mgbp_pre_activity_skus`) {
            if (c.preFails) return { code: -1, success: false, msg: '[服务端处理失败]Internal error processing [searchMgbpPreActivitySkus] 规格校验异常，请稍后重试', data: null };
            const rows = c.pre[r.body.searchFilter.itemId]?.[r.body.scene] ?? [];
            return okH({ data: rows, total: rows.length });
        }
        if (r.pathname === `${H}/mgbp/can_special_invitated`) return okH({ result: c.can });
        if (r.pathname === `${H}/mgbp/query_special_invitated_item_list`) {
            return okH({ data: c.invited.length ? [{ itemId: ITEM, skus: c.invited.map((s) => ({ skuId: s })) }] : [], totalItems: c.invited.length ? 1 : 0, totalSkus: c.invited.length });
        }
        if (r.pathname === `${H}/batch_submit_sku_activity`) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (c.answer) return c.answer;
            st.old = snapshot();
            st.stale = c.lag;
            const failSkuIds = [];
            for (const id of r.body.skuIds) {
                if (c.enroll === 'fail') { failSkuIds.push(id); continue; }
                if (c.enroll === 'apply') {
                    const sku = regSku(id, r.body.submitSource === 2 ? 2 : 1, { submitSource: r.body.submitSource ?? 1, isAuditFree: r.body.submitSource === 2 });
                    const item = st.registered.find((i) => i.itemId === ITEM);
                    if (item) item.skus.push(sku); else st.registered.push({ itemId: ITEM, itemName: 'ITEM-NAME-SECRET', skus: [sku] });
                }
            }
            return okH({ submitResult: { total: r.body.skuIds.length, sucNums: r.body.skuIds.length - failSkuIds.length, failNums: failSkuIds.length, failSkuIds }, ...(c.data ?? {}) });
        }
        if (r.pathname === `${H}/mgbp/change_auto_submit_status`) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (c.answer) return c.answer;
            st.old = snapshot();
            st.stale = c.lag;
            if (c.autoSet === 'apply') st.auto = r.body.changeType === 1;
            return okH(c.data ?? {});
        }
        if (r.pathname === `${H}/mgbp/activity/sku/cancel`) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (c.answer) return c.answer;
            st.old = snapshot();
            st.stale = c.lag;
            if (c.cancel === 'apply') for (const i of st.registered) for (const s of i.skus) if (r.body.skuIds?.includes(s.skuId)) s.state = 4;
            return okH(c.data ?? {});
        }
        if (r.pathname === `${H}/price_compete/batch_change_price`) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (c.answer) return c.answer;
            st.old = snapshot();
            st.stale = c.lag;
            const ids = r.body.changePriceSkus.map((x) => x.skuId);
            if (c.change === 'fail') return okH({ failedSkus: ids.map((skuId) => ({ skuId, errorDesc: '价格低于成本线', itemName: 'ITEM-NAME-SECRET' })), ...(c.data ?? {}) });
            if (c.change === 'apply') { st.poor = st.poor.filter((x) => !ids.includes(x.skuId)); st.medium = st.medium.filter((x) => !ids.includes(x.skuId)); }
            return okH({ failedSkus: [], ...(c.data ?? {}) });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler, cfg: c };
}
const run = async (opts = {}, cfg = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, it: out.result.items?.[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method === 'POST' ? '' : `${s.method} `}${s.pathname.replace(`${H}/`, '')}`);
const eligible = { [ITEM]: { 1: [{ skuId: SKU, qualificationState: 1, qualificationDesc: '可报名', price: 8800 }, { skuId: SKU2, qualificationState: 3, qualificationDesc: '库存不足', price: 8800 }], 2: [{ skuId: SKU3, qualificationState: 2, qualificationDesc: '价格不满足', price: 99900 }] } };

// ════════ the pure parts ════════

test('checkAction / checkSkuIds / yuanToFen: the actions, 1 to 10 distinct SKU ids, 元 → 分 by splitting the digits (no floating point)', () => {
    assert.equal(checkAction(' enroll '), 'enroll');
    for (const bad of [undefined, '', 'both', 'Enroll', 'enrol']) assert.throws(() => checkAction(bad), usage, String(bad));
    assert.deepEqual(checkSkuIds([`${SKU},${SKU2}`, SKU3]), [SKU, SKU2, SKU3]);
    assert.equal(MAX_SKUS, 10);
    assert.equal(checkSkuIds(Array.from({ length: 10 }, (_, i) => `6cc00000000000000000${String(i).padStart(4, '0')}`)).length, 10);
    for (const bad of [undefined, [], [''], [`${SKU},${SKU}`], ['x'], [`${SKU}/../a`], Array.from({ length: 11 }, (_, i) => `6cc00000000000000000${String(i).padStart(4, '0')}`)]) assert.throws(() => checkSkuIds(bad), usage, JSON.stringify(bad)?.slice(0, 50));
    assert.throws(() => checkSkuIds([SKU, SKU2], { max: 1 }), usage);
    assert.deepEqual([yuanToFen('79'), yuanToFen('79.9'), yuanToFen('79.90'), yuanToFen('0.01'), yuanToFen(' 1234.56 ')], [7900, 7990, 7990, 1, 123456]);
    for (const bad of ['', 'x', '1.234', '-1', '0', '0.00', '1e3', '.5', '5.']) assert.throws(() => yuanToFen(bad), usage, bad);
    assert.deepEqual([fenToYuan(7900), fenToYuan(5), fenToYuan(123456), fenToYuan(0)], ['79.00', '0.05', '1234.56', '0.00']);
});

test('the bodies are the page\'s: enrol {skuIds[, submitSource: 2]}, change-price the five fields in the page\'s order, the lists in the page\'s key order — camelCase on the wire', () => {
    assert.deepEqual(enrollBody({ skuIds: [SKU] }), { skuIds: [SKU] });
    assert.deepEqual(enrollBody({ skuIds: [SKU], specialInvitation: true }), { skuIds: [SKU], submitSource: 2 });
    assert.deepEqual(Object.keys(changePriceBody(priceRow())), ['changePriceSkus']);
    assert.deepEqual(Object.keys(changePriceBody(priceRow()).changePriceSkus[0]), ['skuId', 'currentPriceCent', 'currentDiscountPriceCent', 'baseTargetDiscountPriceCent', 'finalTargetDiscountPriceCent']);
    assert.equal(JSON.stringify(changePriceBody(priceRow()).changePriceSkus[0]).includes('SECRET'), false, 'only the five fields of the row are picked');
    assert.deepEqual(registeredBody({ skuId: SKU }), { pageNo: 1, pageSize: 20, searchFilter: { onlyRectification: false, skuId: SKU } });
    assert.deepEqual(Object.keys(priceCompeteBody({ level: 3, keyword: SKU })), ['scenarioType', 'pageNo', 'pageSize', 'priceCompetitiveType', 'keyword']);
    assert.throws(() => registeredBody({ skuId: 'x' }), usage);
});

test('the answers, as read live: the auto switch, the registered list (the page\'s shape), the price list with and without pageInfo, the pre-activity SKUs, the invitation', () => {
    assert.deepEqual(parseAutoStatus({ response: { success: true }, hasAutoSubmitted: false }), { hasAutoSubmitted: false });
    for (const bad of [null, {}, { hasAutoSubmitted: 'no' }, { hasAutoSubmitted: 0 }]) assert.throws(() => parseAutoStatus(bad), mismatch);
    const reg = parseRegistered({ data: [{ itemId: ITEM, itemName: 'ITEM-NAME-SECRET', skus: [regSku(SKU, 2), regSku(SKU2, 6)] }], total: 1 });
    assert.deepEqual([reg.total, reg.itemCount, reg.skus.map((s) => [s.skuId, s.state, s.itemId])], [1, 1, [[SKU, 2, ITEM], [SKU2, 6, ITEM]]]);
    assert.equal(JSON.stringify(reg).includes('SECRET'), false);
    assert.deepEqual(parseRegistered({ data: [], total: 0 }), { total: 0, itemCount: 0, skus: [] });
    for (const bad of [null, {}, { data: [] }, { data: {}, total: 0 }, { data: [], total: -1 }, { data: [{ skus: [] }], total: 1 }, { data: [{ itemId: ITEM }], total: 1 },
        { data: [{ itemId: ITEM, skus: [{ state: 2 }] }], total: 1 }, { data: [{ itemId: ITEM, skus: [{ skuId: SKU, state: 7 }] }], total: 1 }, { data: [{ itemId: ITEM, skus: [{ skuId: SKU, state: '2' }] }], total: 1 }]) {
        assert.throws(() => parseRegistered(bad), mismatch, JSON.stringify(bad).slice(0, 70));
    }
    // the price list: a row with its pageInfo, and an empty list that has none (both read live)
    const one = parsePriceCompete({ data: [priceRow()], pageInfo: { pageNo: 5, pageSize: 1, total: 1 }, priceTimestamp: 1 });
    assert.deepEqual([one.total, one.rows.length, one.rows[0].finalTargetDiscountPriceCent, one.rows[0].displayChangePrice], [1, 1, 7900, true]);
    assert.equal(JSON.stringify(one).includes('SECRET'), false, 'names, image and variant text are not carried');
    assert.deepEqual(parsePriceCompete({ data: [] }), { total: null, rows: [] });
    for (const bad of [null, {}, { data: {} }, { data: [priceRow()] }, { data: [priceRow()], pageInfo: {} }, { data: [priceRow(SKU, { displayChangePrice: undefined })], pageInfo: { total: 1 } },
        { data: [priceRow(SKU, { currentPriceCent: '8800' })], pageInfo: { total: 1 } }, { data: [priceRow(SKU, { finalTargetDiscountPriceCent: 7900.5 })], pageInfo: { total: 1 } },
        { data: [priceRow(SKU, { skuId: '' })], pageInfo: { total: 1 } }, { data: [priceRow(SKU, { itemId: undefined })], pageInfo: { total: 1 } }, { data: [], pageInfo: { total: 'x' } }]) {
        assert.throws(() => parsePriceCompete(bad), mismatch, JSON.stringify(bad).slice(0, 70));
    }
    assert.deepEqual(parsePreSkus({ data: [{ skuId: SKU, qualificationState: 1, qualificationDesc: '可报名' }], total: 1 }), [{ skuId: SKU, qualificationState: 1, qualificationDesc: '可报名' }]);
    for (const bad of [null, {}, { data: [{ qualificationState: 1 }] }, { data: [{ skuId: SKU, qualificationState: 9 }] }, { data: [{ skuId: SKU, qualificationState: '1' }] }]) assert.throws(() => parsePreSkus(bad), mismatch);
    assert.equal(parseCanInvited({ result: false }), false);
    assert.throws(() => parseCanInvited({}), mismatch);
    assert.deepEqual(parseInvitedList({ data: [{ itemId: ITEM, skus: [{ skuId: SKU }] }], totalItems: 1, totalSkus: 1 }), { totalItems: 1, totalSkus: 1, skuIds: [SKU] });
    assert.deepEqual(parseInvitedList({ data: [], totalItems: 0, totalSkus: 0 }).skuIds, []);
    for (const bad of [null, { data: [] }, { data: [], totalItems: 0 }, { data: [{ itemId: ITEM }], totalItems: 1, totalSkus: 1 }, { data: [{ itemId: ITEM, skus: [{}] }], totalItems: 1, totalSkus: 1 }]) assert.throws(() => parseInvitedList(bad), mismatch);
    assert.deepEqual(parseSubmitResult({ submitResult: { total: 2, sucNums: 1, failNums: 1, failSkuIds: [SKU2] } }), { total: 2, sucNums: 1, failNums: 1, failSkuIds: [SKU2] });
    assert.equal(parseSubmitResult({}), null);
    assert.equal(parseSubmitResult(null), null);
    assert.throws(() => parseSubmitResult({ submitResult: { failSkuIds: 'x' } }), mismatch);
    assert.throws(() => parseSubmitResult({ submitResult: { total: 'x' } }), mismatch);
    assert.deepEqual(parseChangeFailures({ failedSkus: [{ skuId: SKU, errorDesc: '低于成本', itemName: 'ITEM-NAME-SECRET' }] }), [{ skuId: SKU, errorDesc: '低于成本' }]);
    assert.deepEqual(parseChangeFailures({}), []);
    assert.throws(() => parseChangeFailures({ failedSkus: 'x' }), mismatch);
});

test('judgeEnroll / alreadyEnrolled: registered (1 / 2 / 6) is the state; ALLOW picks; another qualification, the other tab, or nowhere is a conflict; the invitation list decides a 平台特邀 enrolment', () => {
    const reg = (state) => ({ skuId: SKU, itemId: ITEM, state, stateName: null, submitSource: 1, isAuditFree: false });
    for (const state of [1, 2, 6]) assert.match(judgeEnroll({ skuId: SKU, registered: reg(state), qualification: null, invited: null }).why, /already in 买贵必赔/);
    for (const state of [3, 4, 5]) assert.equal(alreadyEnrolled(reg(state)), null, 're-registering after rejection / exit / disqualification is what the page offers');
    assert.equal(alreadyEnrolled(null), null);
    const q = (scene1, scene2 = null) => ({ skuId: SKU, registered: null, qualification: { scene1, scene2 }, invited: null });
    assert.deepEqual(judgeEnroll(q({ skuId: SKU, qualificationState: 1, qualificationDesc: null })), { ready: true, via: 'qualified' });
    assert.match(judgeEnroll(q({ skuId: SKU, qualificationState: 3, qualificationDesc: '库存不足' })).conflict, /qualificationState 3 \(库存不足\)/);
    assert.match(judgeEnroll(q(null, { skuId: SKU, qualificationState: 2, qualificationDesc: '价格不满足' })).conflict, /不可报名商品: qualificationState 2 \(价格不满足\)/);
    assert.match(judgeEnroll(q(null, null)).conflict, /neither under 可报名商品 nor under 不可报名商品/);
    // a rejected SKU may enrol again when it qualifies
    assert.equal(judgeEnroll({ skuId: SKU, registered: reg(3), qualification: { scene1: { skuId: SKU, qualificationState: 1, qualificationDesc: null }, scene2: null }, invited: null }).ready, true);
    const inv = { skuIds: [SKU], totalItems: 1, totalSkus: 1 };
    assert.deepEqual(judgeEnroll({ skuId: SKU, registered: null, qualification: null, invited: inv }), { ready: true, via: 'special-invitation' });
    assert.match(judgeEnroll({ skuId: SKU2, registered: null, qualification: null, invited: inv }).conflict, /not in the platform's special-invitation list/);
    assert.throws(() => judgeEnroll({ skuId: SKU, registered: null, qualification: null, invited: null }), /needs the qualification/);
    assert.deepEqual(Object.keys(QUALIFICATION), ['ALLOW', 'NOT_ALLOW', 'NO_STOCK', 'NOT_ON_SHELF']);
    assert.equal(STATE_NAMES[STATE.RECTIFICATION], 'Rectification');
});

test('judgeCancel / judgeAuto / judgeChangePrice: the page\'s rules; the 价优达标价 is the platform\'s and the --price must be it', () => {
    const reg = (state) => ({ skuId: SKU, itemId: ITEM, state, stateName: null });
    for (const state of [1, 2, 6]) assert.deepEqual(judgeCancel({ registered: reg(state) }), { ready: true });
    assert.match(judgeCancel({ registered: reg(4) }).why, /already exited/);
    for (const state of [3, 5]) assert.match(judgeCancel({ registered: reg(state) }).conflict, /offers 退出活动报名 for state 1 Pending, 2 Approved and 6 Rectification only/);
    assert.match(judgeCancel({ registered: null }).conflict, /not in the 买贵必赔 registered list/);
    assert.equal(judgeAuto({ open: true, status: { hasAutoSubmitted: true } }).atDesired, true);
    assert.deepEqual(judgeAuto({ open: true, status: { hasAutoSubmitted: false } }), { ready: true });
    assert.deepEqual(judgeAuto({ open: false, status: { hasAutoSubmitted: true } }), { ready: true });
    const lists = (poor = [priceRow()], medium = []) => ({ poor: poor.map((r) => parsePriceCompete({ data: [r], pageInfo: { total: 1 } }).rows[0]), medium: medium.map((r) => parsePriceCompete({ data: [r], pageInfo: { total: 1 } }).rows[0]) });
    const j = (over = {}, price = 7900, ls = lists([priceRow(SKU, over)])) => judgeChangePrice({ skuId: SKU, lists: ls, priceFen: price });
    assert.deepEqual([j().ready, j().level, j().row.finalTargetDiscountPriceCent], [true, 'poor', 7900]);
    assert.equal(judgeChangePrice({ skuId: SKU, lists: lists([], [priceRow()]), priceFen: 7900 }).level, 'medium');
    assert.match(j({}, 7800).conflict, /--price 78.00 is not the platform's 价优达标价 for this SKU now \(79.00 元\): it moves/);
    assert.match(j({ displayChangePrice: false }).conflict, /displayChangePrice false/);
    assert.match(j({ finalTargetDiscountPriceCent: 8800 }, 8800).conflict, /not below the current 券后价/);
    assert.match(j({ finalTargetDiscountPriceCent: 41000, baseTargetDiscountPriceCent: 41000 }, 41000).conflict, /not below the current 券后价/);
    assert.match(judgeChangePrice({ skuId: SKU, lists: lists([], []), priceFen: 7900 }).conflict, /neither of the page's price lists/);
    assert.throws(() => judgeChangePrice({ skuId: SKU, lists: lists([priceRow()], [priceRow()]), priceFen: 7900 }), mismatch);
});

// ════════ the write guard ════════

test('the registered writes: money / buyer-visible, their undo, one SKU a request; the guard holds each body to the page\'s shape', () => {
    const rows = ['hubble.sku.enroll', 'hubble.auto_submit.set', 'hubble.sku.cancel', 'hubble.price.change'].map((id) => writeEntry(id));
    assert.deepEqual(rows.map((e) => [e.id, e.risk, e.undo, e.live]), [
        ['hubble.sku.enroll', RISK.MONEY, 'hubble.sku.cancel', null], ['hubble.auto_submit.set', RISK.MONEY, 'self', null],
        ['hubble.sku.cancel', RISK.BUYER_VISIBLE, 'hubble.sku.enroll', null], ['hubble.price.change', RISK.MONEY, null, null],
    ]);
    const req = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${H}${path}`, body: JSON.stringify(body), headers: [] });
    const accept = (path, body, id) => assert.equal(assertWriteRequest(req(path, body), id).id, id);
    const reject = (path, body, id, re, why) => assert.throws(() => assertWriteRequest(req(path, body), id), (e) => refused(e) && re.test(e.message), why);
    accept('/batch_submit_sku_activity', { skuIds: [SKU] }, 'hubble.sku.enroll');
    accept('/batch_submit_sku_activity', { skuIds: [SKU], submitSource: 2 }, 'hubble.sku.enroll');
    for (const [body, re, why] of [
        [{ skuIds: [SKU, SKU2] }, /exactly one SKU/, 'two SKUs in one request'], [{ skuIds: [] }, /exactly one SKU/, 'none'], [{ skuIds: [5] }, /exactly one SKU/, 'a number'], [{ skuIds: 'x' }, /exactly one SKU/, 'text'],
        [{ skuIds: [SKU], submitSource: 1 }, /submitSource must be 2/, 'seller apply source'], [{ skuIds: [SKU], submitSource: 3 }, /submitSource must be 2/, 'the auto source'],
        [{ skuIds: [SKU], price: 1 }, /price/, 'a price'], [{ skuIds: [SKU], confirm: true }, /confirm/, 'a continue flag'], [{ skuIds: [SKU], itemIds: [ITEM] }, /itemIds/, 'the item form beside'],
    ]) reject('/batch_submit_sku_activity', body, 'hubble.sku.enroll', re, why);
    accept('/mgbp/change_auto_submit_status', { changeType: 1 }, 'hubble.auto_submit.set');
    accept('/mgbp/change_auto_submit_status', { changeType: 2 }, 'hubble.auto_submit.set');
    for (const body of [{ changeType: 0 }, { changeType: 3 }, { changeType: '1' }, {}, { changeType: 1, skuIds: [SKU] }]) reject('/mgbp/change_auto_submit_status', body, 'hubble.auto_submit.set', /changeType|skuIds/, JSON.stringify(body));
    accept('/mgbp/activity/sku/cancel', { skuIds: [SKU] }, 'hubble.sku.cancel');
    for (const body of [{ itemIds: [ITEM] }, { skuIds: [SKU, SKU2] }, { skuIds: [] }, { skuIds: [SKU], itemIds: [ITEM] }]) reject('/mgbp/activity/sku/cancel', body, 'hubble.sku.cancel', /skuIds|itemIds/, JSON.stringify(body));
    accept('/price_compete/batch_change_price', changePriceBody(priceRow()), 'hubble.price.change');
    const good = () => changePriceBody(priceRow());
    const mut = (f) => { const b = good(); f(b.changePriceSkus[0]); return b; };
    for (const [body, re, why] of [
        [{ changePriceSkus: [] }, /exactly one SKU entry/, 'none'], [{ changePriceSkus: [good().changePriceSkus[0], good().changePriceSkus[0]] }, /exactly one SKU entry/, 'two'],
        [mut((x) => { x.itemName = 'n'; }), /exactly \{skuId/, 'a name beside'], [mut((x) => { delete x.baseTargetDiscountPriceCent; }), /exactly \{skuId/, 'a field missing'],
        [mut((x) => { x.finalTargetDiscountPriceCent = 7900.5; }), /whole number of 分/, 'a fraction of a fen'], [mut((x) => { x.currentPriceCent = '8800'; }), /whole number of 分/, 'a text'],
        [mut((x) => { x.currentDiscountPriceCent = -1; }), /whole number of 分/, 'negative'], [mut((x) => { x.skuId = 'x'; }), /skuId must be/, 'a short id'],
        [{ changePriceSkus: [good().changePriceSkus[0]], price: 1 }, /price/, 'a key beside the list'],
    ]) reject('/price_compete/batch_change_price', body, 'hubble.price.change', re, why);
    // the read paths of the same prefix are not writes, and a write path is not a read
    for (const p of ['/mgbp/query_auto_submit_status', '/mgbp/activity/sku/search', '/search_price_compete_sku', '/search_mgbp_pre_activity_skus', '/search_mgbp_pre_activity_items', '/mgbp/can_special_invitated', '/mgbp/query_special_invitated_item_list']) {
        assert.equal(isReadRequest('POST', `${H}${p}`, '{}'), true, p);
        assert.throws(() => assertWriteRequest(req(p, {}), 'hubble.sku.enroll'), refused, `${p} is not the enrol write`);
    }
    for (const p of ['/batch_submit_sku_activity', '/mgbp/change_auto_submit_status', '/mgbp/activity/sku/cancel', '/price_compete/batch_change_price']) assert.equal(isReadRequest('POST', `${H}${p}`, '{}'), false, p);
    // the activity-side read of the carry write
    assert.equal(isReadRequest('POST', '/api/edith/is_enrolled', '{}'), true);
    assert.equal(isReadRequest('POST', '/api/edith/campaign/item/carry', '{}'), false);
});

// ════════ the command: enroll ════════

test('enroll preview: one batch_submit_sku_activity per SKU ({skuIds: [id]}), nothing read or sent', async () => {
    const { r, h, out } = await run({ action: 'enroll', 'sku-id': [`${SKU},${SKU2}`], 'item-id': ITEM });
    assert.deepEqual([h.seen.length, out.exitCode, r.executed, r.items.length, r.summary.overall], [0, 0, false, 2, 'PREVIEW_ONLY']);
    assert.deepEqual(r.items.map((i) => i.request.body), [{ skuIds: [SKU] }, { skuIds: [SKU2] }]);
    assert.equal(r.items[0].request.url, `https://ark.xiaohongshu.com${H}/batch_submit_sku_activity`);
    assert.deepEqual([r.write.id, r.write.risk, r.write.undo], ['hubble.sku.enroll', 'money', 'hubble.sku.cancel']);
    assert.match(r.items[0].undo, /xhs price-guarantee --action cancel --sku-id 6cc000000000000000000a01 --execute/);
    for (const x of r.items) assert.equal(assertWriteRequest({ method: 'POST', url: x.request.url, body: JSON.stringify(x.request.body), headers: [] }, r.write.id).id, r.write.id);
    const special = await run({ action: 'enroll', 'sku-id': [SKU], 'special-invitation': true });
    assert.deepEqual(special.r.items[0].request.body, { skuIds: [SKU], submitSource: 2 });
});

test('enroll (qualified): the registered state and the item\'s SKUs are read, ONE request, the registered state read again → VERIFIED_SUCCESS; the item\'s SKU list is read once for all SKUs', async () => {
    const { r, h, st, out, it } = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { pre: eligible });
    assert.deepEqual(seq(h), ['mgbp/activity/sku/search', 'search_mgbp_pre_activity_skus', 'batch_submit_sku_activity', 'mgbp/activity/sku/search']);
    assert.deepEqual(h.seen[1].body, { searchFilter: { itemId: ITEM }, scene: '1' });
    assert.deepEqual(h.seen[0].body, { pageNo: 1, pageSize: 20, searchFilter: { onlyRectification: false, skuId: SKU } });
    assert.deepEqual(h.seen[2].body, { skuIds: [SKU] });
    assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length], ['VERIFIED_SUCCESS', 0, 'VERIFIED', 1]);
    assert.deepEqual(it.readBack.matched, ['registered']);
    assert.deepEqual(it.state.state, { before: null, after: 1 });
    assert.deepEqual(it.readBack.info.registered, { state: 1, stateName: 'Pending', submitSource: 1, isAuditFree: false });
    assert.equal(it.undo.startsWith('xhs price-guarantee --action cancel'), true);
    assert.equal(h.notes.some((n) => /\[WRITE\]/.test(n)), true);
    // two SKUs of one item: two requests, the item's SKU list is read once
    const two = await run({ action: 'enroll', 'sku-id': [`${SKU},${SKU2}`], 'item-id': ITEM, execute: true }, { pre: { [ITEM]: { 1: [eligible[ITEM][1][0], { skuId: SKU2, qualificationState: 1, qualificationDesc: null }], 2: [] } } });
    assert.equal(two.h.seen.filter((s) => s.pathname.endsWith('search_mgbp_pre_activity_skus')).length, 1);
    assert.deepEqual(two.r.items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(two.st.writes.length, 2);
});

test('enroll: nothing is sent for a SKU the page would not let be picked (another qualification, the other tab, nowhere) → STATE_CONFLICT; an already registered one → NO_CHANGE_NEEDED; the others of the run still go', async () => {
    const { r, st, out } = await run({ action: 'enroll', 'sku-id': [`${SKU},${SKU2},${SKU3},${'6cc000000000000000000a04'}`], 'item-id': ITEM, execute: true },
        { pre: eligible, registered: [{ itemId: ITEM, skus: [regSku('6cc000000000000000000a04', 2)] }] });
    assert.deepEqual(r.items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'STATE_CONFLICT', 'STATE_CONFLICT', 'NO_CHANGE_NEEDED']);
    assert.match(r.items[1].detail, /qualificationState 3 \(库存不足\)/);
    assert.match(r.items[2].detail, /不可报名商品: qualificationState 2 \(价格不满足\)/);
    assert.deepEqual([st.writes.length, out.exitCode, r.summary.overall], [1, 1, 'PARTIAL']);
});

test('enroll: a SKU-level qualification the platform cannot answer (the real one, 2026-10-13: HTTP 500 规格校验异常) stops THAT SKU — FAILED, not sent; the registered state is read first', async () => {
    const { r, st, h } = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { preFails: true });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /not sent: the current state could not be read \(.*规格校验异常/);
    assert.deepEqual(seq(h), ['mgbp/activity/sku/search', 'search_mgbp_pre_activity_skus']);
});

test('enroll --special-invitation: the invitation list decides (can_special_invitated, query_special_invitated_item_list); the request carries submitSource 2; a SKU not invited, or an invitation the platform does not give → STATE_CONFLICT', async () => {
    const { r, h, it } = await run({ action: 'enroll', 'sku-id': [SKU], 'special-invitation': true, execute: true }, { can: true, invited: [SKU] });
    assert.deepEqual(seq(h), ['mgbp/activity/sku/search', 'mgbp/can_special_invitated', 'mgbp/query_special_invitated_item_list', 'batch_submit_sku_activity', 'mgbp/activity/sku/search']);
    assert.deepEqual(h.seen[3].body, { skuIds: [SKU], submitSource: 2 });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(it.readBack.info.registered, { state: 2, stateName: 'Approved', submitSource: 2, isAuditFree: true });
    const notInvited = await run({ action: 'enroll', 'sku-id': [SKU2], 'special-invitation': true, execute: true }, { can: true, invited: [SKU] });
    assert.match(notInvited.r.items[0].detail, /not in the platform's special-invitation list/);
    const cannot = await run({ action: 'enroll', 'sku-id': [SKU], 'special-invitation': true, execute: true }, { can: false });
    assert.match(cannot.r.items[0].detail, /can_special_invitated says result false/);
    assert.equal(cannot.st.writes.length + notInvited.st.writes.length, 0);
    assert.equal(r.items.length, 1);
});

test('enroll: the answer\'s failSkuIds names the SKU → read back all the same (not registered → FAILED, with the platform\'s own count); an ok answer that did nothing → ACCEPTED_UNVERIFIED', async () => {
    const failed = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { pre: eligible, enroll: 'fail' });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: submitResult.failSkuIds names this SKU/);
    assert.equal(failed.st.writes.length, 1);
    assert.equal(failed.it.readBack.reads, 4, 'read back (and the read repeated) although the answer named a failure');
    const none = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { pre: eligible, enroll: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.h.sleeps, none.it.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000], 4]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'registered', requested: true, observed: false }]);
    assert.match(none.it.recheck, /^xhs price-guarantee --action status --sku-id 6cc000000000000000000a01 /);
    const lag = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { pre: eligible, lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.it.readBack.reads], ['VERIFIED_SUCCESS', 3]);
    const no = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { pre: eligible, answer: { code: -1, success: false, msg: '请先签署协议' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.it.detail, /the platform said no: 请先签署协议/);
    const inner = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { pre: eligible, answer: { code: 200, success: true, msg: 'success', data: { response: { success: false, code: 6000001, msg: '商家未签署协议' } } } });
    assert.equal(inner.it.outcome, 'FAILED', 'the inner verdict is read too');
    assert.match(inner.it.detail, /商家未签署协议/);
});

// ════════ the command: cancel, auto, change-price ════════

test('cancel: the registered state is read, ONE {skuIds: [id]} per SKU, the state read again → Exited (4) is VERIFIED_SUCCESS; not registered → STATE_CONFLICT; already exited → NO_CHANGE_NEEDED; rejected → STATE_CONFLICT', async () => {
    const reg = [{ itemId: ITEM, skus: [regSku(SKU, 2), regSku(SKU2, 4), regSku(SKU3, 3)] }];
    const { r, h, st, out } = await run({ action: 'cancel', 'sku-id': [`${SKU},${SKU2},${SKU3},6cc000000000000000000a09`], execute: true }, { registered: reg });
    assert.deepEqual(r.items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED', 'STATE_CONFLICT', 'STATE_CONFLICT']);
    assert.deepEqual(st.writes.map((w) => w.body), [{ skuIds: [SKU] }]);
    assert.equal(st.writes.length, 1);
    assert.match(r.items[2].detail, /this SKU is 3 Rejected/);
    assert.match(r.items[3].detail, /not in the 买贵必赔 registered list/);
    assert.deepEqual([out.exitCode, r.summary.overall], [1, 'PARTIAL']);
    assert.deepEqual(r.items[0].state.state, { before: 2, after: 4 });
    assert.match(r.items[0].undo, /xhs price-guarantee --action enroll --item-id 6cc000000000000000000b01 --sku-id 6cc000000000000000000a01 --execute/);
    assert.equal(h.seen.filter((s) => s.pathname.endsWith('/cancel')).length, 1);
    // the page has no confirm: the request is sent the moment the state allows it, ONE per SKU
    const none = await run({ action: 'cancel', 'sku-id': [SKU], execute: true }, { registered: reg, cancel: 'none' });
    assert.deepEqual([none.it.outcome, none.it.readBack.mismatched], ['ACCEPTED_UNVERIFIED', [{ field: 'exited', requested: true, observed: false }]]);
});

test('auto-on / auto-off: the switch is read, ONE {changeType: 1 | 2}, the switch read again; already so → NO_CHANGE_NEEDED; off does not exit what was registered (the hint says so)', async () => {
    const on = await run({ action: 'auto-on', execute: true });
    assert.deepEqual(seq(on.h), ['mgbp/query_auto_submit_status', 'mgbp/change_auto_submit_status', 'mgbp/query_auto_submit_status']);
    assert.deepEqual(on.h.seen[1].body, { changeType: 1 });
    assert.deepEqual([on.it.outcome, on.it.state.hasAutoSubmitted, on.r.write.id], ['VERIFIED_SUCCESS', { before: false, after: true }, 'hubble.auto_submit.set']);
    assert.match(on.it.undo, /--action auto-off --execute.*SKUs already registered stay registered/);
    const off = await run({ action: 'auto-off', execute: true }, { auto: true });
    assert.deepEqual([off.h.seen[1].body, off.it.outcome, off.it.state.hasAutoSubmitted], [{ changeType: 2 }, 'VERIFIED_SUCCESS', { before: true, after: false }]);
    assert.equal(off.it.undo, 'xhs price-guarantee --action auto-on --execute');
    const same = await run({ action: 'auto-on', execute: true }, { auto: true });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const none = await run({ action: 'auto-on', execute: true }, { autoSet: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    const pre = await run({ action: 'auto-on' });
    assert.deepEqual([pre.h.seen.length, pre.it.request.body, pre.r.note.includes('STANDING')], [0, { changeType: 1 }, true]);
});

test('change-price: the price lists are read, the row\'s four *Cent values are sent unchanged, the lists read again → the SKU gone from them is VERIFIED_SUCCESS; --price must be the 价优达标价', async () => {
    const cfg = { poor: [priceRow()] };
    const pre = await run({ action: 'change-price', 'sku-id': [SKU], price: '79' });
    assert.deepEqual([pre.h.seen.length, pre.it.request.body.changePriceSkus[0].finalTargetDiscountPriceCent, pre.it.request.body.changePriceSkus[0].currentPriceCent], [0, 7900, null]);
    assert.match(pre.r.note, /shows them as null/);
    const { it, h, st, out } = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, cfg);
    assert.deepEqual(seq(h), ['search_price_compete_sku', 'price_compete/batch_change_price', 'search_price_compete_sku', 'search_price_compete_sku']);
    assert.deepEqual(h.seen[0].body, { scenarioType: 1, pageNo: 1, pageSize: 20, priceCompetitiveType: 3, keyword: SKU });
    assert.deepEqual(h.seen[1].body, { changePriceSkus: [{ skuId: SKU, currentPriceCent: 8800, currentDiscountPriceCent: 8800, baseTargetDiscountPriceCent: 7900, finalTargetDiscountPriceCent: 7900 }] });
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['listed']);
    assert.deepEqual(it.state.price, { listed: { before: true, after: false }, currentDiscountPriceCent: { before: 8800, after: null } });
    assert.equal('undo' in it, false, 'the 满减 is ended in 营销工具, outside this tool');
    // a SKU in the medium list is found after the poor list does not have it
    const medium = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, { medium: [priceRow()] });
    assert.equal(medium.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(medium.h.seen[1].body.priceCompetitiveType, 2);
});

test('change-price: nothing is sent when --price is not the platform\'s 价优达标价, the row is not offered, the SKU is in neither list, or the target is not below the current price → STATE_CONFLICT', async () => {
    const cases = [
        [{ price: '78.99' }, { poor: [priceRow()] }, /is not the platform's 价优达标价 for this SKU now \(79.00 元\)/],
        [{ price: '79' }, { poor: [priceRow(SKU, { displayChangePrice: false })] }, /displayChangePrice false/],
        [{ price: '79' }, {}, /neither of the page's price lists/],
        [{ price: '88' }, { poor: [priceRow(SKU, { finalTargetDiscountPriceCent: 8800 })] }, /not below the current 券后价/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { it, st, out } = await run({ action: 'change-price', 'sku-id': [SKU], execute: true, ...opts }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1]);
        assert.match(it.detail, /^nothing was sent: /);
        assert.match(it.detail, re);
    }
    // a row the platform describes in a shape the page does not (no displayChangePrice) is not guessed: FAILED, not sent
    const odd = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, { poor: [priceRow(SKU, { displayChangePrice: undefined })] });
    assert.deepEqual([odd.it.outcome, odd.it.notSent, odd.st.writes.length], ['FAILED', true, 0]);
    assert.match(odd.it.detail, /no boolean displayChangePrice/);
});

test('change-price: a failure row (failedSkus) is the platform\'s refusal — read back all the same; the SKU still listed is ACCEPTED_UNVERIFIED with what the list shows; a lagging list is read again', async () => {
    const failed = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, { poor: [priceRow()], change: 'fail' });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 价格低于成本线/);
    assert.equal(JSON.stringify(failed.r).includes('ITEM-NAME-SECRET'), false, 'the failure row\'s item name is not carried');
    const none = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, { poor: [priceRow()], change: 'none' });
    assert.deepEqual([none.it.outcome, none.it.readBack.mismatched, none.it.readBack.info], ['ACCEPTED_UNVERIFIED', [{ field: 'listed', requested: false, observed: true }], { listed: true, currentDiscountPriceCent: 8800, finalTargetDiscountPriceCent: 7900 }]);
    const lag = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, { poor: [priceRow()], lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length], ['VERIFIED_SUCCESS', 1]);
});

// ════════ status, read-current, usage ════════

test('status: the switch, the registered SKUs (by state), the price lists (rows without names), the invitation — read only, no write; over HTTP too', async () => {
    const cfg = { auto: true, registered: [{ itemId: ITEM, skus: [regSku(SKU, 2), regSku(SKU2, 6)] }, { itemId: ITEM2, skus: [regSku(SKU3, 1)] }], poor: [priceRow()], can: true, invited: [SKU2] };
    const { r, h, st, out } = await run({ action: 'status' }, cfg);
    assert.equal(out.exitCode ?? 0, 0);
    assert.equal(st.writes.length, 0);
    assert.deepEqual(seq(h), ['mgbp/query_auto_submit_status', 'mgbp/activity/sku/search', 'search_price_compete_sku', 'search_price_compete_sku', 'mgbp/can_special_invitated', 'mgbp/query_special_invitated_item_list']);
    assert.deepEqual(r.auto, { hasAutoSubmitted: true });
    assert.deepEqual([r.registered.totalItems, r.registered.skuCount, r.registered.byState, r.registered.complete], [2, 3, { '2 Approved': 1, '6 Rectification': 1, '1 Pending': 1 }, true]);
    assert.deepEqual(r.priceLists.poor.rows, [{ skuId: SKU, itemId: ITEM, currentPriceCent: 8800, currentDiscountPriceCent: 8800, finalTargetDiscountPriceCent: 7900, targetYuan: '79.00', displayChangePrice: true }]);
    assert.deepEqual([r.priceLists.medium.total, r.priceLists.medium.rows], [null, []]);
    assert.deepEqual(r.invited, { canSpecialInvitated: true, totalItems: 1, totalSkus: 1, skuIds: [SKU2] });
    assert.match(r.units.priceCent, /分/);
    for (const v of SECRETS) assert.equal(JSON.stringify(r).includes(v), false, v);
    // a view, a SKU filter, over HTTP
    const view = await run({ action: 'status', view: 'auto', transport: 'http' }, cfg);
    assert.deepEqual([seq(view.h), view.r.auto, 'registered' in view.r], [['mgbp/query_auto_submit_status'], { hasAutoSubmitted: true }, false]);
    const one = await run({ action: 'status', view: 'price', 'sku-id': [SKU] }, cfg);
    assert.equal(one.h.seen[0].body.keyword, SKU);
    assert.deepEqual(one.r.priceLists.poor.rows.map((x) => x.skuId), [SKU]);
    for (const bad of [{ view: 'x' }, { 'max-pages': '0' }, { price: '1' }, { execute: true }, { 'item-id': ITEM }]) {
        const hh = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ action: 'status', ...bad }, hh.ctx), usage, JSON.stringify(bad));
        assert.equal(hh.seen.length, 0);
    }
});

test('--read-current: what --execute reads is read (read only) and what it would do is shown, per SKU; an unreadable read is shown, not thrown; not with --execute; not over HTTP', async () => {
    const { r, h, st } = await run({ action: 'cancel', 'sku-id': [`${SKU},${SKU2}`], 'read-current': true }, { registered: [{ itemId: ITEM, skus: [regSku(SKU, 2), regSku(SKU2, 4)] }] });
    assert.equal(st.writes.length, 0);
    assert.deepEqual(r.current.map((c) => [c.id, c.executeWould.outcome, c.registered.state]), [[SKU, 'SEND', 2], [SKU2, 'NO_CHANGE_NEEDED', 4]]);
    assert.equal(r.executed, false);
    assert.equal(h.seen.every((s) => !s.pathname.endsWith('/cancel')), true);
    const price = await run({ action: 'change-price', 'sku-id': [SKU], price: '79', 'read-current': true }, { poor: [priceRow()] });
    assert.deepEqual(price.r.current, [{ id: SKU, executeWould: { outcome: 'SEND', priceList: 'poor' } }]);
    assert.equal(price.r.items[0].request.body.changePriceSkus[0].currentPriceCent, 8800, 'the preview shows the row\'s values');
    const broken = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, 'read-current': true }, { preFails: true });
    assert.equal(broken.r.current[0].executeWould.outcome, 'FAILED');
    assert.match(broken.r.current[0].executeWould.why, /规格校验异常/);
    const hh = harness(() => { throw new Error('nothing should be read'); });
    await assert.rejects(() => cmd.run({ action: 'cancel', 'sku-id': [SKU], 'read-current': true, execute: true }, hh.ctx), usage);
    await assert.rejects(() => cmd.run({ action: 'cancel', 'sku-id': [SKU], 'read-current': true, transport: 'http' }, hh.ctx), usage);
    assert.equal(hh.seen.length, 0);
});

test('usage is checked before anything is read or sent: the options of each action, and a write never goes over direct HTTP (the read action may)', async () => {
    const bad = [
        {}, { action: 'nope' }, { action: 'enroll', 'sku-id': [SKU] }, { action: 'enroll', 'item-id': ITEM }, { action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, 'special-invitation': true },
        { action: 'enroll', 'sku-id': [SKU], 'item-id': 'x' }, { action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, price: '1' }, { action: 'cancel', 'sku-id': [SKU], 'item-id': ITEM }, { action: 'cancel' },
        { action: 'cancel', 'sku-id': [SKU], 'special-invitation': true }, { action: 'auto-on', 'sku-id': [SKU] }, { action: 'auto-off', price: '1' }, { action: 'auto-on', view: 'auto' },
        { action: 'change-price', 'sku-id': [SKU] }, { action: 'change-price', price: '79' }, { action: 'change-price', 'sku-id': [`${SKU},${SKU2}`], price: '79' }, { action: 'change-price', 'sku-id': [SKU], price: '3.599' },
        { action: 'change-price', 'sku-id': [SKU], price: '79', 'item-id': ITEM }, { action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, 'max-pages': '2' },
    ];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const o of [{ action: 'auto-on' }, { action: 'cancel', 'sku-id': [SKU] }, { action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM }, { action: 'change-price', 'sku-id': [SKU], price: '79' }]) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ ...o, execute: true, ...via.opts }, h.ctx), usage, JSON.stringify(o));
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('no name of the account is in a result — status, previews, conflicts, after a send; every request is made as activityark', async () => {
    const cfg = { poor: [priceRow()], pre: eligible, registered: [{ itemId: ITEM, skus: [regSku(SKU2, 2)] }] };
    const runs = [
        await run({ action: 'status' }, cfg), await run({ action: 'change-price', 'sku-id': [SKU], price: '79' }, cfg), await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, cfg),
        await run({ action: 'change-price', 'sku-id': [SKU], price: '1', execute: true }, cfg), await run({ action: 'enroll', 'sku-id': [`${SKU},${SKU2}`], 'item-id': ITEM, execute: true }, cfg),
        await run({ action: 'cancel', 'sku-id': [SKU2], execute: true }, cfg), await run({ action: 'change-price', 'sku-id': [SKU], price: '79', execute: true }, { ...cfg, change: 'fail' }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of SECRETS) assert.equal(text.includes(v), false, v);
    }
    const p = platform({ pre: eligible });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
        return t;
    };
    await cmd.run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, h.ctx);
    assert.deepEqual([apps.length, [...new Set(apps)]], [4, ['activityark']]);
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['price-guarantee'], ['price-guarantee', '--action', 'enroll'], ['price-guarantee', '--action', 'enroll', '--sku-id', SKU], ['price-guarantee', '--action', 'nope'],
            ['price-guarantee', '--action', 'auto-on', '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['price-guarantee', '--action', 'cancel', '--sku-id', SKU], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { skuIds: [SKU] });
        assert.equal(chrome.count(), 0);
        const http = await cli(['price-guarantee', '--action', 'auto-on', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  price-guarantee /);
        assert.match((await cli(['price-guarantee', '--help'], {})).stdout, /standing authorisation/);
    } finally { await chrome.close(); }
});

test('a platform answer that asks to continue (a confirm / dialog code) is the platform\'s "no": FAILED with its words and code, ONE request per SKU, never re-sent with a flag', async () => {
    const cases = [
        [{ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM }, { pre: eligible }],
        [{ action: 'cancel', 'sku-id': [SKU] }, { registered: [{ itemId: ITEM, skus: [regSku(SKU, 2)] }] }],
        [{ action: 'auto-on' }, {}],
        [{ action: 'change-price', 'sku-id': [SKU], price: '79' }, { poor: [priceRow()] }],
    ];
    for (const [opts, cfg] of cases) {
        for (const [code, msg] of [[402, '确认继续？'], [403, '无权限'], [-22, 'reject_dialog']]) {
            const { it, st, out } = await run({ ...opts, execute: true }, { ...cfg, answer: { code, success: false, msg } });
            assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', code, 1, 1], `${opts.action} ${code}`);
            assert.match(it.detail, /the platform said no: /);
        }
    }
});

// ════════ edges (what the mutation checks asked for) ════════

test('the page\'s enumerations are pinned: seller state, qualification, submit source, price level', () => {
    assert.deepEqual({ ...STATE }, { PENDING: 1, APPROVED: 2, REJECTED: 3, EXITED: 4, DISQUALIFIED: 5, RECTIFICATION: 6 });
    assert.deepEqual({ ...STATE_NAMES }, { 1: 'Pending', 2: 'Approved', 3: 'Rejected', 4: 'Exited', 5: 'Disqualified', 6: 'Rectification' });
    assert.deepEqual({ ...QUALIFICATION }, { ALLOW: 1, NOT_ALLOW: 2, NO_STOCK: 3, NOT_ON_SHELF: 4 });
    assert.deepEqual({ ...SUBMIT_SOURCE }, { SELLER_APPLY: 1, SPECIAL_INVITATION: 2, AUTO_SUBMIT: 3 });
    assert.deepEqual({ ...PRICE_LEVEL }, { GOOD: 1, MEDIUM: 2, POOR: 3 });
});

test('the parsers\' edges: words are texts or nothing, a price of 0 分 and a total of 0 are numbers, a row that is not an object is a changed answer (not a crash), the state ranges, the answer\'s zeros stay zeros', () => {
    // words
    const reg = (skuOver) => parseRegistered({ data: [{ itemId: ITEM, skus: [{ skuId: SKU, state: 2, ...skuOver }] }], total: 1 }).skus[0];
    assert.equal(reg({ stateName: 'Live' }).stateName, 'Live');
    assert.equal(reg({ stateName: '' }).stateName, null);
    assert.equal(reg({ stateName: 5 }).stateName, null);
    assert.deepEqual([reg({ submitSource: 2 }).submitSource, reg({ submitSource: 'x' }).submitSource, reg({ isAuditFree: true }).isAuditFree, reg({ isAuditFree: 1 }).isAuditFree], [2, null, true, null]);
    // a data object is asked for by name
    for (const parse of [parseAutoStatus, parseRegistered, parsePriceCompete, parsePreSkus, parseCanInvited, parseInvitedList]) {
        assert.throws(() => parse(null), (e) => mismatch(e) && /answered without a data object/.test(e.message), parse.name);
        assert.throws(() => parse([]), (e) => mismatch(e) && /answered without a data object/.test(e.message), parse.name);
    }
    // cents: zero is a price, a fraction is not; the price list's rows must be objects
    assert.equal(parsePriceCompete({ data: [priceRow(SKU, { baseTargetDiscountPriceCent: 0 })], pageInfo: { total: 1 } }).rows[0].baseTargetDiscountPriceCent, 0);
    for (const bad of [null, 'x', 5, []]) assert.throws(() => parsePriceCompete({ data: [bad], pageInfo: { total: 1 } }), mismatch, JSON.stringify(bad));
    assert.deepEqual(parsePriceCompete({ data: [], pageInfo: { total: 0 } }), { total: 0, rows: [] });
    // qualification 1..4
    for (const qualificationState of [1, 4]) assert.equal(parsePreSkus({ data: [{ skuId: SKU, qualificationState }] })[0].qualificationState, qualificationState);
    for (const qualificationState of [0, 5]) assert.throws(() => parsePreSkus({ data: [{ skuId: SKU, qualificationState }] }), mismatch);
    // the answer's own zeros
    assert.deepEqual(parseSubmitResult({ submitResult: { total: 0, sucNums: 0, failNums: 0, failSkuIds: [] } }), { total: 0, sucNums: 0, failNums: 0, failSkuIds: [] });
    assert.deepEqual(parseSubmitResult({ submitResult: {} }), { total: null, sucNums: null, failNums: null, failSkuIds: [] });
    assert.throws(() => parseSubmitResult({ submitResult: { sucNums: '1' } }), mismatch);
    assert.throws(() => parseSubmitResult({ submitResult: { failNums: 1.5 } }), mismatch);
    // failure rows: nothing for a non-object; an empty reason is no reason; a long reason is cut at 120
    assert.deepEqual(parseChangeFailures(null), []);
    assert.deepEqual(parseChangeFailures(undefined), []);
    assert.deepEqual(parseChangeFailures({ failedSkus: null }), []);
    assert.deepEqual(parseChangeFailures({ failedSkus: [null, 'x', {}, { skuId: SKU, errorDesc: '' }, { skuId: 5, errorDesc: 5 }] }),
        [{ skuId: null, errorDesc: null }, { skuId: null, errorDesc: null }, { skuId: null, errorDesc: null }, { skuId: SKU, errorDesc: null }, { skuId: null, errorDesc: null }]);
    assert.equal(parseChangeFailures({ failedSkus: [{ errorDesc: 'x'.repeat(120) }] })[0].errorDesc, 'x'.repeat(120));
    assert.equal(parseChangeFailures({ failedSkus: [{ errorDesc: 'x'.repeat(121) }] })[0].errorDesc, `${'x'.repeat(120)}…`);
});

test('the answers\' own "no": enrol names the SKU in failSkuIds or says nothing; a change names its own SKU\'s failure first, else the first one, and an empty reason is still a refusal', () => {
    assert.equal(enrollRefusal({}, SKU), null);
    assert.equal(enrollRefusal(null, SKU), null);
    assert.equal(enrollRefusal({ submitResult: { failSkuIds: [SKU2] } }, SKU), null);
    assert.match(enrollRefusal({ submitResult: { failSkuIds: [SKU2, SKU] } }, SKU), /failSkuIds names this SKU/);
    const f = (...rows) => ({ failedSkus: rows });
    assert.equal(changePriceRefusal({}, SKU), null);
    assert.equal(changePriceRefusal(null, SKU), null);
    assert.equal(changePriceRefusal(f({ skuId: SKU2, errorDesc: '别人的' }, { skuId: SKU, errorDesc: '自己的' }), SKU), '自己的');
    assert.equal(changePriceRefusal(f({ skuId: SKU2, errorDesc: '第一条' }, { skuId: SKU3, errorDesc: '第二条' }), SKU), '第一条');
    assert.equal(changePriceRefusal(f({ skuId: SKU, errorDesc: '' }), SKU), '(no reason given)');
    assert.equal(changePriceRefusal(f({ skuId: SKU }), SKU), '(no reason given)');
});

test('the registered list is read by the items read so far: a page that is full and reaches the total is the end (ONE read), a capped platform is paged, duplicates and a list longer than the cap are refused (FAILED, not sent)', async () => {
    const items = (n, prefix, state = 2) => Array.from({ length: n }, (_, i) => ({ itemId: `${prefix}i${String(i).padStart(4, '0')}`, skus: [regSku(`${prefix}s${String(i).padStart(4, '0')}`, state)] }));
    const reads = (h) => h.seen.filter((s) => s.pathname.endsWith('mgbp/activity/sku/search')).length;
    // 20 of 20: one full page without the SKU → not registered, ONE read
    const full = await run({ action: 'cancel', 'sku-id': [SKU], execute: true }, { registered: items(20, '6dd10000000000'), keywordApplied: false });
    assert.deepEqual([full.it.outcome, reads(full.h)], ['STATE_CONFLICT', 1]);
    assert.match(full.it.detail, /not in the 买贵必赔 registered list/);
    // a platform that returns 2 items a page whatever pageSize says: the SKU on the 3rd page is found
    const capped = await run({ action: 'cancel', 'sku-id': [SKU], execute: true }, { registered: [...items(4, '6dd20000000000'), { itemId: ITEM, skus: [regSku(SKU, 2)] }], keywordApplied: false, pageCap: 2 });
    assert.deepEqual([capped.it.outcome, reads(capped.h)], ['VERIFIED_SUCCESS', 6]);
    // 130 items, the SKU nowhere: five pages, then the refusal that says why "not registered" cannot be said
    const long = await run({ action: 'cancel', 'sku-id': [SKU], execute: true }, { registered: items(130, '6dd30000000000'), keywordApplied: false });
    assert.deepEqual([long.it.outcome, long.it.notSent, long.st.writes.length, reads(long.h)], ['FAILED', true, 0, 5]);
    assert.match(long.it.detail, /was not found in the first 100 items of 130/);
    // a SKU named twice
    const twice = await run({ action: 'cancel', 'sku-id': [SKU], execute: true }, { registered: [{ itemId: ITEM, skus: [regSku(SKU, 2)] }, { itemId: ITEM2, skus: [regSku(SKU, 2)] }], keywordApplied: false });
    assert.deepEqual([twice.it.outcome, twice.it.notSent], ['FAILED', true]);
    assert.match(twice.it.detail, /names SKU .* 2 times/);
});

test('status pages the registered list by --max-pages (3 by default), filters by --sku-id (the filter is sent for one SKU, applied here for the rest), and refuses an empty --view', async () => {
    const items = Array.from({ length: 65 }, (_, i) => ({ itemId: `6dd4i${String(i).padStart(5, '0')}`, skus: [regSku(`6dd4s${String(i).padStart(5, '0')}`, 2)] }));
    const dflt = await run({ action: 'status', view: 'registered' }, { registered: items });
    assert.deepEqual([dflt.r.registered.itemsRead, dflt.r.registered.complete, dflt.r.registered.totalItems, dflt.r.registered.skuCount, dflt.h.seen.length], [60, false, 65, 60, 3]);
    const more = await run({ action: 'status', view: 'registered', 'max-pages': '4' }, { registered: items });
    assert.deepEqual([more.r.registered.itemsRead, more.r.registered.complete, more.h.seen.length], [65, true, 4]);
    const one = await run({ action: 'status', view: 'registered', 'sku-id': ['6dd4s00007'] }, { registered: items });
    assert.deepEqual(one.h.seen[0].body.searchFilter, { onlyRectification: false, skuId: '6dd4s00007' });
    assert.deepEqual(one.r.registered.skus.map((x) => x.skuId), ['6dd4s00007']);
    // the platform ignores the filter: the rows are held to the SKU here
    const ignored = await run({ action: 'status', view: 'registered', 'sku-id': ['6dd4s00007'] }, { registered: items, keywordApplied: false });
    assert.deepEqual(ignored.r.registered.skus.map((x) => x.skuId), ['6dd4s00007']);
    const two = await run({ action: 'status', view: 'registered', 'sku-id': [`6dd4s00007,6dd4s00009`] }, { registered: items });
    assert.deepEqual([two.h.seen[0].body.searchFilter, two.r.registered.skus.map((x) => x.skuId)], [{ onlyRectification: false }, ['6dd4s00007', '6dd4s00009']]);
    const hh = harness(() => { throw new Error('nothing should be sent'); });
    for (const o of [{ view: '' }, { site: '' }]) await assert.rejects(() => cmd.run({ action: 'status', ...o }, hh.ctx), usage, JSON.stringify(o));
    await assert.rejects(() => cmd.run({ action: 'cancel', 'sku-id': [SKU], site: '' }, hh.ctx), usage);
    assert.equal(hh.seen.length, 0);
});

test('enroll: an already registered SKU is settled before its qualification is asked (the platform may not answer that read); the result names what it is about; a login that ended during --read-current is a stop', async () => {
    const reg = [{ itemId: ITEM, skus: [regSku(SKU, 2)] }];
    const { it, h, st } = await run({ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM, execute: true }, { registered: reg, preFails: true });
    assert.deepEqual([it.outcome, st.writes.length, seq(h)], ['NO_CHANGE_NEEDED', 0, ['mgbp/activity/sku/search']]);
    assert.equal((await run({ action: 'auto-on' })).r.object, 'auto-submit');
    assert.equal((await run({ action: 'auto-off' })).r.object, 'auto-submit');
    for (const o of [{ action: 'enroll', 'sku-id': [SKU], 'item-id': ITEM }, { action: 'cancel', 'sku-id': [SKU] }, { action: 'change-price', 'sku-id': [SKU], price: '79' }]) {
        assert.equal((await run(o)).r.object, 'price-guarantee', o.action);
    }
    const h2 = harness(() => { throw new Error('unused'); });
    const ctx = { ...h2.ctx, transportFactory: () => ({ request: async () => ({ sent: true, status: 401, responseURL: `https://ark.xiaohongshu.com${H}/mgbp/activity/sku/search`, text: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }), contentType: 'application/json' }), close() {} }) };
    await assert.rejects(() => cmd.run({ action: 'cancel', 'sku-id': [SKU], 'read-current': true }, ctx), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
});

test('a platform that answers ONE item a page is paged to its total: the SKU on the 3rd page is found, and status counts the items it read', async () => {
    const items = [
        { itemId: '6dd5i00001', skus: [regSku('6dd5s00001', 2)] }, { itemId: '6dd5i00002', skus: [regSku('6dd5s00002', 2)] },
        { itemId: ITEM, skus: [regSku(SKU, 2)] },
    ];
    const cancel = await run({ action: 'cancel', 'sku-id': [SKU], execute: true }, { registered: items, keywordApplied: false, pageCap: 1 });
    assert.deepEqual([cancel.it.outcome, cancel.h.seen.filter((s) => s.pathname.endsWith('mgbp/activity/sku/search')).length], ['VERIFIED_SUCCESS', 6]);
    const status = await run({ action: 'status', view: 'registered' }, { registered: items, pageCap: 1 });
    assert.deepEqual([status.r.registered.itemsRead, status.r.registered.complete, status.r.registered.skus.length, status.r.registered.skuCount], [3, true, 3, 3]);
});

// `campaign-edit` (the 推广管理 page's edit modals: budget, ROI, delivery dates, name, 新客快投, 智能优惠券) against a simulated platform: the campaign list, r2/ad/detail, GET ad/detail, the
// feature flags, user/info and the six edit requests, which apply what they are given. Asserted: the page's bodies (keys, order, ×100 units), the page's own rules (bounds, gates, the plan kinds each
// edit exists for), what is read before and after, that nothing is sent when the page would not, and every outcome that is not clean. Every shape here is the page's own and the fixtures are
// fictitious; the one real campaign (2026-10-15, docs/VALIDATION.md F44) only confirmed the budget edit's answer and read-back.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BID_LIMITS, BUDGET_YUAN, ENUM, FLAGS, LONG_TERM_DATE, NAME_MAX, WRITE_IDS, WRITE_OF, bidBody, budgetBody, budgetBounds, checkCampaignId, checkKind, clampRatio, fenOf, formatFen,
    isOrderTarget, isRoiTarget, linkedNewCustomer, makePlan, minPercentFor, movedUnasked, nameDigest, newCustomerBody, newCustomerFromTarget, observedFrom, percentBounds, percentOfRatio, qcpxBody, qcpxRefusal,
    ratioOfPercent, readBudgetOption, readDetail, readEditOption, readFlags, readFriendly, readListRow, readNameOption, readQcpxOption, readRoiOption, renameBody, reportOf, roundTo,
    timeTypeBody, undoFor, z8,
} from '../src/ad/campaign-edit.mjs';
import { assertWriteRequest, listWrites, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/campaign-edit.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const ID = 4000000001;                       // a fictitious campaign id
const P = '/api/edith/ad/';
const LIST = `${P}campaign/list`;
const R2D = `${P}r2/ad/detail`;
const STD = `${P}ad/detail`;
const WL = `${P}common/whitelist/userid`;
const USER = `${P}user/info`;
const W = {
    budget: `${P}campaign/update/budget`, bid: `${P}update/bid_v2`, time: `${P}campaign/update/time-type`, name: `${P}campaign/name`,
    nc: `${P}campaign/update/new_customer`, qcpx: `${P}campaign/update/qcpx`,
};
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

// ── fixtures: the shapes the page reads (fictitious values) ──

const r2Detail = (o = {}) => ({
    marketingTarget: 3, optimizeTarget: 83, ecomBizSpuId: 'spu-001', limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350, startTime: '2026-10-01', expireTime: '2919-01-01',
    qcpxFlag: 2, newCustomerFlag: 2, enableManualSelectNote: 0, excludeNoteIds: [], photoFillInfo: [], aigcMaterialList: [], ...o,
});
const stdConfig = (o = {}) => ({
    campaignId: ID, campaignName: 'SECRET-PLAN-NAME', marketingTarget: 3, placement: 4, deliveryMode: 1, optimizeTarget: 17, biddingStrategy: 7, constraintType: 17, constraintValue: 350,
    limitDayBudget: 1, campaignDayBudget: 50000, startTime: '2026-10-01', expireTime: '2026-12-31', qcpxFlag: 2, newCustomerFlag: 2, fusionAdType: 0, ...o,
});
const listRow = (o = {}) => ({
    campaignId: ID, campaignName: 'SECRET-PLAN-NAME', campaignEnable: 1, campaignFilterState: 1, biddingConstraint: 7, limitDayBudget: 1, originCampaignDayBudget: 30000, fusionAdType: 0, ...o,
});
const FLAGS_ON = { [FLAGS.unlimitedBudget]: true, [FLAGS.r2NewCustomer]: true, [FLAGS.personalizedRatio]: false, [FLAGS.r2Qcpx]: true, [FLAGS.standardQcpx]: true };

/**
 * The simulated platform. `kind` decides which detail answers (the other answers 100163, as the platform does for an id that is not a plan of that kind); `write` decides what an edit does:
 * 'apply' (default), 'ignore' (ok, nothing changes) or a function (plan, body) → the answer's data; `lag` shows the old config for that many detail reads after a write.
 */
function platform({ kind = 'r2', plan, row = listRow(), flags = FLAGS_ON, friendly = true, write = 'apply', answer, listMissing = false, listOther = false, lag = 0, flagsMissing = [], detailBroken = false } = {}) {
    const st = { plan: { ...(plan ?? (kind === 'r2' ? r2Detail() : stdConfig())) }, writes: [], reads: [], listBodies: [], stale: 0, old: null, flagAsks: [] };
    const applyWrite = (path, body) => {
        if (path === W.budget) {
            const e = body.budgetList[0];
            st.plan.limitDayBudget = e.limitDayBudget;
            if ('campaignDayBudget' in e) st.plan.campaignDayBudget = e.campaignDayBudget;
        } else if (path === W.bid) {
            const e = body.campaignList[0];
            st.plan.constraintValue = e.constraintValue;
            if ('newCustomerFlag' in e) Object.assign(st.plan, { newCustomerFlag: e.newCustomerFlag, newCustomerConstraintValue: e.newCustomerConstraintValue, newCustomerBidRatio: e.newCustomerBidRatio });
        } else if (path === W.time) {
            const e = body.campaignList[0];
            Object.assign(st.plan, { startTime: e.startTime, expireTime: e.expireTime });
        } else if (path === W.name) {
            st.plan.campaignName = body.campaignName;
        } else if (path === W.nc) {
            const e = body.campaignList[0];
            st.plan.newCustomerFlag = e.newCustomerFlag;
            if (e.newCustomerFlag === 1) Object.assign(st.plan, { newCustomerConstraintValue: e.newCustomerConstraintValue, newCustomerBidRatio: e.newCustomerBidRatio });
        } else if (path === W.qcpx) {
            st.plan.qcpxFlag = body.qcpxFlag;
        }
    };
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.listBodies.push(r.body);
            if (listOther) return ok({ dataList: [listRow({ campaignId: 4999999999 })], totalCount: 1 });
            const here = r.body.id === ID && (r.body.creationType === 3) === (kind === 'r2');       // the 简单投 list is creationType 3; the 标准投 list has none
            return ok({ dataList: listMissing || !here ? [] : [row], totalCount: listMissing || !here ? 0 : 1, totalPage: 1, pageNum: 1, pageSize: 20 });
        }
        if (r.pathname === R2D || r.pathname === STD) {
            st.reads.push(r.pathname);
            const mine = r.pathname === R2D ? kind === 'r2' : kind === 'standard';
            if (!mine) return { code: 100163, success: false, msg: '不支持该计划查询', data: null };
            if (detailBroken) return ok({});
            const shown = st.stale > 0 ? st.old : st.plan;
            if (st.stale > 0) st.stale -= 1;
            return ok(r.pathname === R2D ? { detailData: { ...shown } } : { baseConfig: { ...shown }, targetConfig: {}, creativityConfig: {} });
        }
        if (r.pathname === WL) {
            st.flagAsks.push(r.body);
            return ok(Object.fromEntries(r.body.checkNameList.filter((n) => !flagsMissing.includes(n)).map((n) => [n, flags[n] === true])));
        }
        if (r.pathname === USER) return ok({ isFriendlySeller: friendly, userId: 'SECRET-USER-ID', encryptionLoginAT: 'SECRET-TOKEN', phone: 'SECRET-PHONE' });
        if (Object.values(W).includes(r.pathname)) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, method: r.method, headers: r.headers });
            if (answer) return answer;
            let data = {};
            if (write === 'apply') {
                st.old = { ...st.plan };
                st.stale = lag;
                applyWrite(r.pathname, r.body);
                if (r.pathname === W.qcpx) data = { campaignIdList: [...r.body.campaignIdList] };
            } else if (typeof write === 'function') {
                data = write(st.plan, r.body) ?? {};
            } else if (r.pathname === W.qcpx) {
                data = { campaignIdList: [] };
            }
            return ok(data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'campaign-id': String(ID), ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items[0] };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(P, '')}`);
const SEEN_TEXT = (x) => JSON.stringify(x);

// ════════ the page's numbers ════════

test('roundTo is lodash\'s round (the page\'s T.round): the shift goes through exponent notation, so a binary 1.005 rounds the decimal way', () => {
    for (const [n, p, want] of [[1.005, 2, 1.01], [2.675, 2, 2.68], [0.285, 2, 0.29], [1.255, 2, 1.26], [8.345, 2, 8.35], [3.5 * 0.8, 2, 2.8], [0.1 + 0.2, 2, 0.3], [-1.005, 2, -1],
        [1234.5678, 2, 1234.57], [1e-7, 2, 0], [0.9, 0, 1], [2.5, 0, 3], [19.999999999999996, 0, 20], [0.4, 4, 0.4], [3.14159, 4, 3.1416]]) assert.equal(roundTo(n, p), want, `${n} ${p}`);
    assert.equal(roundTo(7), 7);
    assert.ok(Number.isNaN(roundTo(NaN, 2)));
    assert.equal(roundTo('2.675', 2), 2.68, 'a text number is read as the number');
    assert.equal(roundTo(Infinity, 2), Infinity);
    assert.equal(roundTo(-Infinity, 2), -Infinity);
});

test('z8 / fenOf / formatFen: 分 ↔ 元 as the page converts them; a third decimal is refused, never rounded', () => {
    for (const [fen, yuan] of [[30000, 300], [350, 3.5], [12345, 123.45], [1, 0.01], [0, 0], [99999900, 999999]]) assert.equal(z8(fen), yuan, String(fen));
    assert.equal(z8('x'), 0);
    assert.equal(z8(undefined), 0);
    for (const [yuan, fen] of [[3.5, 350], [300, 30000], [2.8, 280], [0.1, 10], [99.99, 9999], [0.29, 29], [1.15, 115]]) assert.equal(fenOf(yuan), fen, String(yuan));
    for (const bad of [1.234, 0.001, 2.675]) assert.throws(() => fenOf(bad), /at most two decimals/, String(bad));
    assert.throws(() => fenOf(3.5001), /at most two decimals/);
    assert.throws(() => fenOf(3.500000005), /at most two decimals/, 'a value is exactly two decimals or it is not');
    assert.throws(() => fenOf(Infinity), /at most two decimals/);
    assert.throws(() => fenOf(NaN), /at most two decimals/);
    for (const [fen, text] of [[30000, '300.00'], [350, '3.50'], [5, '0.05'], [0, '0.00'], [12345, '123.45'], [100, '1.00'], [-250, '-2.50']]) assert.equal(formatFen(fen), text);
});

test('the quick-bid ratio functions are the page\'s (mod 25748): percent ↔ ratio, the percent range per quick bid, and the clamp', () => {
    for (const [r, p] of [[0.8, 20], [0.9, 10], [0.01, 99], [1.5, 50], [1, 0], [0.995, 1]]) assert.equal(percentOfRatio(r), p, String(r));
    for (const bad of [null, undefined, 'x', NaN]) assert.equal(percentOfRatio(bad), undefined, String(bad));
    for (const [d, p, r] of [[2, 10, 0.9], [2, 99, 0.01], [2, 20, 0.8], [1, 10, 1.1], [1, 300, 4], [2, 5, 0.95], [1, 50, 1.5]]) assert.equal(ratioOfPercent(d, p), r, `${d} ${p}`);
    assert.equal(ratioOfPercent(2, 12.5), 0.88, 'two decimals: 0.875');
    assert.equal(ratioOfPercent(1, 12.5), 1.13, 'two decimals: 1.125');
    assert.equal(ratioOfPercent(3, 10), undefined);
    assert.equal(ratioOfPercent(2, null), undefined);
    assert.equal(ratioOfPercent(2, 'x'), undefined);
    assert.deepEqual(percentBounds(1, 1), { min: 0, max: 300 });
    assert.deepEqual(percentBounds(1, 2), { min: 0, max: 99 });
    assert.deepEqual(percentBounds(2, 2), { min: 0, max: 90 });
    assert.deepEqual(percentBounds(3, 2), { min: 10, max: 99 });
    assert.deepEqual(percentBounds(3, 2, { minPercent: 5 }), { min: 5, max: 99 });
    assert.deepEqual(percentBounds(3, 1, { isOrder: true }), { min: 10, max: 300 });
    assert.equal(minPercentFor(true), 5);
    assert.equal(minPercentFor(false), 10);
    // ROI 类 新客快投: a ratio is lowered into [0.01, 0.9]; above 1 it is a raise, kept in [1.1, 1.99]; exactly 1 is a reduction (reduce-only)
    for (const [ratio, want] of [[0.8, 0.8], [0.95, 0.9], [0.9, 0.9], [0.01, 0.01], [0.001, 0.01], [0, 0.01], [1, 0.9], [1.05, 1.1], [1.5, 1.5], [2.5, 1.99]]) {
        assert.equal(clampRatio(ratio, 3, { minPercent: 10 }), want, `ratio ${ratio}`);
    }
    assert.equal(clampRatio(0.855, 3, { minPercent: 10 }), 0.86, 'the clamp keeps two decimals (0.855 is 0.86)');
    assert.equal(clampRatio(0.93, 3, { minPercent: 5 }), 0.93, 'with the personalised flag 5% is allowed');
    assert.equal(clampRatio(0.93, 3, { minPercent: 10 }), 0.9);
    assert.equal(clampRatio(1, 1, {}), 1, 'a 直播快投 ratio of exactly 1 is the raise side (not reduce-only), whose lowest is 0%');
    assert.equal(clampRatio(5, 1, {}), 4, 'a 直播快投 raise is at most 300%');
    assert.equal(clampRatio(0.5, 1, {}), 0.5, 'a ratio below 1 is a lowering whatever the quick bid');
    assert.equal(clampRatio(1.2, 3, { isOrder: true, minPercent: 10 }), 1.2, 'an order target raises, up to 300%');
    assert.equal(clampRatio(1, 3, { isOrder: true, minPercent: 10 }), 1.1, 'an order target is not reduce-only: exactly 1 is a raise, at least 10%');
    assert.equal(clampRatio(1, 3, { isOrder: false, minPercent: 10 }), 0.9, 'an ROI target is reduce-only: exactly 1 is a reduction, at least 10%');
    assert.equal(clampRatio(0.5, 2), 0.5);
    assert.equal(clampRatio(0.05, 2), 0.1, 'a 搜索快投 ratio is at most 90% lower');
});

test('the target classes are the page\'s (m and p of mod 11648): ROI targets and order targets are disjoint, and 简单投 targets 83 / 84 / 96 are ROI', () => {
    for (const t of [86, 88, 25, 95, 17, 96, 83, 84]) assert.deepEqual([isRoiTarget(t), isOrderTarget(t)], [true, false], String(t));
    for (const t of [87, 89, 24, 94, 4, 42]) assert.deepEqual([isRoiTarget(t), isOrderTarget(t)], [false, true], String(t));
    for (const t of [0, 1, 11, 14, 46, 85, 97, undefined, null]) assert.deepEqual([isRoiTarget(t), isOrderTarget(t)], [false, false], String(t));
});

test('budgetBounds is d3 of the page: 300 – 999999, higher for a click-cost scene (出价 × 10) and while a 一键起量 waits or runs; none of it applies to a 简单投 plan', () => {
    const base = { optimizeTarget: 83, constraintYuan: 3.5 };
    assert.deepEqual(budgetBounds(base), { min: 300, max: 999999 });
    assert.deepEqual(budgetBounds({ ...base, constraintYuan: 100 }), { min: 300, max: 999999 }, 'a 简单投 ROI of 100 is below 300');
    assert.equal(budgetBounds({ optimizeTarget: 0, biddingStrategy: ENUM.biddingStrategy.manual, constraintYuan: 40 }).min, 400, 'a manual bid of 40 元 per click: 10 clicks');
    assert.equal(budgetBounds({ optimizeTarget: 0, constraintType: ENUM.constraintTypeClickCost, constraintYuan: 45 }).min, 450, 'a click-cost constraint type');
    assert.equal(budgetBounds({ optimizeTarget: 0, biddingStrategy: ENUM.biddingStrategy.clickCost, constraintYuan: 31 }).min, 310);
    assert.equal(budgetBounds({ optimizeTarget: 4, biddingStrategy: ENUM.biddingStrategy.cost, constraintYuan: 420 }).min, 420, 'a cost bid in 元: the budget must cover one');
    assert.equal(budgetBounds({ optimizeTarget: 17, biddingStrategy: ENUM.biddingStrategy.cost, constraintYuan: 800 }).min, 300, '商品7日总下单ROI: an ROI, not a cost');
    assert.equal(budgetBounds({ optimizeTarget: 25, constraintYuan: 800 }).min, 300);
    assert.equal(budgetBounds({ optimizeTarget: 95, constraintYuan: 800 }).min, 300);
    assert.equal(budgetBounds({ optimizeTarget: 0, biddingStrategy: ENUM.biddingStrategy.volume, constraintYuan: 800 }).min, 300, '放量投放 has no bid to cover');
    assert.equal(budgetBounds({ optimizeTarget: 0, biddingStrategy: ENUM.biddingStrategy.manual, placement: ENUM.placementSearch, constraintYuan: 40 }).min, 300, 'a 搜索 click-cost scene has no bid to cover (the page\'s c is false)');
    assert.equal(budgetBounds({ ...base, explore: { budgetYuan: 500, status: ENUM.explorePending } }).min, 500);
    assert.equal(budgetBounds({ ...base, explore: { budgetYuan: 700, status: ENUM.exploreRunning } }).min, 700);
    assert.equal(budgetBounds({ ...base, explore: { budgetYuan: 700, status: 4 } }).min, 300, 'an ended 一键起量 is not in the way');
    assert.equal(budgetBounds({ ...base, explore: { budgetYuan: 0, status: ENUM.exploreRunning } }).min, 300);
    assert.equal(budgetBounds({ ...base, explore: { budgetYuan: 200, status: ENUM.exploreRunning } }).min, 300, 'the explore budget raises the minimum, never lowers it');
    assert.deepEqual([BUDGET_YUAN.min, BUDGET_YUAN.max, BID_LIMITS.min, BID_LIMITS.roiMax, NAME_MAX], [300, 999999, 0.1, 100, 50]);
});

test('budgetBounds with the page\'s own numbers (DX 手动投放 2 / 点击成本约束 -7 / 放量投放 3, constraintType 点击成本 0, placement 搜索 2, 起量 状态 2 / 3): each one alone is what it is', () => {
    const b = (o) => budgetBounds({ optimizeTarget: 4, constraintYuan: 450, ...o }).min;
    assert.equal(b({ biddingStrategy: 7, constraintType: 1 }), 450, 'a cost bid in 元, not a click: the budget must cover one');
    assert.equal(b({ biddingStrategy: 7, constraintType: 0 }), 4500, 'constraintType 0 is 点击成本: ten clicks');
    assert.equal(b({ biddingStrategy: 2, constraintType: 1 }), 4500, 'DX 2 is 手动投放: ten clicks');
    assert.equal(b({ biddingStrategy: -7, constraintType: 1 }), 4500, 'DX -7 is 点击成本约束: ten clicks');
    assert.equal(b({ biddingStrategy: 3, constraintType: 1 }), 300, 'DX 3 is 放量投放: no bid to cover');
    assert.equal(b({ biddingStrategy: 2, placement: 2 }), 300, 'a 搜索 click scene is not bounded');
    assert.equal(b({ biddingStrategy: 2, placement: 4 }), 4500, 'a 通投 click scene is');
    assert.equal(b({ biddingStrategy: 7, constraintType: 1, placement: 2 }), 450, '搜索 without a click scene is bounded');
    assert.equal(b({ biddingStrategy: 7, constraintType: 1, optimizeTarget: 17 }), 300, 'an ROI target is not a cost');
    const ex = (status) => budgetBounds({ optimizeTarget: 83, constraintYuan: 3.5, explore: { budgetYuan: 900, status } }).min;
    assert.deepEqual([2, 3].map(ex), [900, 900]);
    assert.deepEqual([1, 4, 5, -1, 0].map(ex), [300, 300, 300, 300, 300], '暂不支持 / 已结束 / 已关闭 / 未开启 are not in the way');
});

// ════════ the linkage and the form's pair ════════

test('linkedNewCustomer: a plan with 新客快投 on has its new-customer bid recomputed from the new ROI as the V2 modal does (ratio of the plan, or bid / old ROI, clamped, ×100)', () => {
    const cur = (o = {}) => ({ flag: 1, fen: 280, ratio: 0.8, ...o });
    // the plan's own ratio 0.8: ROI 3.5 → 5 gives a new-customer bid of 4
    assert.deepEqual(linkedNewCustomer({ newRoi: 5, constraintFen: 350, current: cur() }), { flag: 1, bid: 4, fen: 400, ratio: 0.8, fromRatio: 0.8, ratioGiven: true, clampedRatio: 0.8, clamped: false });
    // no ratio on the plan: round(2.8 / 3.5, 4) = 0.8
    const derived = linkedNewCustomer({ newRoi: 5, constraintFen: 350, current: cur({ ratio: null }) });
    assert.deepEqual([derived.fromRatio, derived.ratioGiven, derived.ratio, derived.fen], [0.8, false, 0.8, 400]);
    // a ratio outside the page's range is clamped before it is used: 0.95 → 0.9
    const high = linkedNewCustomer({ newRoi: 4, constraintFen: 350, current: cur({ ratio: 0.95 }) });
    assert.deepEqual([high.clampedRatio, high.ratio, high.bid, high.fen], [0.9, 0.9, 3.6, 360]);
    // the personalised flag lets 5% through
    assert.equal(linkedNewCustomer({ newRoi: 4, constraintFen: 350, current: cur({ ratio: 0.95 }), minPercent: 5 }).ratio, 0.95);
    // the bid is clamped to 0.1 – 100 and says so
    const low = linkedNewCustomer({ newRoi: 0.1, constraintFen: 350, current: cur({ ratio: 0.5 }) });
    assert.deepEqual([low.bid, low.fen, low.clamped], [0.1, 10, true]);
    const big = linkedNewCustomer({ newRoi: 100, constraintFen: 350, current: cur({ ratio: 1.5 }) });
    assert.deepEqual([big.bid, big.fen, big.clamped, big.ratio], [100, 10000, true, 1.5]);
    // no ratio and an old ROI of 0: the ratio is 1, which the page reads as a reduction (0.9)
    assert.equal(linkedNewCustomer({ newRoi: 3, constraintFen: 0, current: cur({ ratio: null }) }).ratio, 0.9);
    // a bid of one 分 is above 0 (the page's test), and an old ROI under 1 still divides
    assert.notEqual(linkedNewCustomer({ newRoi: 5, constraintFen: 350, current: cur({ fen: 1 }) }), null);
    const small = linkedNewCustomer({ newRoi: 1, constraintFen: 50, current: cur({ ratio: null, fen: 40 }) });
    assert.deepEqual([small.fromRatio, small.ratio, small.fen], [0.8, 0.8, 80], 'ROI 0.5, bid 0.4: the ratio is 0.8');
    // the derived ratio keeps four decimals, then the clamp keeps two
    const fine = linkedNewCustomer({ newRoi: 5, constraintFen: 350, current: cur({ ratio: null, fen: 43 }) });
    assert.deepEqual([fine.fromRatio, fine.clampedRatio, fine.ratio], [0.1229, 0.12, 0.12]);
    // a product with three decimals is rounded to two before it is clamped: it is no clamp
    const three = linkedNewCustomer({ newRoi: 3.33, constraintFen: 400, current: cur({ ratio: 0.85 }) });
    assert.deepEqual([three.bid, three.fen, three.clamped], [2.83, 283, false]);
    // the page adds no row when the flag is not on, or the bid is not above 0 (then only constraintValue is sent)
    for (const c of [cur({ flag: 2 }), cur({ flag: 0 }), cur({ flag: null }), cur({ fen: 0 }), cur({ fen: null }), cur({ fen: -5 })]) assert.equal(linkedNewCustomer({ newRoi: 5, constraintFen: 350, current: c }), null, JSON.stringify(c));
});

test('newCustomerFromTarget: the form lowers the plan\'s ROI by a whole percent (10–99, 5 with the flag); a wanted ROI no whole percent gives is refused with the nearest', () => {
    const f = newCustomerFromTarget({ planRoi: 3.5, target: 2.8 });
    assert.deepEqual(f, { ok: true, percent: 20, ratio: 0.8, bid: 2.8, fen: 280 });
    assert.deepEqual(newCustomerFromTarget({ planRoi: 3.5, target: 2.77 }), { ok: true, percent: 21, ratio: 0.79, bid: 2.77, fen: 277 }, 'round(3.5 × 0.79, 2)');
    assert.deepEqual(newCustomerFromTarget({ planRoi: 10, target: 9 }), { ok: true, percent: 10, ratio: 0.9, bid: 9, fen: 900 }, 'the 10% edge');
    assert.deepEqual(newCustomerFromTarget({ planRoi: 10, target: 9.5, minPercent: 5 }), { ok: true, percent: 5, ratio: 0.95, bid: 9.5, fen: 950 }, 'the 5% edge of the personalised flag');
    assert.deepEqual(newCustomerFromTarget({ planRoi: 10, target: 0.1 }), { ok: true, percent: 99, ratio: 0.01, bid: 0.1, fen: 10 }, 'the 99% edge');
    const off = newCustomerFromTarget({ planRoi: 3.5, target: 2.78 });
    assert.equal(off.ok, false);
    assert.match(off.why, /no whole percent gives 2\.78 \(nearest: 2\.77, 2\.8\)/);
    const small = newCustomerFromTarget({ planRoi: 10, target: 9.5 });
    assert.equal(small.ok, false, '5% is below the page\'s 10% without the flag');
    assert.match(small.why, /出价系数应在10%～99%之间/);
    for (const [target, re] of [[3.5, /can only lower the plan's ROI/], [4, /can only lower/]]) {
        const r = newCustomerFromTarget({ planRoi: 3.5, target });
        assert.equal(r.ok, false);
        assert.match(r.why, re);
    }
    for (const planRoi of [0, NaN, -1]) {
        const r = newCustomerFromTarget({ planRoi, target: 1 });
        assert.equal(r.ok, false, String(planRoi));
        assert.match(r.why, /no ROI to take a percent of/);
    }
    // two whole percents can give the same bid (a small ROI): the one nearest the wanted ratio wins
    assert.deepEqual(newCustomerFromTarget({ planRoi: 0.5, target: 0.4 }), { ok: true, percent: 20, ratio: 0.8, bid: 0.4, fen: 40 });
});

// ════════ the options ════════

test('newCustomerFromTarget names the two nearest bids by distance to the wanted one, not in the order they are tried', () => {
    for (const [target, near] of [[2.76, '2.77, 2.73'], [2.78, '2.77, 2.8'], [2.81, '2.8, 2.84'], [2.74, '2.73, 2.77'], [2.72, '2.73, 2.7'], [2.79, '2.8, 2.77'], [1.76, '1.75, 1.79']]) {
        const r = newCustomerFromTarget({ planRoi: 3.5, target });
        assert.equal(r.ok, false, String(target));
        assert.ok(r.why.endsWith(`(nearest: ${near})`), `${target}: ${r.why}`);
    }
    // below the page's lowest percent there is no bid to name: the reason is the percent
    assert.match(newCustomerFromTarget({ planRoi: 3.5, target: 3.3 }).why, /出价系数应在10%～99%之间: 3\.3 against the plan's ROI 3\.5 is a 6% reduction/);
    assert.match(newCustomerFromTarget({ planRoi: 3.5, target: 3.41 }).why, /is a 3% reduction/);
    assert.match(newCustomerFromTarget({ planRoi: 3.5, target: 3.3, minPercent: 5 }).why, /no whole percent gives 3\.3 \(nearest: 3\.29, 3\.32\)/);
});

test('the option readers: ids, kinds, amounts, the page\'s bounds; one field per run', () => {
    assert.equal(checkCampaignId(' 4000000001 '), 4000000001);
    assert.equal(checkCampaignId('1'), 1);
    assert.equal(checkCampaignId(7), 7);
    for (const bad of [undefined, '', 'abc', '12a', '-3', '1.5']) assert.throws(() => checkCampaignId(bad), (e) => usage(e) && /digits only/.test(e.message), String(bad));
    for (const bad of ['0', 0, '9'.repeat(20)]) assert.throws(() => checkCampaignId(bad), (e) => usage(e) && /positive whole number/.test(e.message), String(bad));
    assert.equal(checkKind(undefined), 'r2');
    assert.equal(checkKind('r2'), 'r2');
    assert.equal(checkKind('standard'), 'standard');
    for (const bad of ['store', '', 'R2']) assert.throws(() => checkKind(bad), usage, bad);
    assert.deepEqual(readBudgetOption('300'), { unlimited: false, fen: 30000 });
    assert.deepEqual(readBudgetOption('999999'), { unlimited: false, fen: 99999900 });
    assert.deepEqual(readBudgetOption('350.5'), { unlimited: false, fen: 35050 });
    assert.deepEqual(readBudgetOption(' Unlimited '), { unlimited: true, fen: null });
    for (const bad of ['299.99', '0', '1000000', '300.123', '-300', 'abc', '', '3e3']) assert.throws(() => readBudgetOption(bad), usage, bad);
    assert.deepEqual(readRoiOption('3.5'), { fen: 350, roi: 3.5 });
    assert.deepEqual(readRoiOption('0.1'), { fen: 10, roi: 0.1 });
    assert.deepEqual(readRoiOption('100'), { fen: 10000, roi: 100 });
    for (const bad of ['0.09', '100.01', '0', '1.234', 'x', '-1']) assert.throws(() => readRoiOption(bad), usage, bad);
    assert.equal(readNameOption('x'.repeat(50)).length, 50);
    assert.equal(readNameOption(' 名 '), ' 名 ', 'the text is kept as typed');
    for (const bad of ['', '   ', 'x'.repeat(51), 5, undefined]) assert.throws(() => readNameOption(bad), usage, String(bad));
    assert.equal(readNameOption('😀'.repeat(25)).length, 50, '25 emoji are 50 UTF-16 units: the page counts .length');
    assert.throws(() => readNameOption('😀'.repeat(26)), usage);
    assert.equal(readQcpxOption('on'), true);
    assert.equal(readQcpxOption(' OFF '), false);
    for (const bad of ['yes', '', '1', 'true']) assert.throws(() => readQcpxOption(bad), usage, bad);
});

test('readEditOption: exactly one of the six fields; --end / --long-term and --new-customer-roi / --new-customer off exclude each other; --end is a real day not before today', () => {
    const today = '2026-10-08';
    assert.deepEqual(readEditOption({ budget: '350' }, { today }), { field: 'budget', want: { unlimited: false, fen: 35000 } });
    assert.deepEqual(readEditOption({ roi: '3.5' }, { today }), { field: 'roi', want: { fen: 350, roi: 3.5 } });
    assert.deepEqual(readEditOption({ end: '2026-12-31' }, { today }), { field: 'time-type', want: { longTerm: false, end: '2026-12-31' } });
    assert.deepEqual(readEditOption({ end: '2026-10-08' }, { today }).want, { longTerm: false, end: '2026-10-08' }, 'today itself is allowed');
    assert.deepEqual(readEditOption({ 'long-term': true }, { today }), { field: 'time-type', want: { longTerm: true, end: null } });
    assert.deepEqual(readEditOption({ name: 'x' }, { today }), { field: 'name', want: { name: 'x' } });
    assert.deepEqual(readEditOption({ 'new-customer-roi': '2.8' }, { today }), { field: 'new-customer', want: { off: false, fen: 280 } });
    assert.deepEqual(readEditOption({ 'new-customer': 'off' }, { today }), { field: 'new-customer', want: { off: true, fen: null } });
    assert.deepEqual(readEditOption({ 'new-customer-roi': '0.1' }, { today }).want, { off: false, fen: 10 }, 'the page\'s lowest new-customer bid');
    assert.deepEqual(readEditOption({ 'new-customer-roi': '100' }, { today }).want, { off: false, fen: 10000 }, 'the page\'s highest');
    assert.deepEqual(readEditOption({ qcpx: 'on' }, { today }), { field: 'qcpx', want: { on: true } });
    for (const [bad, why] of [
        [{}, 'none'], [{ budget: '350', roi: '3.5' }, 'two fields'], [{ budget: '350', qcpx: 'on' }, 'two fields'], [{ name: 'x', 'long-term': true }, 'a name and a date'],
        [{ end: '2026-12-31', 'long-term': true }, 'both date options'], [{ end: '2026-02-30' }, 'a day that does not exist'], [{ end: '2026-10-07' }, 'before today'], [{ end: 'tomorrow' }, 'not a date'],
        [{ 'new-customer-roi': '2.8', 'new-customer': 'off' }, 'both new-customer options'], [{ 'new-customer': 'on' }, 'on needs a ROI'], [{ 'new-customer-roi': '0.09' }, 'below 0.1'],
        [{ 'new-customer-roi': '100.01' }, 'above 100'], [{ 'new-customer-roi': '2.801' }, 'three decimals'], [{ 'long-term': false }, 'a false flag is no field'],
    ]) assert.throws(() => readEditOption(bad, { today }), usage, why);
    // without a clock the date is not compared (the command always gives one)
    assert.deepEqual(readEditOption({ end: '2020-01-01' }), { field: 'time-type', want: { longTerm: false, end: '2020-01-01' } });
});

// ════════ the page's requests ════════

test('makePlan knows exactly the six fields', () => {
    for (const f of ['budget', 'roi', 'time-type', 'name', 'new-customer', 'qcpx']) assert.equal(makePlan(f, { unlimited: false, fen: 30000, longTerm: true, end: null, name: 'x', off: true, on: true }).field, f);
    for (const bad of ['nope', '', '__proto__', 'constructor', 'toString']) assert.throws(() => makePlan(bad, {}), usage, bad);
});

test('the bodies are the page\'s: keys in its order, camelCase, ×100 whole numbers, an unlimited budget with no campaignDayBudget key, the page\'s own key for the dates (id)', () => {
    assert.equal(JSON.stringify(budgetBody({ campaignId: ID, fen: 35000 })), `{"budgetList":[{"campaignId":${ID},"campaignDayBudget":35000,"limitDayBudget":1}]}`);
    assert.equal(JSON.stringify(budgetBody({ campaignId: ID, fen: null })), `{"budgetList":[{"campaignId":${ID},"limitDayBudget":0}]}`);
    assert.equal(JSON.stringify(bidBody({ campaignId: ID, roiFen: 350 })), `{"campaignList":[{"campaignId":${ID},"constraintValue":350}]}`);
    assert.equal(JSON.stringify(bidBody({ campaignId: ID, roiFen: 500, linked: { fen: 400, ratio: 0.8 } })),
        `{"campaignList":[{"campaignId":${ID},"constraintValue":500,"newCustomerFlag":1,"newCustomerConstraintValue":400,"newCustomerBidRatio":0.8}]}`);
    assert.equal(JSON.stringify(timeTypeBody({ campaignId: ID, startTime: '2026-10-01', expireTime: LONG_TERM_DATE })), `{"campaignList":[{"id":${ID},"startTime":"2026-10-01","expireTime":"2919-01-01"}]}`);
    assert.equal(JSON.stringify(renameBody({ campaignId: ID, name: ' 新名 ' })), `{"campaignId":${ID},"campaignName":" 新名 "}`);
    assert.equal(JSON.stringify(newCustomerBody({ campaignId: ID, on: true, fen: 280, ratio: 0.8 })), `{"campaignList":[{"campaignId":${ID},"newCustomerFlag":1,"newCustomerConstraintValue":280,"newCustomerBidRatio":0.8}]}`);
    assert.equal(JSON.stringify(newCustomerBody({ campaignId: ID, on: false })), `{"campaignList":[{"campaignId":${ID},"newCustomerFlag":2}]}`);
    assert.equal(JSON.stringify(qcpxBody({ campaignId: ID, on: true })), `{"qcpxFlag":1,"campaignIdList":[${ID}]}`);
    assert.equal(JSON.stringify(qcpxBody({ campaignId: ID, on: false })), `{"qcpxFlag":2,"campaignIdList":[${ID}]}`);
    assert.deepEqual(Object.keys(WRITE_OF).sort(), ['budget', 'name', 'new-customer', 'qcpx', 'roi', 'time-type']);
    assert.equal(new Set(WRITE_IDS).size, 6);
});

// ════════ reading the platform's answers ════════

test('readListRow: the row of THIS campaign, strict where the page reads it; another campaign\'s row is the id filter not applied; an unseen shape is SCHEMA_MISMATCH', () => {
    const row = readListRow([listRow()], ID);
    assert.deepEqual([row.found, row.stray, row.row.enabled, row.row.filterState, row.row.biddingConstraint, row.row.fusionAdType, row.row.limitDayBudget, row.row.originBudgetFen], [true, false, 1, 1, 7, 0, 1, 30000]);
    assert.deepEqual(readListRow([], ID), { found: false, stray: false, row: null });
    assert.deepEqual(readListRow([listRow({ campaignId: 5 })], ID), { found: false, stray: true, row: null });
    assert.equal(readListRow([listRow(), listRow({ campaignId: 5 })], ID).stray, true);
    assert.equal(readListRow([listRow({ campaignId: String(ID) })], ID).found, true, 'an id as text is the same campaign');
    assert.equal(readListRow([{ campaignId: ID }], ID).row.enabled, null, 'a field the list did not give is null, not a guess');
    assert.deepEqual([0, 1].map((v) => readListRow([listRow({ campaignEnable: v })], ID).row.enabled), [0, 1], 'the list gives campaignEnable as 1 / 0');
    assert.equal(readListRow([listRow({ campaignEnable: true })], ID).row.enabled, 1);
    assert.equal(readListRow([listRow({ campaignEnable: false })], ID).row.enabled, 0);
    for (const bad of [undefined, null, 'x', {}]) assert.throws(() => readListRow(bad, ID), mismatch, String(bad));
    assert.throws(() => readListRow([listRow(), listRow()], ID), mismatch, 'the same campaign twice');
    for (const [k, v] of [['campaignEnable', 2], ['campaignEnable', 'on'], ['biddingConstraint', '7'], ['fusionAdType', 1.5], ['limitDayBudget', 3], ['originCampaignDayBudget', '30000'], ['campaignFilterState', 'x']]) {
        assert.throws(() => readListRow([listRow({ [k]: v })], ID), mismatch, `${k} ${v}`);
    }
});

test('readDetail: detailData of a 简单投 plan or baseConfig of a 标准投 plan, strict when a key is there, null when it is not; the other kind\'s object is SCHEMA_MISMATCH', () => {
    const r = readDetail('r2', { detailData: r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 }) });
    assert.deepEqual([r.kind, r.limitDayBudget, r.campaignDayBudget, r.constraintValue, r.optimizeTarget, r.qcpxFlag, r.startTime, r.expireTime], ['r2', 1, 30000, 350, 83, 2, '2026-10-01', '2919-01-01']);
    assert.deepEqual(r.newCustomer, { flag: 1, fen: 280, ratio: 0.8 });
    assert.equal(r.campaignName, null);
    assert.equal(r.biddingStrategy, null);
    const s = readDetail('standard', { baseConfig: stdConfig({ exploreStatus: 3, exploreConfig: { campaignDayBudget: 60000, timePeriodType: 0 } }) });
    assert.deepEqual([s.kind, s.campaignName, s.biddingStrategy, s.constraintType, s.placement, s.fusionAdType, s.exploreStatus, s.exploreBudgetFen], ['standard', 'SECRET-PLAN-NAME', 7, 17, 4, 0, 3, 60000]);
    assert.equal(r.raw.optimizeTarget, 83, 'the raw object stays for the read-back rules');
    for (const [kind, bad] of [['r2', undefined], ['r2', null], ['r2', {}], ['r2', { baseConfig: {} }], ['r2', { detailData: [] }], ['r2', { detailData: 'x' }], ['standard', {}], ['standard', { detailData: {} }], ['standard', { baseConfig: null }]]) {
        assert.throws(() => readDetail(kind, bad), mismatch, `${kind} ${JSON.stringify(bad)}`);
    }
    for (const [k, v] of [['limitDayBudget', 2], ['limitDayBudget', '1'], ['campaignDayBudget', '30000'], ['campaignDayBudget', 300.5], ['constraintValue', 'x'], ['optimizeTarget', '83'],
        ['newCustomerFlag', 3], ['newCustomerConstraintValue', 2.5], ['newCustomerBidRatio', '0.8'], ['newCustomerBidRatio', NaN], ['newCustomerBidRatio', Infinity], ['qcpxFlag', 3], ['startTime', 20261001],
        ['expireTime', {}], ['fusionAdType', true]]) {
        assert.throws(() => readDetail('r2', { detailData: r2Detail({ [k]: v }) }), mismatch, `${k} ${JSON.stringify(v)}`);
    }
    assert.throws(() => readDetail('standard', { baseConfig: stdConfig({ campaignName: 5 }) }), mismatch);
    assert.throws(() => readDetail('standard', { baseConfig: stdConfig({ exploreConfig: { campaignDayBudget: '600' } }) }), mismatch);
    assert.equal(readDetail('r2', { detailData: r2Detail({ campaignDayBudget: null }) }).campaignDayBudget, null);
});

test('readFlags / readFriendly: every name asked must be answered with a boolean; isFriendlySeller must be a boolean', () => {
    assert.deepEqual(readFlags({ a: true, b: false, extra: 'x' }, ['a', 'b']), { a: true, b: false });
    for (const bad of [null, undefined, [], 'x', { a: true }, { a: true, b: 'yes' }, { a: true, b: null }, { a: 1, b: true }]) assert.throws(() => readFlags(bad, ['a', 'b']), mismatch, JSON.stringify(bad));
    assert.equal(readFriendly({ isFriendlySeller: true }), true);
    assert.equal(readFriendly({ isFriendlySeller: false }), false);
    for (const bad of [null, {}, { isFriendlySeller: 'true' }, { isFriendlySeller: 1 }, []]) assert.throws(() => readFriendly(bad), mismatch, JSON.stringify(bad));
});

// ════════ the page's rules per field ════════

const stateOf = (kind, o = {}) => readDetail(kind, kind === 'r2' ? { detailData: r2Detail(o) } : { baseConfig: stdConfig(o) });
const rowOf = (o = {}) => readListRow([listRow(o)], ID).row;

test('budget rules: the page\'s bounds, the same value is no change, 不限预算 needs the flag and a plan that is not 放量投放, a disagreeing list row is not changed blind', () => {
    const judge = (want, { kind = 'r2', state = stateOf(kind), row = rowOf(), flags = FLAGS_ON } = {}) => makePlan('budget', want).judge({ kind, id: ID, state, row, flags });
    const change = judge({ unlimited: false, fen: 35000 }).change;
    assert.equal(JSON.stringify(change.body), `{"budgetList":[{"campaignId":${ID},"campaignDayBudget":35000,"limitDayBudget":1}]}`);
    assert.deepEqual(change.requested, { limitDayBudget: 1, campaignDayBudget: 35000 });
    assert.deepEqual(change.asked, ['limitDayBudget', 'campaignDayBudget']);
    assert.deepEqual(judge({ unlimited: false, fen: 30000 }), { atDesired: true });
    assert.deepEqual(judge({ unlimited: false, fen: 30000 }, { state: stateOf('r2', { limitDayBudget: 0, campaignDayBudget: null }), row: rowOf({ limitDayBudget: 0, originCampaignDayBudget: null }) }).change.requested,
        { limitDayBudget: 1, campaignDayBudget: 30000 }, 'from unlimited to a number');
    // the page's bounds for the plan
    assert.deepEqual(judge({ unlimited: false, fen: 30000 }, { state: stateOf('r2', { campaignDayBudget: 50000 }), row: rowOf({ originCampaignDayBudget: 50000 }) }).change.requested.campaignDayBudget, 30000, '300 is the edge');
    assert.deepEqual(judge({ unlimited: false, fen: 99999900 }).change.requested.campaignDayBudget, 99999900, '999999 is the edge');
    // a 标准投 plan with a click-cost bid: the minimum is ten clicks
    const click = stateOf('standard', { optimizeTarget: 0, biddingStrategy: 2, constraintType: 0, constraintValue: 4000 });
    const tooLow = judge({ unlimited: false, fen: 35000 }, { kind: 'standard', state: click, row: rowOf({ originCampaignDayBudget: 50000 }) });
    assert.match(tooLow.conflict, /预算需要介于400-999999之间/);
    assert.equal(judge({ unlimited: false, fen: 40000 }, { kind: 'standard', state: click, row: rowOf({ originCampaignDayBudget: 50000 }) }).change.requested.campaignDayBudget, 40000);
    // each of the plan's own fields alone is what makes the bound: the bid's strategy, its constraint type, the placement
    const only = (o) => judge({ unlimited: false, fen: 35000 }, { kind: 'standard', state: stateOf('standard', { optimizeTarget: 4, constraintValue: 4000, biddingStrategy: 7, constraintType: 17, placement: 4, ...o }), row: rowOf({ originCampaignDayBudget: 50000 }) });
    assert.ok(only({}).change, 'a cost bid of 40 元 against a 350 元 budget');
    assert.match(only({ biddingStrategy: 2 }).conflict, /预算需要介于400-999999之间/);
    assert.match(only({ constraintType: 0 }).conflict, /预算需要介于400-999999之间/);
    assert.ok(only({ biddingStrategy: 2, placement: 2 }).change, 'a 搜索 click scene is not bounded');
    assert.match(only({ biddingStrategy: 2, placement: 4 }).conflict, /预算需要介于400-999999之间/);
    // 一键起量 waiting or running: its budget is the lowest
    const explore = stateOf('standard', { exploreStatus: 3, exploreConfig: { campaignDayBudget: 60000 }, campaignDayBudget: 70000 });
    assert.match(judge({ unlimited: false, fen: 50000 }, { kind: 'standard', state: explore, row: rowOf({ originCampaignDayBudget: 70000 }) }).conflict, /预算需要介于600-999999之间.*起量预算/);
    // 不限预算
    const unlimited = judge({ unlimited: true, fen: null });
    assert.deepEqual(unlimited.change.requested, { limitDayBudget: 0 });
    assert.equal(JSON.stringify(unlimited.change.body), `{"budgetList":[{"campaignId":${ID},"limitDayBudget":0}]}`);
    assert.match(unlimited.change.notes[0], /no cap/);
    assert.deepEqual(judge({ unlimited: true, fen: null }, { state: stateOf('r2', { limitDayBudget: 0, campaignDayBudget: null }), row: rowOf({ limitDayBudget: 0, originCampaignDayBudget: null }) }), { atDesired: true });
    assert.match(judge({ unlimited: true, fen: null }, { flags: { ...FLAGS_ON, [FLAGS.unlimitedBudget]: false } }).conflict, /wind_r2_unlimited_budget is not on/);
    assert.match(judge({ unlimited: true, fen: null }, { row: rowOf({ biddingConstraint: 3 }) }).conflict, /放量投放/);
    assert.throws(() => judge({ unlimited: true, fen: null }, { row: rowOf({ biddingConstraint: undefined }) }), mismatch, 'whether the plan is 放量投放 is not known');
    const stdRow = (o = {}) => rowOf({ originCampaignDayBudget: 50000, ...o });
    assert.match(judge({ unlimited: true, fen: null }, { kind: 'standard', state: stateOf('standard', { biddingStrategy: 3 }), row: stdRow({ biddingConstraint: undefined }) }).conflict, /放量投放/, 'a 标准投 baseConfig says it as biddingStrategy 3');
    assert.ok(judge({ unlimited: true, fen: null }, { kind: 'standard', state: stateOf('standard'), row: stdRow(), flags: {} }).change, 'the 简单投 flag is not the 标准投 page\'s');
    // the list row and the detail say different things about the budget
    assert.match(judge({ unlimited: false, fen: 35000 }, { row: rowOf({ originCampaignDayBudget: 40000 }) }).conflict, /disagree.*not changed blind/);
    assert.match(judge({ unlimited: false, fen: 35000 }, { row: rowOf({ limitDayBudget: 0 }) }).conflict, /disagree about the budget type/);
    // what the page reads must be there, and the error says which answer lacked it
    assert.throws(() => judge({ unlimited: false, fen: 35000 }, { state: stateOf('r2', { limitDayBudget: undefined }) }), (e) => mismatch(e) && /^\[SCHEMA_MISMATCH\] r2\/ad\/detail: limitDayBudget is not in the answer/.test(e.message));
    assert.throws(() => judge({ unlimited: false, fen: 35000 }, { kind: 'standard', state: stateOf('standard', { limitDayBudget: undefined }), row: rowOf({ originCampaignDayBudget: 50000 }) }),
        (e) => mismatch(e) && /^\[SCHEMA_MISMATCH\] ad\/detail: limitDayBudget is not in the answer/.test(e.message));
    assert.throws(() => judge({ unlimited: false, fen: 35000 }, { kind: 'standard', state: stateOf('standard', { campaignDayBudget: undefined }), row: rowOf({ originCampaignDayBudget: 50000 }) }),
        (e) => mismatch(e) && /^\[SCHEMA_MISMATCH\] ad\/detail: campaignDayBudget is not in the answer/.test(e.message));
    assert.throws(() => judge({ unlimited: false, fen: 35000 }, { state: stateOf('r2', { campaignDayBudget: undefined }) }), mismatch);
    assert.throws(() => judge({ unlimited: false, fen: 35000 }, { state: stateOf('r2', { optimizeTarget: undefined }) }), mismatch);
    assert.throws(() => judge({ unlimited: false, fen: 35000 }, { state: stateOf('r2', { constraintValue: undefined }) }), mismatch);
});

test('ROI rules: only a 简单投 plan, only with the V2 modal\'s flag, never a 放量投放 plan; the same ROI is no change; a plan with 新客快投 on sends its linkage', () => {
    const judge = (fen, { kind = 'r2', state = stateOf(kind), row = rowOf(), flags = FLAGS_ON } = {}) => makePlan('roi', { fen, roi: fen / 100 }).judge({ kind, id: ID, state, row, flags });
    const plain = judge(500).change;
    assert.equal(JSON.stringify(plain.body), `{"campaignList":[{"campaignId":${ID},"constraintValue":500}]}`);
    assert.deepEqual(plain.requested, { constraintValue: 500 });
    assert.deepEqual(plain.asked, ['constraintValue']);
    assert.match(plain.notes[0], /赔付规则限制的出价次数/);
    assert.equal(plain.linked, null);
    assert.deepEqual(judge(350), { atDesired: true });
    // linkage: 新客快投 on at 2.8 (ratio 0.8) of ROI 3.5 → ROI 5 gives 4.0
    const on = stateOf('r2', { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    const linked = judge(500, { state: on }).change;
    assert.equal(JSON.stringify(linked.body), `{"campaignList":[{"campaignId":${ID},"constraintValue":500,"newCustomerFlag":1,"newCustomerConstraintValue":400,"newCustomerBidRatio":0.8}]}`);
    assert.deepEqual(linked.requested, { constraintValue: 500, newCustomerFlag: 1, newCustomerConstraintValue: 400, newCustomerBidRatio: 0.8 });
    assert.deepEqual(linked.asked, ['constraintValue', 'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio']);
    assert.match(linked.notes[1], /新客快投 is on: its bid moves with the ROI/);
    // the personalised flag lowers the lowest percent the linkage clamps to
    const wide = stateOf('r2', { newCustomerFlag: 1, newCustomerConstraintValue: 330, newCustomerBidRatio: 0.95 });
    assert.equal(judge(400, { state: wide }).change.requested.newCustomerBidRatio, 0.9);
    assert.equal(judge(400, { state: wide, flags: { ...FLAGS_ON, [FLAGS.personalizedRatio]: true } }).change.requested.newCustomerBidRatio, 0.95);
    // the bounds are the page's 0.1 – 100 (--roi is read earlier; the plan judges what it is given)
    assert.deepEqual(judge(10).change.requested, { constraintValue: 10 });
    assert.deepEqual(judge(10000).change.requested, { constraintValue: 10000 });
    // the gates
    assert.match(judge(500, { kind: 'standard' }).conflict, /标准投 plan's bid edit is not built/);
    assert.match(judge(500, { flags: { ...FLAGS_ON, [FLAGS.r2NewCustomer]: false } }).conflict, /older single-campaign modal.*not built/);
    assert.match(judge(500, { row: rowOf({ biddingConstraint: 3 }) }).conflict, /放量投放.*智能出价/);
    assert.throws(() => judge(500, { row: rowOf({ biddingConstraint: undefined }) }), mismatch, 'the 放量投放 gate needs the row\'s field');
    assert.match(judge(500, { row: rowOf({ fusionAdType: 1 }) }).conflict, /组合投放/);
    assert.match(judge(500, { state: stateOf('r2', { optimizeTarget: 4 }) }).conflict, /not an ROI-controlled target/);
    for (const t of [83, 84, 96, 17, 25, 86, 88, 95]) assert.ok(judge(500, { state: stateOf('r2', { optimizeTarget: t }) }).change, `target ${t}`);
    assert.throws(() => judge(500, { state: stateOf('r2', { constraintValue: undefined }) }), mismatch);
    assert.throws(() => judge(500, { state: stateOf('r2', { optimizeTarget: undefined }) }), mismatch);
});

test('time-type rules: 标准投 only; the start is the plan\'s own; the end is not before the start or today; 组合投放 is refused; the same dates are no change', () => {
    const judge = (want, { kind = 'standard', state = stateOf('standard'), row = rowOf(), today = '2026-10-08' } = {}) => makePlan('time-type', want, { today }).judge({ kind, id: ID, state, row, flags: {} });
    const end = judge({ longTerm: false, end: '2027-01-31' }).change;
    assert.equal(JSON.stringify(end.body), `{"campaignList":[{"id":${ID},"startTime":"2026-10-01","expireTime":"2027-01-31"}]}`);
    assert.deepEqual(end.requested, { startTime: '2026-10-01', expireTime: '2027-01-31' });
    assert.deepEqual(end.asked, ['startTime', 'expireTime']);
    const long = judge({ longTerm: true, end: null }).change;
    assert.equal(JSON.stringify(long.body), `{"campaignList":[{"id":${ID},"startTime":"2026-10-01","expireTime":"2919-01-01"}]}`);
    assert.deepEqual(long.requested, { startTime: '2026-10-01', expireTime: 'long-term' });
    assert.match(long.notes[0], /keeps spending/);
    assert.deepEqual(judge({ longTerm: false, end: '2026-12-31' }), { atDesired: true });
    assert.deepEqual(judge({ longTerm: true, end: null }, { state: stateOf('standard', { expireTime: '2919-01-01' }) }), { atDesired: true });
    assert.ok(judge({ longTerm: false, end: '2026-12-31' }, { state: stateOf('standard', { expireTime: '2919-01-01' }) }).change, 'from long-term to a date');
    assert.ok(judge({ longTerm: true, end: null }, { state: stateOf('standard', { expireTime: '2026-12-31 00:00:00' }) }).change, 'a date-time text is read by its day');
    assert.deepEqual(judge({ longTerm: false, end: '2026-12-31' }, { state: stateOf('standard', { expireTime: '2026-12-31 23:59:59' }) }), { atDesired: true });
    assert.match(judge({ longTerm: false, end: '2026-09-30' }).conflict, /before the plan's start 2026-10-01/);
    assert.equal(judge({ longTerm: false, end: '2026-10-01' }, { today: '2026-09-01' }).change.requested.expireTime, '2026-10-01', 'an end on the start day is a one-day plan');
    assert.match(judge({ longTerm: false, end: '2026-10-05' }, { state: stateOf('standard', { startTime: '2026-10-01' }), today: '2026-10-08' }).conflict, /before today 2026-10-08/);
    assert.equal(judge({ longTerm: false, end: '2026-10-08' }, { today: '2026-10-08' }).change.requested.expireTime, '2026-10-08', 'today itself');
    assert.match(judge({ longTerm: false, end: '2027-01-31' }, { state: stateOf('standard', { fusionAdType: 1 }) }).conflict, /组合投放/);
    assert.match(judge({ longTerm: false, end: '2027-01-31' }, { row: rowOf({ fusionAdType: 1 }) }).conflict, /组合投放/);
    assert.match(judge({ longTerm: false, end: '2027-01-31' }, { kind: 'r2', state: stateOf('r2') }).conflict, /简单投 page has no way to change the delivery dates/);
    for (const [o, re] of [[{ startTime: undefined }, mismatch], [{ expireTime: undefined }, mismatch], [{ startTime: 'soon' }, mismatch], [{ expireTime: 'never' }, mismatch]]) {
        assert.throws(() => judge({ longTerm: false, end: '2027-01-31' }, { state: stateOf('standard', o) }), re, JSON.stringify(o));
    }
});

test('name rules: 标准投 only; the same name is no change; the digest stands for the text', () => {
    const judge = (name, { kind = 'standard', state = stateOf('standard') } = {}) => makePlan('name', { name }).judge({ kind, id: ID, state, row: rowOf(), flags: {} });
    const c = judge('新名称').change;
    assert.equal(JSON.stringify(c.body), `{"campaignId":${ID},"campaignName":"新名称"}`);
    assert.deepEqual(c.requested, { campaignNameDigest: nameDigest('新名称') });
    assert.deepEqual(c.asked, ['campaignName']);
    assert.deepEqual(judge('SECRET-PLAN-NAME'), { atDesired: true });
    assert.ok(judge('SECRET-PLAN-NAME ').change, 'a trailing space is another text: the page sends the text as typed');
    assert.match(judge('x', { kind: 'r2', state: stateOf('r2') }).conflict, /简单投 page has no rename/);
    assert.throws(() => judge('x', { state: stateOf('standard', { campaignName: undefined }) }), mismatch);
    assert.match(nameDigest('abc'), /^[0-9a-f]{12}$/);
    assert.notEqual(nameDigest('abc'), nameDigest('abd'));
});

test('新客快投 rules: 简单投 only, the flag, the form\'s percent, the same bid and ratio is no change, off', () => {
    const judge = (want, { kind = 'r2', state = stateOf(kind), flags = FLAGS_ON } = {}) => makePlan('new-customer', want).judge({ kind, id: ID, state, row: rowOf(), flags });
    const on = judge({ off: false, fen: 280 }).change;
    assert.equal(JSON.stringify(on.body), `{"campaignList":[{"campaignId":${ID},"newCustomerFlag":1,"newCustomerConstraintValue":280,"newCustomerBidRatio":0.8}]}`);
    assert.deepEqual(on.requested, { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    assert.equal(on.form.percent, 20);
    assert.match(on.notes[0], /plan's ROI is 3\.5: 20% lower is 2\.8/);
    const enabled = stateOf('r2', { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    assert.deepEqual(judge({ off: false, fen: 280 }, { state: enabled }), { atDesired: true });
    assert.ok(judge({ off: false, fen: 277 }, { state: enabled }).change, 'another percent');
    assert.ok(judge({ off: false, fen: 280 }, { state: stateOf('r2', { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.75 }) }).change, 'the same bid under another ratio is not the same state');
    assert.ok(judge({ off: false, fen: 280 }, { state: stateOf('r2', { newCustomerFlag: 0 }) }).change, 'a plan the platform marks 不支持 is still offered it by the page when the flag is on');
    assert.match(judge({ off: false, fen: 280 }, { flags: { ...FLAGS_ON, [FLAGS.r2NewCustomer]: false } }).conflict, /offers no 新客快投/);
    assert.match(judge({ off: false, fen: 280 }, { kind: 'standard' }).conflict, /标准投 plan's 新客快投 edit is not built/);
    assert.match(judge({ off: false, fen: 350 }).conflict, /can only lower/);
    assert.match(judge({ off: false, fen: 281 }).conflict, /no whole percent gives 2\.81/);
    assert.match(judge({ off: false, fen: 280 }, { state: stateOf('r2', { optimizeTarget: 4 }) }).conflict, /not an ROI-controlled target/);
    assert.equal(judge({ off: false, fen: 175 }).change.form.percent, 50, 'half of 3.5');
    // 3.32 is 5% below 3.5 (3.5 × 0.95 is 3.3249999999999997 in binary, which the page's round makes 3.32): the form allows it only with the personalised-ratio flag
    assert.match(judge({ off: false, fen: 332 }).conflict, /出价系数应在10%～99%之间/);
    assert.equal(judge({ off: false, fen: 332 }, { flags: { ...FLAGS_ON, [FLAGS.personalizedRatio]: true } }).change.form.percent, 5);
    assert.match(judge({ off: false, fen: 333 }, { flags: { ...FLAGS_ON, [FLAGS.personalizedRatio]: true } }).conflict, /no whole percent gives 3\.33/);
    // turning it off: only a plan that has it on sends anything; the answer's other new-customer fields are the platform's to keep or clear
    const off = judge({ off: true, fen: null }, { state: enabled }).change;
    assert.equal(JSON.stringify(off.body), `{"campaignList":[{"campaignId":${ID},"newCustomerFlag":2}]}`);
    assert.deepEqual(off.requested, { newCustomerFlag: 2 });
    assert.deepEqual(off.asked, ['newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio']);
    assert.deepEqual(judge({ off: true, fen: null }), { atDesired: true });
    assert.deepEqual(judge({ off: true, fen: null }, { state: stateOf('r2', { newCustomerFlag: 0 }) }), { atDesired: true }, 'a plan with no 新客快投 has nothing to turn off');
    assert.throws(() => judge({ off: true, fen: null }, { state: stateOf('r2', { newCustomerFlag: undefined }) }), mismatch);
    assert.match(judge({ off: true, fen: null }, { flags: { ...FLAGS_ON, [FLAGS.r2NewCustomer]: false } }).conflict, /offers no 新客快投/);
    assert.match(judge({ off: true, fen: null }, { kind: 'standard' }).conflict, /not built/);
    assert.throws(() => judge({ off: false, fen: 280 }, { state: stateOf('r2', { constraintValue: undefined }) }), mismatch);
});

test('智能优惠券 rules: the flag of the plan kind and isFriendlySeller open the page\'s entry; 0 is not supported; the flag it has is no change', () => {
    const judge = (on, { kind = 'r2', state = stateOf(kind), flags = FLAGS_ON, friendly = true } = {}) => makePlan('qcpx', { on }).judge({ kind, id: ID, state, row: rowOf(), flags, friendly });
    const turnOn = judge(true).change;
    assert.equal(JSON.stringify(turnOn.body), `{"qcpxFlag":1,"campaignIdList":[${ID}]}`);
    assert.deepEqual(turnOn.requested, { qcpxFlag: 1 });
    assert.deepEqual(turnOn.asked, ['qcpxFlag']);
    assert.match(turnOn.notes[0], /平台全额出资/);
    assert.deepEqual(judge(false), { atDesired: true }, 'the plan is 待开启 (2): off is what it is');
    const enabled = stateOf('r2', { qcpxFlag: 1 });
    assert.deepEqual(judge(true, { state: enabled }), { atDesired: true });
    const turnOff = judge(false, { state: enabled }).change;
    assert.equal(JSON.stringify(turnOff.body), `{"qcpxFlag":2,"campaignIdList":[${ID}]}`);
    assert.deepEqual(turnOff.notes, []);
    assert.match(judge(true, { state: stateOf('r2', { qcpxFlag: 0 }) }).conflict, /qcpxFlag 0.*no pencil/);
    // the gates: 简单投 wind_r2_qcpx, 标准投 chengfeng_qcpx, both with isFriendlySeller
    assert.match(judge(true, { flags: { ...FLAGS_ON, [FLAGS.r2Qcpx]: false } }).conflict, /offers no 智能优惠券 for a 简单投 plan.*wind_r2_qcpx/);
    assert.match(judge(true, { kind: 'standard', flags: { ...FLAGS_ON, [FLAGS.standardQcpx]: false } }).conflict, /for a 标准投 plan.*chengfeng_qcpx/);
    assert.ok(judge(true, { kind: 'standard' }).change, 'a 标准投 plan with its flag');
    assert.ok(judge(true, { flags: { ...FLAGS_ON, [FLAGS.standardQcpx]: false } }).change, 'the 简单投 page does not read the 标准投 flag');
    assert.match(judge(true, { friendly: false }).conflict, /not a friendly seller/);
    assert.match(judge(true, { friendly: null }).conflict, /not a friendly seller/);
    assert.throws(() => judge(true, { state: stateOf('r2', { qcpxFlag: undefined }) }), (e) => mismatch(e) && /^\[SCHEMA_MISMATCH\] r2\/ad\/detail: qcpxFlag/.test(e.message));
    assert.throws(() => judge(true, { kind: 'standard', state: stateOf('standard', { qcpxFlag: undefined }) }), (e) => mismatch(e) && /^\[SCHEMA_MISMATCH\] ad\/detail: qcpxFlag/.test(e.message));
});

// ════════ read-back, side effects, undo, report ════════

test('observedFrom reads what the detail says for each requested key by the rules of src/ad/r2.mjs READBACK; a key the detail lacks is undefined (unverified), the name is a digest', () => {
    const raw = r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8, startTime: '2026-10-01 00:00:00' });
    assert.deepEqual(observedFrom(raw, ['limitDayBudget', 'campaignDayBudget', 'constraintValue', 'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio', 'qcpxFlag', 'startTime']),
        { limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350, newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8, qcpxFlag: 2, startTime: '2026-10-01' });
    assert.equal(observedFrom(raw, ['expireTime']).expireTime, 'long-term', 'a date after 2050-12-31 is 长期');
    assert.equal(observedFrom({ expireTime: '2026-12-31 23:59:59' }, ['expireTime']).expireTime, '2026-12-31');
    assert.equal(observedFrom({ expireTime: 'never' }, ['expireTime']).expireTime, undefined);
    assert.equal(observedFrom({ campaignName: 'abc' }, ['campaignNameDigest']).campaignNameDigest, nameDigest('abc'));
    assert.equal(observedFrom({}, ['campaignNameDigest', 'qcpxFlag', 'constraintValue']).qcpxFlag, undefined);
    assert.equal(observedFrom({ campaignName: 5 }, ['campaignNameDigest']).campaignNameDigest, undefined);
    assert.equal(observedFrom(raw, ['somethingElse']).somethingElse, undefined);
});

test('movedUnasked: a tracked field that changed between the two reads and was not asked for; a field missing on either side is not a move; the new-customer fields move with the ROI only when asked', () => {
    const before = r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    assert.deepEqual(movedUnasked(before, { ...before, constraintValue: 500 }, ['constraintValue']), []);
    assert.deepEqual(movedUnasked(before, { ...before, constraintValue: 500, campaignDayBudget: 40000 }, ['constraintValue']), ['campaignDayBudget']);
    assert.deepEqual(movedUnasked(before, { ...before, constraintValue: 500, newCustomerConstraintValue: 400 }, ['constraintValue']), ['newCustomerConstraintValue'], 'unlinked: a moved bid is unasked');
    assert.deepEqual(movedUnasked(before, { ...before, constraintValue: 500, newCustomerConstraintValue: 400 }, ['constraintValue', 'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio']), []);
    assert.deepEqual(movedUnasked(before, { ...before, qcpxFlag: 1, limitDayBudget: 0 }, ['qcpxFlag']), ['limitDayBudget']);
    assert.deepEqual(movedUnasked(before, { ...before, startTime: '2026-11-01', expireTime: '2026-12-01' }, ['constraintValue']), ['startTime', 'expireTime']);
    assert.deepEqual(movedUnasked({ ...before, campaignDayBudget: undefined }, before, []), [], 'unknown before: not a move');
    assert.deepEqual(movedUnasked(before, { ...before, campaignDayBudget: null }, []), [], 'unknown after: not a move');
    const s1 = stdConfig();
    assert.deepEqual(movedUnasked(s1, { ...s1, campaignName: 'another' }, ['startTime', 'expireTime']), ['campaignNameDigest']);
    assert.deepEqual(movedUnasked(s1, { ...s1, campaignName: 'another' }, ['campaignName']), []);
    assert.deepEqual(movedUnasked(s1, { ...s1, campaignName: 'another' }, ['campaignNameDigest']), []);
});

test('undoFor: the command that writes the old value back, per field and kind; null when the old value is not something the command can write', () => {
    const r2 = (o = {}) => readDetail('r2', { detailData: r2Detail(o) });
    const std = (o = {}) => readDetail('standard', { baseConfig: stdConfig(o) });
    const u = (field, kind, before, flags) => undoFor({ field, kind, id: ID, before, flags });
    assert.equal(u('budget', 'r2', r2()), `xhs campaign-edit --campaign-id ${ID} --budget 300.00 --execute`);
    assert.equal(u('budget', 'r2', r2({ limitDayBudget: 0, campaignDayBudget: null })), `xhs campaign-edit --campaign-id ${ID} --budget unlimited --execute`);
    assert.equal(u('budget', 'standard', std()), `xhs campaign-edit --campaign-id ${ID} --kind standard --budget 500.00 --execute`);
    assert.equal(u('budget', 'r2', r2({ campaignDayBudget: null })), null);
    assert.equal(u('roi', 'r2', r2()), `xhs campaign-edit --campaign-id ${ID} --roi 3.50 --execute`);
    assert.equal(u('roi', 'r2', r2({ constraintValue: null })), null);
    assert.equal(u('time-type', 'standard', std()), `xhs campaign-edit --campaign-id ${ID} --kind standard --end 2026-12-31 --execute`);
    assert.equal(u('time-type', 'standard', std({ expireTime: '2919-01-01' })), `xhs campaign-edit --campaign-id ${ID} --kind standard --long-term --execute`);
    assert.equal(u('time-type', 'standard', std({ expireTime: null })), null);
    assert.equal(u('name', 'standard', std({ campaignName: '旧 "名"' })), `xhs campaign-edit --campaign-id ${ID} --kind standard --name ${JSON.stringify('旧 "名"')} --execute`);
    assert.equal(u('name', 'standard', std({ campaignName: null })), null);
    assert.equal(u('qcpx', 'r2', r2({ qcpxFlag: 1 })), `xhs campaign-edit --campaign-id ${ID} --qcpx on --execute`);
    assert.equal(u('qcpx', 'r2', r2({ qcpxFlag: 2 })), `xhs campaign-edit --campaign-id ${ID} --qcpx off --execute`);
    assert.equal(u('qcpx', 'r2', r2({ qcpxFlag: 0 })), null);
    assert.equal(u('new-customer', 'r2', r2()), `xhs campaign-edit --campaign-id ${ID} --new-customer off --execute`);
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 0 })), `xhs campaign-edit --campaign-id ${ID} --new-customer off --execute`);
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 })), `xhs campaign-edit --campaign-id ${ID} --new-customer-roi 2.80 --execute`);
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.7 })), null, 'a pair the page\'s form cannot make is not given as a command');
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8, constraintValue: null })), null);
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 1, newCustomerConstraintValue: null })), null);
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 1, newCustomerConstraintValue: 332, newCustomerBidRatio: 0.95 }), { [FLAGS.personalizedRatio]: true }),
        `xhs campaign-edit --campaign-id ${ID} --new-customer-roi 3.32 --execute`);
    assert.equal(u('new-customer', 'r2', r2({ newCustomerFlag: 1, newCustomerConstraintValue: 332, newCustomerBidRatio: 0.95 }), {}), null, 'without the flag 5% is not what the form gives');
    assert.equal(u('nothing', 'r2', r2()), null);
});

test('reportOf: what moved, amounts as the platform has them; a name only as its length; qcpxRefusal reads data.campaignIdList', () => {
    const r2 = (o = {}) => readDetail('r2', { detailData: r2Detail(o) });
    const std = (o = {}) => readDetail('standard', { baseConfig: stdConfig(o) });
    assert.deepEqual(reportOf('budget', r2(), r2({ campaignDayBudget: 35000 })).budget, { before: { limitDayBudget: 1, campaignDayBudget: 30000 }, after: { limitDayBudget: 1, campaignDayBudget: 35000 }, unit: '分' });
    const roi = reportOf('roi', r2(), r2({ constraintValue: 500 }));
    assert.deepEqual([roi.roi.before, roi.roi.after, roi.roi.unit], [350, 500, 'ROI × 100']);
    assert.deepEqual(roi.newCustomer.before, { flag: 2, fen: null, ratio: null });
    assert.deepEqual(reportOf('time-type', std(), std({ expireTime: '2919-01-01' })).dates, { before: { startTime: '2026-10-01', expireTime: '2026-12-31' }, after: { startTime: '2026-10-01', expireTime: '2919-01-01' } });
    const name = reportOf('name', std(), std({ campaignName: 'another' }));
    assert.deepEqual(name, { name: { before: { length: 16 }, after: { length: 7 } } });
    assert.equal(JSON.stringify(name).includes('SECRET'), false);
    assert.deepEqual(reportOf('name', r2(), r2()).name, { before: { length: null }, after: { length: null } });
    assert.deepEqual(reportOf('qcpx', r2(), r2({ qcpxFlag: 1 })).qcpxFlag, { before: 2, after: 1, meaning: '0 不支持, 1 已开启, 2 待开启' });
    assert.deepEqual(reportOf('new-customer', r2(), r2({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 })).newCustomer.after, { flag: 1, fen: 280, ratio: 0.8 });
    assert.equal(reportOf('nothing', r2(), r2()), null);
    assert.equal(qcpxRefusal({ campaignIdList: [ID] }, ID), null);
    assert.equal(qcpxRefusal({ campaignIdList: [String(ID)] }, ID), null);
    assert.match(qcpxRefusal({ campaignIdList: [] }, ID), /not in the answer's campaignIdList/);
    assert.match(qcpxRefusal({ campaignIdList: [5, 6] }, ID), /2 listed/);
    for (const bad of [undefined, null, {}, { campaignIdList: 'x' }, []]) assert.match(qcpxRefusal(bad, ID), /no campaignIdList/);
});

// ════════ the registry holds each write to the page's form ════════

const send = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
const accepted = (id, path, body, why) => assert.equal(assertWriteRequest(send(path, body), id).id, id, why);
const refuse = (id, path, cases) => {
    for (const [body, why, re] of cases) assert.throws(() => assertWriteRequest(send(path, body), id), (e) => refused(e) && (re === undefined || re.test(e.message)), why);
};
const CONTINUE_FLAGS = ['confirmDelivery', 'bypassExpressNoVerification', 'ignoreWarning', 'ignoreNotice', 'force', 'skipCheck', 'confirm', 'forceUpdate', 'ignoreRisk'];
/** The same body with a "continue / bypass" flag at the top level, and again inside its list entry. */
const withFlag = (body, flag, listKey) => [{ ...body, [flag]: true }, ...(listKey ? [{ ...body, [listKey]: [{ ...body[listKey][0], [flag]: true }] }] : [])];

/** The registered edits that have a real run: budget (F44), bid (F45), rename and time-type (F46). */
const LIVE_EDITS = ['ad.campaign.budget.set', 'ad.campaign.bid.set', 'ad.campaign.rename', 'ad.campaign.time_type.set'];
// accepted over direct HTTP: the three edits of the page's own values (the acceptance runs of 2026-10-15, VALIDATION F50) and the bid (2026-10-16, F61: a paused plan's ROI 4.56 → 4.60, 出价次数 is not undoable);
// new-customer and qcpx are not
const HTTP_ACCEPTED = ['ad.campaign.budget.set', 'ad.campaign.bid.set', 'ad.campaign.time_type.set', 'ad.campaign.rename'];
const HTTP_DATE = { 'ad.campaign.bid.set': '2026-10-16' };

test('the six edits are registered with the page\'s method and path (update/bid_v2 has no campaign/ segment), keys, risk, undo and read; none is also a read; all are signed as 乘风', () => {
    const rows = [
        ['ad.campaign.budget.set', W.budget, 'money', 'campaign', ['budgetList']],
        ['ad.campaign.bid.set', W.bid, 'money', 'campaign', ['campaignList']],
        ['ad.campaign.time_type.set', W.time, 'money', 'campaigns', ['campaignList']],
        ['ad.campaign.rename', W.name, 'internal', 'campaigns', ['campaignId', 'campaignName']],
        ['ad.campaign.new_customer.set', W.nc, 'money', 'campaign', ['campaignList']],
        ['ad.campaign.qcpx.set', W.qcpx, 'money', 'campaign', ['qcpxFlag', 'campaignIdList']],
    ];
    assert.deepEqual(rows.map((r) => r[0]), [...WRITE_IDS]);
    assert.deepEqual(WRITE_IDS, ['budget', 'roi', 'time-type', 'name', 'new-customer', 'qcpx'].map((f) => WRITE_OF[f]));
    for (const [id, path, risk, read, keys] of rows) {
        const w = writeEntry(id);
        // the budget, bid, rename and time-type edits have a real run (2026-10-15, paused plans, VALIDATION F44 / F45 / F46); the new-customer and qcpx edits are the page's code only
        const live = LIVE_EDITS.includes(id) ? { date: '2026-10-15', section: '三十四' } : null;
        const http = HTTP_ACCEPTED.includes(id) ? { date: HTTP_DATE[id] ?? '2026-10-15', section: '三十四' } : undefined;
        assert.deepEqual([w.method, w.path, w.risk, w.undo, w.read, w.keys, w.live, w.http, w.retired], ['POST', path, risk, 'self', read, keys, live, http, undefined], id);
        assert.equal(typeof w.check, 'function', `${id} has a shape check`);
        assert.ok(w.evidence.length > 60 && /index\.97c05c49\.js/.test(w.evidence), `${id} cites the page code`);
        assert.ok(w.note.length > 40, id);
        assert.equal(isReadRequest('POST', path, '{}'), false, id);
        assert.equal(profileForPath(path).appId, 'ads-cf', id);
        assert.ok(listWrites().some((x) => x.id === id));
    }
});

test('ad.campaign.budget.set: one campaign, the page\'s three keys, 分 within the page\'s 300–999999 元, an unlimited entry with no amount; nothing else', () => {
    const ok1 = budgetBody({ campaignId: ID, fen: 35000 });
    accepted('ad.campaign.budget.set', W.budget, ok1);
    accepted('ad.campaign.budget.set', W.budget, budgetBody({ campaignId: ID, fen: 30000 }), 'the page\'s lower edge');
    accepted('ad.campaign.budget.set', W.budget, budgetBody({ campaignId: ID, fen: 99999900 }), 'the page\'s upper edge');
    accepted('ad.campaign.budget.set', W.budget, budgetBody({ campaignId: ID, fen: null }), '不限预算');
    accepted('ad.campaign.budget.set', W.budget, budgetBody({ campaignId: 1, fen: 30000 }), 'campaign id 1 is an id');
    const e = (o) => ({ budgetList: [{ campaignId: ID, campaignDayBudget: 35000, limitDayBudget: 1, ...o }] });
    refuse('ad.campaign.budget.set', W.budget, [
        [{}, 'no list', /exactly one campaign/], [{ budgetList: [] }, 'an empty list', /exactly one/], [{ budgetList: [ok1.budgetList[0], { ...ok1.budgetList[0], campaignId: ID + 1 }] }, 'a batch', /exactly one/],
        [{ budgetList: 'x' }, 'a text list', /exactly one/], [{ budgetList: [null] }, 'a null entry', /must be an object/], [{ budgetList: [[1]] }, 'a list entry', /must be an object/],
        [{ budgetList: ['x'] }, 'a text entry', /must be an object/], [{ budgetList: [7] }, 'a number entry', /must be an object/],
        [{ ...ok1, extra: 1 }, 'a top-level key the page does not send'], [e({ originCampaignDayBudget: 35000 }), 'the page sends no origin key on this call', /originCampaignDayBudget/],
        [e({ campaignId: '4000000001' }), 'a text id', /positive whole number/], [e({ campaignId: 0 }), 'id 0'], [e({ campaignId: -4 }), 'a negative id'], [e({ campaignId: 1.5 }), 'a fractional id'],
        [e({ campaignId: undefined }), 'no id'],
        [e({ limitDayBudget: 2 }), 'an unknown budget type', /0 \(不限预算\) or 1/], [e({ limitDayBudget: '1' }), 'a text budget type'], [e({ limitDayBudget: undefined }), 'no budget type'],
        [e({ limitDayBudget: 0 }), 'an unlimited budget that still carries an amount', /carries no campaignDayBudget/],
        [e({ campaignDayBudget: undefined }), 'a limited budget with no amount', /whole number of 分/], [e({ campaignDayBudget: 35000.5 }), 'a fraction of 分'], [e({ campaignDayBudget: '35000' }), 'a text amount'],
        [e({ campaignDayBudget: 29999 }), 'under 300 元', /from 30000 \(300 元\) to 99999900/], [e({ campaignDayBudget: 99999901 }), 'over 999999 元'], [e({ campaignDayBudget: 0 }), 'zero'], [e({ campaignDayBudget: null }), 'null'],
    ]);
    for (const flag of CONTINUE_FLAGS) refuse('ad.campaign.budget.set', W.budget, withFlag(ok1, flag, 'budgetList').map((b) => [b, `the continue flag ${flag}`]));
});

test('ad.campaign.bid.set: one campaign, constraintValue ×100 within 0.1–100, and the new-customer linkage all three or none; the 直播快投 / 搜索快投 keys are not this write', () => {
    const plain = bidBody({ campaignId: ID, roiFen: 350 });
    accepted('ad.campaign.bid.set', W.bid, plain);
    accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: ID, roiFen: 10 }), 'ROI 0.1');
    accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: ID, roiFen: 10000 }), 'ROI 100');
    accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: 1, roiFen: 350 }), 'campaign id 1 is an id');
    for (const ratio of [0.29, 0.57, 1.15, 0.07, 1.99, 0.01]) accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: ID, roiFen: 500, linked: { fen: 400, ratio } }), `a ratio of ${ratio}`);
    accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: ID, roiFen: 500, linked: { fen: 400, ratio: 0.8 } }), 'with the linkage');
    accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: ID, roiFen: 500, linked: { fen: 10, ratio: 0.01 } }), 'the linkage\'s lowest');
    accepted('ad.campaign.bid.set', W.bid, bidBody({ campaignId: ID, roiFen: 500, linked: { fen: 10000, ratio: 1.99 } }), 'the linkage\'s highest');
    const e = (o) => ({ campaignList: [{ campaignId: ID, constraintValue: 350, ...o }] });
    const link = { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 };
    refuse('ad.campaign.bid.set', W.bid, [
        [{}, 'no list', /exactly one campaign/], [{ campaignList: [] }, 'empty'], [{ campaignList: [plain.campaignList[0], plain.campaignList[0]] }, 'a batch', /exactly one/],
        [{ campaignList: [null] }, 'a null entry', /must be an object/], [{ campaignList: ['x'] }, 'a text entry', /must be an object/], [{ campaignList: [[1]] }, 'a list entry', /must be an object/],
        [{ campaignList: [7] }, 'a number entry', /must be an object/], [{ campaignList: 'x' }, 'a text list', /exactly one/],
        [{ ...plain, extra: 1 }, 'a top-level key the page does not send'], [{ campaignIds: [ID], constraintValue: 350 }, 'the older modal\'s body (campaign/update/constraint_value)'],
        [e({ liveQuickFlag: 1 }), 'a 直播快投 key', /liveQuickFlag/], [e({ liveConstraintValue: 300 }), 'a live bid'], [e({ searchBidRatio: 0.8 }), 'a 搜索快投 ratio', /searchBidRatio/], [e({ liveUserId: 'u' }), 'a live user'],
        [e({ campaignId: '4000000001' }), 'a text id'], [e({ campaignId: 0 }), 'id 0'],
        [e({ constraintValue: 9 }), 'ROI under 0.1', /from 10 \(ROI 0\.1\) to 10000/], [e({ constraintValue: 10001 }), 'ROI over 100'], [e({ constraintValue: 3.5 }), 'ROI not ×100'], [e({ constraintValue: '350' }), 'a text ROI'],
        [e({ constraintValue: undefined }), 'no ROI'], [e({ constraintValue: 0 }), 'ROI 0'],
        [e({ newCustomerFlag: 1 }), 'one of the three linkage keys', /all of newCustomerFlag, newCustomerConstraintValue, newCustomerBidRatio or none/],
        [e({ newCustomerFlag: 1, newCustomerConstraintValue: 280 }), 'two of the three'], [e({ newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 }), 'no flag'],
        [e({ ...link, newCustomerFlag: 2 }), 'the linkage with the flag off', /must be 1/], [e({ ...link, newCustomerFlag: '1' }), 'a text flag'],
        [e({ ...link, newCustomerConstraintValue: 9 }), 'a bid under 0.1', /from 10 \(0\.1\) to 10000 \(100\)/], [e({ ...link, newCustomerConstraintValue: 10001 }), 'a bid over 100'],
        [e({ ...link, newCustomerConstraintValue: 2.8 }), 'a bid not ×100'], [e({ ...link, newCustomerBidRatio: 0 }), 'ratio 0', /above 0 and below 2/], [e({ ...link, newCustomerBidRatio: 2 }), 'ratio 2'],
        [e({ ...link, newCustomerBidRatio: 0.805 }), 'a ratio of three decimals'], [e({ ...link, newCustomerBidRatio: '0.8' }), 'a text ratio'], [e({ ...link, newCustomerBidRatio: -0.8 }), 'a negative ratio'],
        [e({ ...link, newCustomerBidRatio: null }), 'a null ratio'],
    ]);
    for (const flag of CONTINUE_FLAGS) refuse('ad.campaign.bid.set', W.bid, withFlag(plain, flag, 'campaignList').map((b) => [b, `the continue flag ${flag}`]));
});

test('ad.campaign.time_type.set: one campaign by id (not campaignId), two calendar days YYYY-MM-DD with the end not before the start, no timeType', () => {
    const body = timeTypeBody({ campaignId: ID, startTime: '2026-10-01', expireTime: '2026-12-31' });
    accepted('ad.campaign.time_type.set', W.time, body);
    accepted('ad.campaign.time_type.set', W.time, timeTypeBody({ campaignId: ID, startTime: '2026-10-01', expireTime: '2919-01-01' }), '长期投放');
    accepted('ad.campaign.time_type.set', W.time, timeTypeBody({ campaignId: ID, startTime: '2026-10-01', expireTime: '2026-10-01' }), 'a one-day plan');
    accepted('ad.campaign.time_type.set', W.time, timeTypeBody({ campaignId: ID, startTime: '2024-02-29', expireTime: '2024-03-01' }), 'a leap day');
    accepted('ad.campaign.time_type.set', W.time, timeTypeBody({ campaignId: 1, startTime: '2026-10-01', expireTime: '2026-12-31' }), 'campaign id 1 is an id');
    const e = (o) => ({ campaignList: [{ id: ID, startTime: '2026-10-01', expireTime: '2026-12-31', ...o }] });
    refuse('ad.campaign.time_type.set', W.time, [
        [{}, 'no list', /exactly one campaign/], [{ campaignList: [] }, 'empty'], [{ campaignList: [body.campaignList[0], body.campaignList[0]] }, 'a batch'],
        [{ campaignList: [null] }, 'a null entry', /must be an object/], [{ campaignList: ['x'] }, 'a text entry', /must be an object/], [{ campaignList: [[1]] }, 'a list entry', /must be an object/],
        [{ campaignList: [7] }, 'a number entry', /must be an object/],
        [{ ...body, extra: 1 }, 'a top-level key the page does not send'],
        [{ campaignList: [{ campaignId: ID, startTime: '2026-10-01', expireTime: '2026-12-31' }] }, 'campaignId in place of id', /campaignId.*the key is id/],
        [e({ timeType: 1 }), 'a timeType key', /timeType/], [e({ id: '4000000001' }), 'a text id', /positive whole number/], [e({ id: 0 }), 'id 0'],
        [e({ startTime: '2026/10/01' }), 'a start in another form', /startTime must be a calendar day/], [e({ startTime: '2026-02-30' }), 'a start that does not exist'], [e({ startTime: '2026-13-01' }), 'month 13'],
        [e({ startTime: '2026-10-01 00:00:00' }), 'a date-time start'], [e({ startTime: 20261001 }), 'a numeric start'], [e({ startTime: undefined }), 'no start'], [e({ startTime: '' }), 'an empty start'],
        [e({ expireTime: '' }), 'an empty end (the create form\'s way)', /expireTime must be a calendar day/], [e({ expireTime: '2026-04-31' }), 'an end that does not exist'], [e({ expireTime: undefined }), 'no end'],
        [e({ expireTime: '2026-09-30' }), 'an end before the start', /expireTime is before startTime/], [e({ expireTime: '2026-12-31T00:00:00Z' }), 'an end with a time'],
    ]);
    for (const flag of CONTINUE_FLAGS) refuse('ad.campaign.time_type.set', W.time, withFlag(body, flag, 'campaignList').map((b) => [b, `the continue flag ${flag}`]));
});

test('ad.campaign.rename: the id and the name as typed, not empty after trim, at most 50 (.length)', () => {
    accepted('ad.campaign.rename', W.name, renameBody({ campaignId: ID, name: '新名称' }));
    accepted('ad.campaign.rename', W.name, renameBody({ campaignId: ID, name: 'x'.repeat(50) }), '50 is the page\'s edge');
    accepted('ad.campaign.rename', W.name, renameBody({ campaignId: ID, name: '😀'.repeat(25) }), '25 emoji are 50 units');
    accepted('ad.campaign.rename', W.name, renameBody({ campaignId: ID, name: ' x ' }), 'the text is sent untrimmed');
    accepted('ad.campaign.rename', W.name, renameBody({ campaignId: 1, name: 'x' }), 'campaign id 1 is an id');
    refuse('ad.campaign.rename', W.name, [
        [{}, 'nothing'], [{ campaignId: ID }, 'no name', /non-empty text/], [{ campaignName: 'x' }, 'no id', /positive whole number/],
        [{ campaignId: ID, campaignName: '' }, 'an empty name'], [{ campaignId: ID, campaignName: '   ' }, 'blanks only'], [{ campaignId: ID, campaignName: 5 }, 'a number'],
        [{ campaignId: ID, campaignName: 'x'.repeat(51) }, '51', /51 characters; the page takes at most 50/], [{ campaignId: ID, campaignName: '😀'.repeat(26) }, '26 emoji are 52 units'],
        [{ campaignId: '4000000001', campaignName: 'x' }, 'a text id'], [{ campaignId: 0, campaignName: 'x' }, 'id 0'], [{ campaignId: [ID], campaignName: 'x' }, 'a list of ids'],
        [{ campaignId: ID, campaignName: 'x', campaignIds: [ID] }, 'a second id key'],
    ]);
    for (const flag of CONTINUE_FLAGS) refuse('ad.campaign.rename', W.name, [[{ campaignId: ID, campaignName: 'x', [flag]: true }, `the continue flag ${flag}`]]);
});

test('ad.campaign.new_customer.set: on carries the bid ×100 (0.1–100) and the ratio, off carries only the flag', () => {
    const on = newCustomerBody({ campaignId: ID, on: true, fen: 280, ratio: 0.8 });
    accepted('ad.campaign.new_customer.set', W.nc, on);
    accepted('ad.campaign.new_customer.set', W.nc, newCustomerBody({ campaignId: ID, on: false }), 'off');
    accepted('ad.campaign.new_customer.set', W.nc, newCustomerBody({ campaignId: ID, on: true, fen: 10, ratio: 0.01 }), 'the lowest');
    accepted('ad.campaign.new_customer.set', W.nc, newCustomerBody({ campaignId: ID, on: true, fen: 10000, ratio: 1.99 }), 'the highest');
    accepted('ad.campaign.new_customer.set', W.nc, newCustomerBody({ campaignId: 1, on: false }), 'campaign id 1 is an id');
    for (const ratio of [0.29, 0.57, 1.15, 0.07]) accepted('ad.campaign.new_customer.set', W.nc, newCustomerBody({ campaignId: ID, on: true, fen: 280, ratio }), `a ratio of ${ratio}`);
    const e = (o) => ({ campaignList: [{ campaignId: ID, newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8, ...o }] });
    refuse('ad.campaign.new_customer.set', W.nc, [
        [{}, 'no list'], [{ campaignList: [] }, 'empty'], [{ campaignList: [on.campaignList[0], on.campaignList[0]] }, 'a batch'], [{ ...on, extra: 1 }, 'a top-level key'],
        [{ campaignList: [null] }, 'a null entry', /must be an object/], [{ campaignList: ['x'] }, 'a text entry', /must be an object/], [{ campaignList: [[1]] }, 'a list entry', /must be an object/],
        [{ campaignList: [7] }, 'a number entry', /must be an object/],
        [e({ constraintValue: 350 }), 'a ROI key (that is bid_v2)', /constraintValue/], [e({ liveQuickFlag: 1 }), 'a live key'], [e({ newCustomerFlag: 0 }), 'flag 0 (不支持)', /1 \(开启\) or 2/],
        [e({ newCustomerFlag: 3 }), 'flag 3'], [e({ newCustomerFlag: '1' }), 'a text flag'], [e({ campaignId: '4000000001' }), 'a text id'], [e({ campaignId: 0 }), 'id 0'],
        [e({ newCustomerFlag: 2 }), 'off with a bid and a ratio', /only newCustomerFlag 2/], [{ campaignList: [{ campaignId: ID, newCustomerFlag: 2, newCustomerBidRatio: 0.8 }] }, 'off with a ratio'],
        [{ campaignList: [{ campaignId: ID, newCustomerFlag: 2, newCustomerConstraintValue: 280 }] }, 'off with a bid'],
        [e({ newCustomerConstraintValue: undefined }), 'on with no bid', /whole number from 10/], [e({ newCustomerConstraintValue: 9 }), 'a bid under 0.1'], [e({ newCustomerConstraintValue: 10001 }), 'a bid over 100'],
        [e({ newCustomerConstraintValue: 2.8 }), 'a bid not ×100'], [e({ newCustomerBidRatio: undefined }), 'on with no ratio', /above 0 and below 2/], [e({ newCustomerBidRatio: 0 }), 'ratio 0'],
        [e({ newCustomerBidRatio: 2 }), 'ratio 2'], [e({ newCustomerBidRatio: 0.805 }), 'three decimals'], [e({ newCustomerBidRatio: '0.8' }), 'a text ratio'],
        [e({ newCustomerBidRatio: null }), 'a null ratio (what JSON makes of NaN)'], [e({ newCustomerBidRatio: 0.8000001 }), 'noise past the second decimal'],
    ]);
    for (const flag of CONTINUE_FLAGS) refuse('ad.campaign.new_customer.set', W.nc, withFlag(on, flag, 'campaignList').map((b) => [b, `the continue flag ${flag}`]));
});

test('ad.campaign.qcpx.set: qcpxFlag 1 or 2 and exactly one campaign in campaignIdList', () => {
    accepted('ad.campaign.qcpx.set', W.qcpx, qcpxBody({ campaignId: ID, on: true }));
    accepted('ad.campaign.qcpx.set', W.qcpx, qcpxBody({ campaignId: ID, on: false }));
    accepted('ad.campaign.qcpx.set', W.qcpx, qcpxBody({ campaignId: 1, on: true }), 'campaign id 1 is an id');
    refuse('ad.campaign.qcpx.set', W.qcpx, [
        [{}, 'nothing'], [{ qcpxFlag: 1 }, 'no list', /exactly one campaign/], [{ campaignIdList: [ID] }, 'no flag', /1 \(已开启\) or 2/], [{ qcpxFlag: 0, campaignIdList: [ID] }, 'flag 0'],
        [{ qcpxFlag: 3, campaignIdList: [ID] }, 'flag 3'], [{ qcpxFlag: '1', campaignIdList: [ID] }, 'a text flag'], [{ qcpxFlag: true, campaignIdList: [ID] }, 'a boolean flag'],
        [{ qcpxFlag: 1, campaignIdList: [] }, 'an empty list'], [{ qcpxFlag: 1, campaignIdList: [ID, ID + 1] }, 'a batch', /exactly one/], [{ qcpxFlag: 1, campaignIdList: ID }, 'a number for the list'],
        [{ qcpxFlag: 1, campaignIdList: ['4000000001'] }, 'a text id', /positive whole number/], [{ qcpxFlag: 1, campaignIdList: [0] }, 'id 0'], [{ qcpxFlag: 1, campaignIdList: [-1] }, 'a negative id'],
        [{ qcpxFlag: 1, campaignIds: [ID] }, 'the other calls\' list key (campaignIds) instead of campaignIdList', /campaignIdList must be a list/], [{ qcpxFlag: 1, campaignIdList: [ID], campaignId: ID }, 'a second id key'],
    ]);
    for (const flag of CONTINUE_FLAGS) refuse('ad.campaign.qcpx.set', W.qcpx, [[{ qcpxFlag: 1, campaignIdList: [ID], [flag]: true }, `the continue flag ${flag}`]]);
});

test('a request that is not the write\'s registered one is refused by id: the wrong method, the wrong path, a query string, another write\'s body, a body that is not JSON', () => {
    const ok1 = budgetBody({ campaignId: ID, fen: 35000 });
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
        assert.throws(() => assertWriteRequest({ ...send(W.budget, ok1), method }, 'ad.campaign.budget.set'), (e) => refused(e) && new RegExp(method).test(e.message), method);
    }
    assert.throws(() => assertWriteRequest(send(W.bid, ok1), 'ad.campaign.budget.set'), refused, 'another write\'s path under this id');
    assert.throws(() => assertWriteRequest(send(`${P}campaign/update/status`, { actionType: 2, campaignIds: [ID] }), 'ad.campaign.budget.set'), refused, 'the status write\'s path');
    assert.throws(() => assertWriteRequest(send(W.budget, bidBody({ campaignId: ID, roiFen: 350 })), 'ad.campaign.budget.set'), refused, 'another write\'s body under this id');
    assert.throws(() => assertWriteRequest(send(W.bid, ok1), 'ad.campaign.bid.set'), refused, 'the budget body to the bid path');
    assert.throws(() => assertWriteRequest({ ...send(W.budget, ok1), url: `https://ark.xiaohongshu.com${W.budget}?force=1` }, 'ad.campaign.budget.set'), (e) => refused(e) && /carries the query force/.test(e.message));
    assert.throws(() => assertWriteRequest({ ...send(W.budget, ok1), url: `https://other.example${W.budget}` }, 'ad.campaign.budget.set'), refused);
    for (const body of ['not json', '[1]', '"x"', '5', 'budgetList=1']) assert.throws(() => assertWriteRequest({ ...send(W.budget, ok1), body }, 'ad.campaign.budget.set'), refused, body);
    assert.throws(() => assertWriteRequest({ ...send(W.qcpx, qcpxBody({ campaignId: ID, on: true })), body: undefined }, 'ad.campaign.qcpx.set'), refused, 'no body');
    // the 标准投-only writes are not the 简单投 edits' endpoints, and the old bid modal's endpoint is not registered at all
    assert.throws(() => assertWriteRequest(send(`${P}campaign/update/constraint_value`, { campaignIds: [ID], constraintValue: 350 }), 'ad.campaign.bid.set'), refused);
    assert.throws(() => assertWriteRequest(send(`${P}campaign/update/time-period`, { campaignIds: [ID] }), 'ad.campaign.time_type.set'), refused);
});

// ════════ the command: preview ════════

const PLACEHOLDER_START = '(the plan\'s own start date, read at --execute)';
const PLACEHOLDER_BID = '(the bid the page\'s form gives for this ROI, computed at --execute)';

test('preview: every field shows the page\'s request exactly, with the registered write, nothing is read or sent; a value the plan decides shows as a placeholder that the write guard refuses', async () => {
    const cases = [
        [{ budget: '350' }, W.budget, { budgetList: [{ campaignId: ID, campaignDayBudget: 35000, limitDayBudget: 1 }] }, 'ad.campaign.budget.set', 'money'],
        [{ budget: 'unlimited' }, W.budget, { budgetList: [{ campaignId: ID, limitDayBudget: 0 }] }, 'ad.campaign.budget.set', 'money'],
        [{ roi: '3.5' }, W.bid, { campaignList: [{ campaignId: ID, constraintValue: 350 }] }, 'ad.campaign.bid.set', 'money'],
        [{ kind: 'standard', end: '2026-12-31' }, W.time, { campaignList: [{ id: ID, startTime: PLACEHOLDER_START, expireTime: '2026-12-31' }] }, 'ad.campaign.time_type.set', 'money'],
        [{ kind: 'standard', 'long-term': true }, W.time, { campaignList: [{ id: ID, startTime: PLACEHOLDER_START, expireTime: '2919-01-01' }] }, 'ad.campaign.time_type.set', 'money'],
        [{ kind: 'standard', name: '新名称' }, W.name, { campaignId: ID, campaignName: '新名称' }, 'ad.campaign.rename', 'internal'],
        [{ 'new-customer-roi': '2.8' }, W.nc, { campaignList: [{ campaignId: ID, newCustomerFlag: 1, newCustomerConstraintValue: PLACEHOLDER_BID, newCustomerBidRatio: '(computed at --execute)' }] }, 'ad.campaign.new_customer.set', 'money'],
        [{ 'new-customer': 'off' }, W.nc, { campaignList: [{ campaignId: ID, newCustomerFlag: 2 }] }, 'ad.campaign.new_customer.set', 'money'],
        [{ qcpx: 'on' }, W.qcpx, { qcpxFlag: 1, campaignIdList: [ID] }, 'ad.campaign.qcpx.set', 'money'],
        [{ qcpx: 'off' }, W.qcpx, { qcpxFlag: 2, campaignIdList: [ID] }, 'ad.campaign.qcpx.set', 'money'],
    ];
    for (const [opts, path, body, write, risk] of cases) {
        const { r, h, it } = await run(opts, {});
        const tag = JSON.stringify(opts);
        assert.equal(h.seen.length, 0, `${tag}: nothing is read or sent`);
        assert.deepEqual(h.notes, [], tag);
        assert.deepEqual([r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo, r.write.validatedLive, r.site, r.object, r.campaignId], [false, 'PREVIEW_ONLY', write, risk, 'self', LIVE_EDITS.includes(write), 'ark', 'campaign', ID], tag);
        assert.deepEqual([it.request.method, it.request.url, it.request.body], ['POST', `https://ark.xiaohongshu.com${path}`, body], tag);
        assert.equal(it.request.headers['Content-Type'], 'application/json;charset=UTF-8');
        assert.equal(it.outcome, 'PREVIEW');
        assert.ok(r.units && r.rules.length >= 1, `${tag}: units and the page's rules are shown`);
        assert.match(r.note, LIVE_EDITS.includes(write) ? /This write has run on a real campaign/ : /Not yet run on a real campaign/, tag);
        if (JSON.stringify(body).includes('(')) {
            assert.throws(() => assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body) }, write), refused, `${tag}: a placeholder is not sendable`);
        } else {
            assert.equal(assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body) }, write).id, write, `${tag}: the previewed request is the registered one`);
        }
    }
});

test('preview: the page\'s unit headers are in the result for each field, and an edit the page does not have for the plan\'s kind says so (willBeRefused) while still sending nothing', async () => {
    const budget = (await run({ budget: '350' }, {})).r;
    assert.equal(budget.budget, '350.00');
    assert.match(budget.units.wire, /分.*×100: 300 元 is 30000/);
    assert.match(budget.units.source, /page code .*one real plan \(2026-10-15, F44\) sent 30000 and read 30000 back/);
    assert.equal('willBeRefused' in budget, false);
    const roi = (await run({ roi: '3.5' }, {})).r;
    assert.equal(roi.roi, '3.50');
    assert.match(roi.units.wire, /ROI 3\.5 is constraintValue 350/);
    assert.ok(roi.rules.some((x) => /赔付/.test(x)));
    const date = (await run({ end: '2026-12-31' }, {})).r;
    assert.match(date.willBeRefused, /简单投 page has no way to change the delivery dates/);
    assert.equal(date.expire, '2026-12-31');
    assert.equal((await run({ 'long-term': true, kind: 'standard' }, {})).r.expireTime, '2919-01-01');
    assert.match((await run({ name: 'x' }, {})).r.willBeRefused, /no rename/);
    assert.equal((await run({ name: '新名称' }, {})).r.nameLength, 3, 'only the length of the name is a header');
    assert.match((await run({ roi: '3.5', kind: 'standard' }, {})).r.willBeRefused, /标准投 plan's bid edit is not built/);
    assert.match((await run({ 'new-customer': 'off', kind: 'standard' }, {})).r.willBeRefused, /not built/);
    assert.equal('willBeRefused' in (await run({ qcpx: 'on' }, {})).r, false);
    assert.equal((await run({ qcpx: 'on' }, {})).r.qcpxFlag, 1);
    const nc = (await run({ 'new-customer-roi': '2.8' }, {})).r;
    assert.equal(nc.newCustomerRoi, '2.80');
    assert.match(nc.units.options, /plan's ROI lowered by a whole percent/);
    // a preview is a preview whatever transport is named: nothing is sent
    const viaHttp = await run({ budget: '350', transport: 'http' }, {});
    assert.deepEqual([viaHttp.r.executed, viaHttp.h.seen.length], [false, 0]);
});

// ════════ the command: execute ════════

test('--budget (简单投): the list row and r2/ad/detail are read as the page asks, ONE POST as the page sends it, the detail is read again → VERIFIED_SUCCESS; the undo writes the old budget back', async () => {
    const { it, r, h, st, out } = await run({ budget: '350', execute: true }, {});
    assert.deepEqual(seq(h), ['POST campaign/list', 'POST r2/ad/detail', 'POST campaign/update/budget', 'POST r2/ad/detail']);
    assert.deepEqual(h.seen[0].body, {
        page: { pageIndex: 1, pageSize: 20 }, columns: ['campaignFilterState', 'combineAuditStatus', 'newCustomerFlag', 'diagnosisResult', 'constraintValue', 'campaignDayBudget', 'qcpxFlag', 'campaignCreateTime', 'fee', 'impression', 'click', 'ctr'],
        marketingTargetList: [3, 8], creationType: 3, startTime: '2026-10-08', endTime: '2026-10-08', id: ID,
    });
    assert.deepEqual(h.seen[1].body, { campaignId: ID });
    assert.equal(h.seen[2].rawBody, `{"budgetList":[{"campaignId":${ID},"campaignDayBudget":35000,"limitDayBudget":1}]}`);
    assert.equal(h.seen[2].headers['Content-Type'] ?? h.seen[2].headers['content-type'], 'application/json;charset=UTF-8');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.executed, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, String(ID), true, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['limitDayBudget', 'campaignDayBudget']);
    assert.equal('cannotVerify' in it.readBack, false);
    assert.deepEqual(it.state.budget, { before: { limitDayBudget: 1, campaignDayBudget: 30000 }, after: { limitDayBudget: 1, campaignDayBudget: 35000 }, unit: '分' });
    assert.equal(it.state.campaignEnable, 1);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --budget 300.00 --execute`);
    assert.deepEqual(it.answer.dataKeys ?? [], []);
    assert.match(h.notes[0], /^\[WRITE\] the campaign list row \(简单投\), its r2\/ad\/detail read, one POST campaign\/update\/budget, the detail read again/);
    assert.equal(st.plan.campaignDayBudget, 35000);
});

test('--budget unlimited (简单投): the page\'s flag is read first, the body has no amount, the read-back is the budget type', async () => {
    const { it, h, st, out } = await run({ budget: 'unlimited', execute: true }, {});
    assert.deepEqual(seq(h), ['POST campaign/list', 'POST r2/ad/detail', 'POST common/whitelist/userid', 'POST campaign/update/budget', 'POST r2/ad/detail']);
    assert.deepEqual(h.seen[2].body, { checkNameList: ['wind_r2_unlimited_budget'], type: 0 });
    assert.equal(h.seen[3].rawBody, `{"budgetList":[{"campaignId":${ID},"limitDayBudget":0}]}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['limitDayBudget']);
    assert.match(it.state.notes[0], /no cap/);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --budget 300.00 --execute`);
});

test('--budget: the same budget → NO_CHANGE_NEEDED (nothing written); a number outside the plan\'s bounds, a flag that is off, a plan that is 放量投放 → STATE_CONFLICT with nothing written', async () => {
    const same = await run({ budget: '300', execute: true }, {});
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode, same.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, 'NO_CHANGE']);
    assert.deepEqual(seq(same.h), ['POST campaign/list', 'POST r2/ad/detail']);
    const unlimitedOff = await run({ budget: 'unlimited', execute: true }, { flags: { ...FLAGS_ON, [FLAGS.unlimitedBudget]: false } });
    assert.deepEqual([unlimitedOff.it.outcome, unlimitedOff.st.writes.length, unlimitedOff.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(unlimitedOff.it.detail, /nothing was sent: .*wind_r2_unlimited_budget is not on/);
    const volume = await run({ budget: 'unlimited', execute: true }, { row: listRow({ biddingConstraint: 3 }) });
    assert.deepEqual([volume.it.outcome, volume.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(volume.it.detail, /放量投放/);
    const click = await run({ kind: 'standard', budget: '350', execute: true }, { kind: 'standard', plan: stdConfig({ optimizeTarget: 0, biddingStrategy: 2, constraintType: 0, constraintValue: 4000 }), row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual([click.it.outcome, click.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(click.it.detail, /预算需要介于400-999999之间/);
    const disagree = await run({ budget: '350', execute: true }, { row: listRow({ originCampaignDayBudget: 40000 }) });
    assert.deepEqual([disagree.it.outcome, disagree.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(disagree.it.detail, /not changed blind/);
});

test('--budget (标准投): read with --kind standard (no creationType) and GET ad/detail?campaignId=<text>; the page\'s bounds for the plan apply', async () => {
    const { it, h, st, out } = await run({ kind: 'standard', budget: '450', execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual(seq(h), ['POST campaign/list', 'GET ad/detail', 'POST campaign/update/budget', 'GET ad/detail']);
    assert.equal('creationType' in h.seen[0].body, false);
    assert.deepEqual(h.seen[0].body.marketingTargetList, [3, 4, 15, 8, 22, 14]);
    assert.deepEqual(h.seen[1].query, { campaignId: String(ID) });
    assert.equal(h.seen[1].rawBody, null);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, st.plan.campaignDayBudget], ['VERIFIED_SUCCESS', 0, 1, 45000]);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --kind standard --budget 500.00 --execute`);
    assert.match(it.recheck ?? 'no recheck: it was verified', /./);
});

test('the wrong kind is a plan that is not in the list: STATE_CONFLICT after the list read, nothing else is read and nothing is written', async () => {
    const asR2 = await run({ budget: '350', execute: true }, { kind: 'standard' });
    assert.deepEqual([asR2.it.outcome, asR2.st.writes.length, asR2.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.deepEqual(seq(asR2.h), ['POST campaign/list']);
    assert.match(asR2.it.detail, /not in the 简单投 list of 所有未删除状态/);
    const asStandard = await run({ kind: 'standard', budget: '350', execute: true }, { kind: 'r2' });
    assert.deepEqual([asStandard.it.outcome, asStandard.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(asStandard.it.detail, /not in the 标准投 list/);
    const missing = await run({ budget: '350', execute: true }, { listMissing: true });
    assert.deepEqual([missing.it.outcome, missing.st.writes.length, seq(missing.h)], ['STATE_CONFLICT', 0, ['POST campaign/list']]);
});

test('a deleted campaign (campaignFilterState 9, which the default list does not even show) is not edited; a paused or ended one is — the page has no state that disables the edit', async () => {
    const deleted = await run({ budget: '350', execute: true }, { row: listRow({ campaignFilterState: 9 }) });
    assert.deepEqual([deleted.it.outcome, deleted.st.writes.length, seq(deleted.h)], ['STATE_CONFLICT', 0, ['POST campaign/list']]);
    assert.match(deleted.it.detail, /已删除/);
    for (const [enable, state] of [[0, 2], [1, 5], [0, 6], [1, 7]]) {
        const { it, st } = await run({ budget: '350', execute: true }, { row: listRow({ campaignEnable: enable, campaignFilterState: state }) });
        assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1], `enable ${enable} state ${state}`);
        assert.equal(it.state.campaignEnable, enable);
    }
});

test('an unseen shape stops the run before a write (the row is FAILED / notSent with SCHEMA_MISMATCH): a detail with no detailData, another campaign\'s row, a flag that is not answered', async () => {
    const broken = await run({ budget: '350', execute: true }, { detailBroken: true });
    assert.deepEqual([broken.it.outcome, broken.it.notSent, broken.st.writes.length, broken.out.exitCode], ['FAILED', true, 0, 1]);
    assert.match(broken.it.detail, /not sent: the current state could not be read \(\[SCHEMA_MISMATCH\].*no detailData/);
    const stray = await run({ budget: '350', execute: true }, { listOther: true });
    assert.deepEqual([stray.it.outcome, stray.it.notSent, stray.st.writes.length], ['FAILED', true, 0]);
    assert.match(stray.it.detail, /id filter was not applied/);
    const noFlag = await run({ budget: 'unlimited', execute: true }, { flagsMissing: [FLAGS.unlimitedBudget] });
    assert.deepEqual([noFlag.it.outcome, noFlag.st.writes.length], ['FAILED', 0]);
    assert.match(noFlag.it.detail, /did not answer wind_r2_unlimited_budget with true or false/);
    const noRow = await run({ budget: 'unlimited', execute: true }, { row: { campaignId: ID } });
    assert.deepEqual([noRow.it.outcome, noRow.st.writes.length], ['FAILED', 0]);
    assert.match(noRow.it.detail, /no biddingConstraint/);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with what read back differently and the command to read it again; the write is sent once', async () => {
    const { it, st, out, h } = await run({ budget: '350', execute: true }, { write: 'ignore' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'campaignDayBudget', requested: 35000, observed: 30000 }]);
    assert.deepEqual(it.readBack.matched, ['limitDayBudget']);
    assert.match(it.detail, /read back differently: campaignDayBudget/);
    assert.equal(it.recheck, `xhs campaign --campaign-id ${ID}   (the plan's detail: amounts in 分, ROI × 100) — read before sending anything again`);
    assert.equal(it.readBack.reads, 4, 'the read-back was repeated while it was not at the requested state, the write never');
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --budget 300.00 --execute`);
});

test('a detail that lags the write (the old config for a few reads) is read again with a wait; VERIFIED, the POST is sent once', async () => {
    const { it, st, h } = await run({ budget: '350', execute: true }, { lag: 2 });
    assert.deepEqual([it.outcome, st.writes.length, it.readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
});

test('the platform saying no (a 402 / 403 / -22 style "continue?" answer included) is FAILED with its words and exit 1; nothing is re-sent, no way round is offered', async () => {
    for (const [code, msg] of [[402, '单号可能有误，是否继续?'], [403, '没有权限'], [-22, 'reject_dialog'], [500, '系统繁忙']]) {
        const { it, st, out, h } = await run({ roi: '5', execute: true }, { answer: { code, success: false, msg } });
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['FAILED', 1, 1], String(code));
        assert.match(it.detail, new RegExp(`the platform said no: ${msg.replace('?', '\\?')}`));
        assert.deepEqual(seq(h).filter((x) => x.includes('update/bid_v2')).length, 1, 'one send, no retry');
        assert.equal(it.readBack, undefined, 'a refusal is not read back');
        assert.equal('undo' in it, false, 'nothing changed: no way back is offered');
        assert.equal(JSON.stringify(st.writes[0].body).includes('force'), false);
    }
});

test('a login answer (HTTP 401) on the write stops the run: the row is INDETERMINATE-free — the stop is reported with exit 77 and nothing else is sent', async () => {
    const p = platform({});
    const h = harness((r) => {
        if (r.pathname === W.budget) return { code: -101, success: false, msg: '店铺登录状态已过期' };
        return p.handler(r);
    });
    const out = await cmd.run({ 'campaign-id': String(ID), budget: '350', execute: true }, h.ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.deepEqual(h.seen.filter((x) => x.pathname === W.budget).length, 1);
    assert.equal(h.seen[h.seen.length - 1].pathname, W.budget, 'no read-back is attempted after the stop');
});

test('a write whose answer never comes is INDETERMINATE: the run stops, says to read the plan before anything is sent again, and nothing is re-sent', async () => {
    const p = platform({});
    const h = harness(p.handler);
    const make = h.ctx.transportFactory;
    let writes = 0;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = async (r, o) => {
            if (new URL(r.url).pathname === W.budget) { writes += 1; return { sent: true, status: 0, networkError: true, text: '', responseURL: r.url }; }
            return request(r, o);
        };
        return t;
    };
    const out = await cmd.run({ 'campaign-id': String(ID), budget: '350', execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.deepEqual([it.outcome, out.exitCode, writes], ['INDETERMINATE', 1, 1]);
    assert.match(it.detail, /Read the object back before sending again; do not re-send on this answer/);
    assert.equal(out.result.stopped.code, 'OUTCOME_UNKNOWN');
    assert.match(it.recheck, /xhs campaign --campaign-id 4000000001/);
    assert.deepEqual(h.seen.filter((x) => x.pathname === R2D).length, 1, 'no read-back is made on an answer that never came');
});

// ════════ --roi ════════

test('--roi (简单投, 新客快投 off): only constraintValue is sent; the same ROI is never sent (it would count as a bid change)', async () => {
    const { it, st, out, h } = await run({ roi: '5', execute: true }, {});
    assert.deepEqual(seq(h), ['POST campaign/list', 'POST r2/ad/detail', 'POST common/whitelist/userid', 'POST update/bid_v2', 'POST r2/ad/detail']);
    assert.deepEqual(h.seen[2].body, { checkNameList: ['ark_ad_r2_new_customer', 'new_customer_ratio_personalized_recommendation'], type: 0 });
    assert.equal(h.seen[3].rawBody, `{"campaignList":[{"campaignId":${ID},"constraintValue":500}]}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, st.plan.constraintValue], ['VERIFIED_SUCCESS', 0, 1, 500]);
    assert.deepEqual(it.readBack.matched, ['constraintValue']);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --roi 3.50 --execute`);
    assert.match(it.state.notes[0], /赔付规则限制的出价次数/);
    assert.deepEqual(it.state.roi, { before: 350, after: 500, unit: 'ROI × 100' });
    const same = await run({ roi: '3.5', execute: true }, {});
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
});

test('--roi on a plan whose 新客快投 is on: the new-customer bid moves with the ROI as the page sends it, and all of it is read back', async () => {
    const plan = r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    const { it, st, out, h } = await run({ roi: '5', execute: true }, { plan });
    assert.equal(h.seen[3].rawBody, `{"campaignList":[{"campaignId":${ID},"constraintValue":500,"newCustomerFlag":1,"newCustomerConstraintValue":400,"newCustomerBidRatio":0.8}]}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['constraintValue', 'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio']);
    assert.deepEqual(it.state.newCustomer, { before: { flag: 1, fen: 280, ratio: 0.8 }, after: { flag: 1, fen: 400, ratio: 0.8 }, unit: 'bid ×100 / factor' });
    assert.match(it.state.notes[1], /bid moves with the ROI/);
});

test('--roi: a field that moved that nobody asked for is CHANGED_WITH_SIDE_EFFECT (the budget here), with its name and not its value', async () => {
    const { it, out } = await run({ roi: '5', execute: true }, { write: (plan, body) => { plan.constraintValue = body.campaignList[0].constraintValue; plan.campaignDayBudget = 99999; } });
    assert.deepEqual([it.outcome, out.exitCode], ['CHANGED_WITH_SIDE_EFFECT', 1]);
    assert.deepEqual(it.readBack.sideEffects, ['campaignDayBudget']);
    assert.match(it.detail, /these moved unasked: campaignDayBudget/);
});

test('--roi: the gates — 标准投 not built, the older modal\'s account, a 放量投放 plan, a 组合投放 plan, a target that is not an ROI — are STATE_CONFLICT with nothing written', async () => {
    const std = await run({ kind: 'standard', roi: '5', execute: true }, { kind: 'standard' });
    assert.deepEqual([std.it.outcome, std.st.writes.length, seq(std.h)], ['STATE_CONFLICT', 0, []]);
    assert.match(std.it.detail, /标准投 plan's bid edit is not built/);
    const old = await run({ roi: '5', execute: true }, { flags: { ...FLAGS_ON, [FLAGS.r2NewCustomer]: false } });
    assert.deepEqual([old.it.outcome, old.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(old.it.detail, /campaign\/update\/constraint_value/);
    const volume = await run({ roi: '5', execute: true }, { row: listRow({ biddingConstraint: 3 }) });
    assert.match(volume.it.detail, /智能出价/);
    const fusion = await run({ roi: '5', execute: true }, { row: listRow({ fusionAdType: 1 }) });
    assert.match(fusion.it.detail, /组合投放/);
    const order = await run({ roi: '5', execute: true }, { plan: r2Detail({ optimizeTarget: 4 }) });
    assert.match(order.it.detail, /not an ROI-controlled target/);
    for (const x of [old, volume, fusion, order]) assert.equal(x.st.writes.length, 0);
});

// ════════ --end / --long-term / --name (标准投) ════════

test('--end (标准投): the plan\'s own start is sent unchanged, the end as typed; read back from baseConfig', async () => {
    const { it, st, out, h } = await run({ kind: 'standard', end: '2027-01-31', execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual(seq(h), ['POST campaign/list', 'GET ad/detail', 'POST campaign/update/time-type', 'GET ad/detail']);
    assert.equal(h.seen[2].rawBody, `{"campaignList":[{"id":${ID},"startTime":"2026-10-01","expireTime":"2027-01-31"}]}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['startTime', 'expireTime']);
    assert.deepEqual(it.state.dates, { before: { startTime: '2026-10-01', expireTime: '2026-12-31' }, after: { startTime: '2026-10-01', expireTime: '2027-01-31' } });
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --kind standard --end 2026-12-31 --execute`);
    assert.equal(it.recheck, undefined);
});

test('--long-term (标准投): the sentinel 2919-01-01 is sent and read back as 长期; from long-term back to a date; the same → NO_CHANGE_NEEDED', async () => {
    const { it, h } = await run({ kind: 'standard', 'long-term': true, execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.equal(h.seen[2].rawBody, `{"campaignList":[{"id":${ID},"startTime":"2026-10-01","expireTime":"2919-01-01"}]}`);
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.match(it.state.notes[0], /keeps spending/);
    const back = await run({ kind: 'standard', end: '2026-11-30', execute: true }, { kind: 'standard', plan: stdConfig({ expireTime: '2919-01-01' }), row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.equal(back.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(back.it.undo, `xhs campaign-edit --campaign-id ${ID} --kind standard --long-term --execute`);
    const same = await run({ kind: 'standard', 'long-term': true, execute: true }, { kind: 'standard', plan: stdConfig({ expireTime: '2919-01-01' }), row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('--end / --name on a 简单投 plan: the page has no such edit → STATE_CONFLICT and not even a read (the rule is the kind\'s)', async () => {
    const date = await run({ end: '2027-01-31', execute: true }, {});
    assert.deepEqual([date.it.outcome, date.st.writes.length, seq(date.h), date.out.exitCode], ['STATE_CONFLICT', 0, [], 1]);
    assert.match(date.it.detail, /nothing was sent: the 简单投 page has no way to change the delivery dates/);
    const name = await run({ name: 'x', execute: true }, {});
    assert.deepEqual([name.it.outcome, name.st.writes.length, seq(name.h)], ['STATE_CONFLICT', 0, []]);
    assert.match(name.it.detail, /no rename/);
});

test('--end: a plan in 组合投放, an end before the plan\'s start, and a start that is not a date stop the run (nothing written)', async () => {
    const fusion = await run({ kind: 'standard', end: '2027-01-31', execute: true }, { kind: 'standard', plan: stdConfig({ fusionAdType: 1 }), row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual([fusion.it.outcome, fusion.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(fusion.it.detail, /组合投放/);
    const before = await run({ kind: 'standard', end: '2026-10-09', execute: true }, { kind: 'standard', plan: stdConfig({ startTime: '2026-10-20' }), row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.equal(before.it.outcome, 'STATE_CONFLICT');
    assert.match(before.it.detail, /before the plan's start 2026-10-20/);
    const odd = await run({ kind: 'standard', end: '2027-01-31', execute: true }, { kind: 'standard', plan: stdConfig({ startTime: 'soon' }), row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual([odd.it.outcome, odd.st.writes.length], ['FAILED', 0]);
    assert.match(odd.it.detail, /startTime is not a date/);
});

test('--name (标准投): the name is sent as typed; the old name is only in the undo, never in the result\'s body of facts; only lengths and digests are reported', async () => {
    const { it, r, st, out, h } = await run({ kind: 'standard', name: '新名称', execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.equal(h.seen[2].rawBody, `{"campaignId":${ID},"campaignName":"新名称"}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, st.plan.campaignName], ['VERIFIED_SUCCESS', 0, 1, '新名称']);
    assert.deepEqual(it.readBack.matched, ['campaignNameDigest']);
    assert.deepEqual(it.state.name, { before: { length: 16 }, after: { length: 3 } });
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --kind standard --name "SECRET-PLAN-NAME" --execute`);
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, request, ...x }) => x) });
    assert.equal(shown.includes('SECRET-PLAN-NAME'), false, 'the old name is only in the undo');
    assert.equal(shown.includes('新名称'), false, 'nor is the new one in the facts (the request carries it as typed)');
    const same = await run({ kind: 'standard', name: 'SECRET-PLAN-NAME', execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('--name: a platform that keeps the old name reads back by digest, never by text → ACCEPTED_UNVERIFIED', async () => {
    const { it, r } = await run({ kind: 'standard', name: '新名称', execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }), write: 'ignore' });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), ['campaignNameDigest']);
    assert.match(it.readBack.mismatched[0].requested, /^[0-9a-f]{12}$/);
    assert.match(it.readBack.mismatched[0].observed, /^[0-9a-f]{12}$/);
    assert.equal(JSON.stringify(it.readBack).includes('SECRET'), false);
    assert.match(it.recheck, /xhs campaigns --kind standard --search 4000000001 --search-type id/);
    assert.equal(r.summary.overall, 'UNCERTAIN');
});

// ════════ --new-customer-roi / --new-customer off ════════

test('--new-customer-roi: the bid the page\'s form gives is sent with its ratio and read back; the same pair is no change; an unreachable ROI is refused with the nearest', async () => {
    const { it, st, out, h } = await run({ 'new-customer-roi': '2.8', execute: true }, {});
    assert.deepEqual(seq(h), ['POST campaign/list', 'POST r2/ad/detail', 'POST common/whitelist/userid', 'POST campaign/update/new_customer', 'POST r2/ad/detail']);
    assert.equal(h.seen[3].rawBody, `{"campaignList":[{"campaignId":${ID},"newCustomerFlag":1,"newCustomerConstraintValue":280,"newCustomerBidRatio":0.8}]}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio']);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --new-customer off --execute`);
    assert.match(it.state.notes[0], /plan's ROI is 3\.5: 20% lower is 2\.8/);
    const enabled = r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    const same = await run({ 'new-customer-roi': '2.8', execute: true }, { plan: enabled });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const change = await run({ 'new-customer-roi': '2.45', execute: true }, { plan: enabled });
    assert.equal(change.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(change.it.undo, `xhs campaign-edit --campaign-id ${ID} --new-customer-roi 2.80 --execute`);
    const odd = await run({ 'new-customer-roi': '2.81', execute: true }, {});
    assert.deepEqual([odd.it.outcome, odd.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(odd.it.detail, /no whole percent gives 2\.81 \(nearest: 2\.8, 2\.84\)/);
    const high = await run({ 'new-customer-roi': '3.6', execute: true }, {});
    assert.match(high.it.detail, /can only lower the plan's ROI/);
});

test('--new-customer off: a plan that has it on is switched off and read back; one that has not is no change; the account without the page\'s flag is refused', async () => {
    const enabled = r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    const { it, st, h } = await run({ 'new-customer': 'off', execute: true }, { plan: enabled });
    assert.equal(h.seen[3].rawBody, `{"campaignList":[{"campaignId":${ID},"newCustomerFlag":2}]}`);
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.deepEqual(it.readBack.matched, ['newCustomerFlag']);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --new-customer-roi 2.80 --execute`);
    // the platform clearing the bid and the ratio of a plan that is off is not a side effect: they belong to the switch
    const cleared = await run({ 'new-customer': 'off', execute: true }, { plan: enabled, write: (plan) => { plan.newCustomerFlag = 2; plan.newCustomerConstraintValue = null; plan.newCustomerBidRatio = null; } });
    assert.equal(cleared.it.outcome, 'VERIFIED_SUCCESS');
    const already = await run({ 'new-customer': 'off', execute: true }, {});
    assert.deepEqual([already.it.outcome, already.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const noFlag = await run({ 'new-customer': 'off', execute: true }, { plan: enabled, flags: { ...FLAGS_ON, [FLAGS.r2NewCustomer]: false } });
    assert.deepEqual([noFlag.it.outcome, noFlag.st.writes.length], ['STATE_CONFLICT', 0]);
    const std = await run({ kind: 'standard', 'new-customer': 'off', execute: true }, { kind: 'standard' });
    assert.deepEqual([std.it.outcome, std.st.writes.length, seq(std.h)], ['STATE_CONFLICT', 0, []]);
});

// ════════ --qcpx ════════

test('--qcpx (简单投): the flag and isFriendlySeller are read, one POST {qcpxFlag, campaignIdList}, the answer lists the campaign, the detail is read back', async () => {
    const { it, st, out, h } = await run({ qcpx: 'on', execute: true }, {});
    assert.deepEqual(seq(h), ['POST campaign/list', 'POST r2/ad/detail', 'POST common/whitelist/userid', 'GET user/info', 'POST campaign/update/qcpx', 'POST r2/ad/detail']);
    assert.deepEqual(h.seen[2].body, { checkNameList: ['wind_r2_qcpx'], type: 0 });
    assert.equal(h.seen[4].rawBody, `{"qcpxFlag":1,"campaignIdList":[${ID}]}`);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['qcpxFlag']);
    assert.equal(it.undo, `xhs campaign-edit --campaign-id ${ID} --qcpx off --execute`);
    assert.deepEqual(it.answer.dataKeys, ['campaignIdList']);
    assert.match(it.state.notes[0], /平台全额出资/);
    const off = await run({ qcpx: 'off', execute: true }, { plan: r2Detail({ qcpxFlag: 1 }) });
    assert.equal(off.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(off.h.seen[4].rawBody, `{"qcpxFlag":2,"campaignIdList":[${ID}]}`);
    const same = await run({ qcpx: 'off', execute: true }, {});
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('--qcpx (标准投) reads its own flag; the page\'s gates (flag, isFriendlySeller, a plan that supports it) are STATE_CONFLICT with nothing written', async () => {
    const std = await run({ kind: 'standard', qcpx: 'on', execute: true }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) });
    assert.equal(std.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(std.h.seen[2].body, { checkNameList: ['chengfeng_qcpx'], type: 0 });
    const noFlag = await run({ qcpx: 'on', execute: true }, { flags: { ...FLAGS_ON, [FLAGS.r2Qcpx]: false } });
    assert.deepEqual([noFlag.it.outcome, noFlag.st.writes.length, seq(noFlag.h).includes('GET user/info')], ['STATE_CONFLICT', 0, true]);
    assert.match(noFlag.it.detail, /wind_r2_qcpx is not on/);
    const stranger = await run({ qcpx: 'on', execute: true }, { friendly: false });
    assert.deepEqual([stranger.it.outcome, stranger.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(stranger.it.detail, /not a friendly seller/);
    const unsupported = await run({ qcpx: 'on', execute: true }, { plan: r2Detail({ qcpxFlag: 0 }) });
    assert.deepEqual([unsupported.it.outcome, unsupported.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(unsupported.it.detail, /qcpxFlag 0/);
});

test('--qcpx: an ok answer whose campaignIdList does not name the campaign is the platform\'s failure row: read back all the same — the state not reached is FAILED, reached is OBSERVED_DESIRED_STATE', async () => {
    const ignored = await run({ qcpx: 'on', execute: true }, { write: 'ignore' });
    assert.equal(ignored.it.outcome, 'FAILED');
    assert.match(ignored.it.detail, /refused the object: the campaign is not in the answer's campaignIdList.*the read-back shows the requested state was not reached/);
    assert.equal('undo' in ignored.it, false, 'nothing changed: no way back is offered');
    const applied = await run({ qcpx: 'on', execute: true }, { write: (plan) => { plan.qcpxFlag = 1; return { campaignIdList: [] }; } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(applied.it.detail, /the failure rows do not mean nothing changed/);
    assert.equal(applied.it.undo, `xhs campaign-edit --campaign-id ${ID} --qcpx off --execute`);
    assert.equal(applied.st.writes.length, 1);
});

// ════════ every field: one write, signed as 乘风, no personal data, never over HTTP ════════

const EXECUTE_CASES = [
    [{ budget: '350' }, {}], [{ budget: 'unlimited' }, {}], [{ roi: '5' }, {}], [{ kind: 'standard', end: '2027-01-31' }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) }],
    [{ kind: 'standard', name: '新名称' }, { kind: 'standard', row: listRow({ originCampaignDayBudget: 50000 }) }], [{ 'new-customer-roi': '2.8' }, {}], [{ 'new-customer': 'off' }, { plan: r2Detail({ newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 }) }],
    [{ qcpx: 'on' }, {}],
];

test('every request of every field is made as ads-cf (the application of the page), exactly one of them is a write, and every read is a registered read', async () => {
    for (const [opts, cfg] of EXECUTE_CASES) {
        const p = platform(cfg);
        const h = harness(p.handler);
        const apps = [];
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
            return t;
        };
        const out = await cmd.run({ 'campaign-id': String(ID), ...opts, execute: true }, h.ctx);
        const tag = JSON.stringify(opts);
        assert.equal(out.result.items[0].outcome, 'VERIFIED_SUCCESS', tag);
        assert.ok(apps.length >= 4, tag);
        assert.deepEqual([...new Set(apps)], ['ads-cf'], tag);
        assert.equal(p.st.writes.length, 1, `${tag}: one write`);
        for (const s of h.seen) {
            if (!Object.values(W).includes(s.pathname)) assert.equal(isReadRequest(s.method, s.pathname, s.rawBody, s.search), true, `${tag}: ${s.method} ${s.pathname} is a registered read`);
        }
    }
});

/** The registered write a case of EXECUTE_CASES is (one field per run). */
const writeOfCase = (o) => {
    if (o.budget !== undefined) return WRITE_OF.budget;
    if (o.roi !== undefined) return WRITE_OF.roi;
    if (o.end !== undefined || o['long-term']) return WRITE_OF['time-type'];
    if (o.name !== undefined) return WRITE_OF.name;
    if (o['new-customer'] !== undefined || o['new-customer-roi'] !== undefined) return WRITE_OF['new-customer'];
    return WRITE_OF.qcpx;
};

test('direct HTTP is closed for a write the registry has no http record for, from the flag or from XHS_TRANSPORT: refused before anything is announced, read or sent (the new-customer and qcpx edits)', async () => {
    for (const [opts] of EXECUTE_CASES.filter(([o]) => !HTTP_ACCEPTED.includes(writeOfCase(o)))) {
        for (const [extra, env] of [[{ transport: 'http' }, {}], [{ transport: 'http', 'session-file': '/nonexistent/session.json' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ transport: 'bogus' }, {}], [{ 'http-acceptance': true }, {}]]) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = env;
            await assert.rejects(() => cmd.run({ 'campaign-id': String(ID), ...opts, ...extra, execute: true }, h.ctx), usage, JSON.stringify([opts, extra, env]));
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('the four edits accepted over HTTP (budget, ROI, end date / long term, name) go over it on request and say so; a flag without the HTTP transport, or a transport that is neither, is still refused before anything is read or sent', async () => {
    const accepted = EXECUTE_CASES.filter(([o]) => HTTP_ACCEPTED.includes(writeOfCase(o)));
    assert.deepEqual([...new Set(accepted.map(([o]) => writeOfCase(o)))].sort(), [...HTTP_ACCEPTED].sort());
    for (const [opts, cfg] of accepted) {
        const tag = JSON.stringify(opts);
        for (const [extra, env] of [[{ transport: 'http', 'session-file': '/unused' }, {}], [{ 'session-file': '/unused' }, { XHS_TRANSPORT: 'http' }]]) {
            const p = platform(cfg);
            const h = harness(p.handler);
            h.ctx.env = env;
            const out = await cmd.run({ 'campaign-id': String(ID), ...opts, ...extra, execute: true }, h.ctx);
            assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome, p.st.writes.length], ['http', false, 'VERIFIED_SUCCESS', 1], tag);
            assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] ad\.campaign\.[a-z_.]+ is recorded as accepted over HTTP/.test(n)), tag);
        }
        for (const [extra, env] of [[{ transport: 'bogus' }, {}], [{ 'http-acceptance': true }, {}]]) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = env;
            await assert.rejects(() => cmd.run({ 'campaign-id': String(ID), ...opts, ...extra, execute: true }, h.ctx), usage, JSON.stringify([opts, extra]));
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('direct HTTP opens for a write without a record only as its ACCEPTANCE run (--transport http --http-acceptance, an md5 app): the command goes on, says so, and the result records it (the new-customer and qcpx edits are the ones without a record)', async () => {
    const open = WRITE_IDS.filter((x) => !HTTP_ACCEPTED.includes(x));
    assert.deepEqual(open, ['ad.campaign.new_customer.set', 'ad.campaign.qcpx.set']);
    for (const w of open) assert.equal(writeEntry(w).http, undefined, w);
    for (const [opts, cfg] of EXECUTE_CASES.filter(([o]) => open.includes(writeOfCase(o)))) {
        const tag = JSON.stringify(opts);
        const p = platform(cfg);
        const h = harness(p.handler);
        const out = await cmd.run({ 'campaign-id': String(ID), ...opts, execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, h.ctx);
        assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun], ['http', true], tag);
        assert.ok(h.notes.some((n) => new RegExp(`^\\[HTTP-WRITE\\] the ACCEPTANCE run of ${writeOfCase(opts).replace(/\./g, '\\.')} over direct HTTP`).test(n)), tag);
    }
    // the bid edit was accepted on 2026-10-16 (F61): the same flag on it is no longer an acceptance run
    const p = platform({});
    const h = harness(p.handler);
    const out = await cmd.run({ 'campaign-id': String(ID), roi: '5', execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, h.ctx);
    assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome], ['http', false, 'VERIFIED_SUCCESS']);
    assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] ad\.campaign\.bid\.set is recorded as accepted over HTTP/.test(n)));
});

test('the result carries no personal or account data: the list row\'s name, the user\'s id and token and phone never appear; only lengths, digests, flags and numbers do', async () => {
    for (const [opts, cfg] of [...EXECUTE_CASES, [{ qcpx: 'on' }, { friendly: false }], [{ budget: '350' }, { write: 'ignore' }]]) {
        const { r } = await run({ ...opts, execute: true }, cfg);
        const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, request, ...x }) => x) });
        for (const secret of ['SECRET-PLAN-NAME', 'SECRET-USER-ID', 'SECRET-TOKEN', 'SECRET-PHONE', 'spu-001']) assert.equal(shown.includes(secret), false, `${JSON.stringify(opts)}: ${secret}`);
    }
});

test('an unknown --site is a usage error even when it is the empty text (it is not silently the default)', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'campaign-id': String(ID), budget: '350', site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'campaign-id': String(ID), budget: '350', site: 'nowhere' }, h.ctx), usage);
    assert.equal((await cmd.run({ 'campaign-id': String(ID), budget: '350', site: 'ark' }, h.ctx)).result.site, 'ark');
});

test('usage is checked before anything is read or sent: one field, a real id, a kind, the page\'s bounds', async () => {
    const bad = [
        {}, { 'campaign-id': '' }, { 'campaign-id': 'abc', budget: '350' }, { budget: '350', kind: 'store' }, { budget: '350', roi: '3.5' }, { budget: '299' }, { budget: '1000000' }, { budget: '350.123' },
        { roi: '0.09' }, { roi: '100.1' }, { name: '' }, { name: 'x'.repeat(51), kind: 'standard' }, { end: 'soon', kind: 'standard' }, { end: '2026-10-07', kind: 'standard' }, { end: '2027-01-31', 'long-term': true },
        { qcpx: 'maybe' }, { 'new-customer': 'on' }, { 'new-customer-roi': '2.8', 'new-customer': 'off' }, { 'new-customer-roi': '0' },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'campaign-id': String(ID), ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; a preview needs no browser; --execute over http is refused before the browser; the command and its units are listed', async () => {
    const chrome = await fakeChrome();
    try {
        const env = { XHS_CDP_ENDPOINT: chrome.endpoint };
        for (const argv of [['campaign-edit'], ['campaign-edit', '--campaign-id', String(ID)], ['campaign-edit', '--campaign-id', String(ID), '--budget', '350', '--roi', '3.5'], ['campaign-edit', '--budget', '350'],
            ['campaign-edit', '--campaign-id', String(ID), '--budget', '299'], ['campaign-edit', '--campaign-id', String(ID), '--kind', 'x', '--budget', '350'], ['campaign-edit', '--campaign-id', String(ID), '--nope']]) {
            assert.equal((await cli(argv, env)).code, 2, argv.join(' '));
        }
        const pre = await cli(['campaign-edit', '--campaign-id', String(ID), '--budget', '350'], env);
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { budgetList: [{ campaignId: ID, campaignDayBudget: 35000, limitDayBudget: 1 }] });
        // the new-customer edit is not among the four edits accepted over HTTP (the bid is, since F61): its --execute over http is refused before the browser
        const http = await cli(['campaign-edit', '--campaign-id', String(ID), '--new-customer', 'off', '--execute', '--transport', 'http'], env);
        assert.equal(http.code, 2);
        assert.match(http.stderr, /cannot go over direct HTTP/);
        const viaEnv = await cli(['campaign-edit', '--campaign-id', String(ID), '--new-customer', 'off', '--execute'], { ...env, XHS_TRANSPORT: 'http' });
        assert.equal(viaEnv.code, 2);
        assert.equal(chrome.count(), 0, 'no browser connection for any of these');
        assert.match((await cli(['--help'], {})).stdout, /\n  campaign-edit /);
        const help = (await cli(['campaign-edit', '--help'], {})).stdout;
        assert.match(help, /--budget <元\|unlimited>/);
        assert.match(help, /30000/);
        assert.match(help, /Not built:/);
    } finally { await chrome.close(); }
});

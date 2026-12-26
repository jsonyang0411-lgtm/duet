import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READBACK, buildR2CreateBody, observedFromDetail, readBackPlan, timeTypeFromExpire, times100, todayInShanghai } from '../src/ad/r2.mjs';

const TODAY = '2026-09-28';

test('the create body follows the page: fields, order, ×100 money and ROI', () => {
    const body = buildR2CreateBody({ spuIds: ['s1'], roi: '3.5', budget: '300' }, { today: TODAY });
    assert.deepEqual(Object.keys(body), ['marketingTarget', 'optimizeTarget', 'ecomBizSpuIds', 'limitDayBudget', 'campaignDayBudget',
        'constraintValue', 'startTime', 'expireTime', 'photoFillInfo', 'excludeNoteIds', 'timeType', 'qcpxFlag', 'enableManualSelectNote', 'aigcMaterialList']);
    assert.equal(body.marketingTarget, 3);
    assert.equal(body.optimizeTarget, 83);
    assert.equal(body.limitDayBudget, 1);
    assert.equal(body.campaignDayBudget, 30000);
    assert.equal(body.constraintValue, 350);
    assert.equal(body.startTime, TODAY);
    assert.equal(body.expireTime, '');
    assert.equal(body.timeType, 0);
    assert.equal(body.qcpxFlag, 1);
});

test('an unlimited budget sends limitDayBudget 0 and no campaignDayBudget', () => {
    const body = buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: 'unlimited' }, { today: TODAY });
    assert.equal(body.limitDayBudget, 0);
    assert.equal('campaignDayBudget' in body, false);
});

test('×100 is exact and refuses a third decimal instead of rounding', () => {
    assert.equal(times100('roi', '3.3'), 330);
    assert.equal(times100('roi', '1.15'), 115);
    assert.equal(times100('budget', '0.1'), 10);
    assert.throws(() => times100('roi', '3.555'), /at most two decimals/);
    assert.throws(() => times100('roi', '0'), /greater than 0/);
    assert.throws(() => times100('roi', '-1'), /positive number/);
});

test('an end date switches to 自定义; bad dates are refused', () => {
    const body = buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '100', start: '2026-10-01', end: '2026-10-31' }, { today: TODAY });
    assert.equal(body.timeType, 1);
    assert.equal(body.expireTime, '2026-10-31');
    assert.throws(() => buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '100', start: '2026-10-05', end: '2026-10-01' }), /before --start/);
    assert.throws(() => buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '100', start: '10/01' }), /YYYY-MM-DD/);
    assert.throws(() => buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '100', start: '2026-09-01', end: '2026-09-31' }), /real calendar day/);
});

test('required inputs are required', () => {
    assert.throws(() => buildR2CreateBody({ roi: '2', budget: '1' }), /--spu-id/);
    assert.throws(() => buildR2CreateBody({ spuIds: ['a'], budget: '1' }), /--roi/);
    assert.throws(() => buildR2CreateBody({ spuIds: ['a'], roi: '2' }), /--budget/);
    assert.throws(() => buildR2CreateBody({ spuIds: ['a', 'a'], roi: '2', budget: '1' }), /same SPU twice/);
    assert.throws(() => buildR2CreateBody({ promote: 'live', roi: '2', budget: '1' }), /--live-user-id/);
});

test('live promotion uses 8 / 84 and the live user id', () => {
    const body = buildR2CreateBody({ promote: 'live', liveUserId: 'u1', roi: '2', budget: '1' }, { today: TODAY });
    assert.equal(body.marketingTarget, 8);
    assert.equal(body.optimizeTarget, 84);
    assert.equal(body.liveUserId, 'u1');
    assert.deepEqual(body.ecomBizSpuIds, []);
});

test('新客快投 is sent only when asked, and the ratio needs the ROI', () => {
    const body = buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '1', newCustomerRoi: '1.5', newCustomerRatio: 20 }, { today: TODAY });
    assert.equal(body.newCustomerFlag, 1);
    assert.equal(body.newCustomerConstraintValue, 150);
    assert.equal(body.newCustomerBidRatio, 20);
    assert.throws(() => buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '1', newCustomerRatio: 20 }), /needs --new-customer-roi/);
});

test('every body key is either compared or reported as not verifiable — none drops out', () => {
    const variants = [
        buildR2CreateBody({ spuIds: ['s1'], roi: '3.5', budget: '300' }, { today: TODAY }),
        buildR2CreateBody({ spuIds: ['s1', 's2'], roi: '3.5', budget: 'unlimited', end: '2026-12-31', excludeNoteIds: ['n1'] }, { today: TODAY }),
        buildR2CreateBody({ promote: 'live', liveUserId: 'u1', roi: '2', budget: '1', newCustomerRoi: '1.5', newCustomerRatio: 20 }, { today: TODAY }),
        buildR2CreateBody({ spuIds: ['s1'], roi: '2', budget: '1', materialSetting: [{ ecomBizSpuId: 's1', noteSetting: [] }],
            extra: { promotionTargetMode: 1, somethingNew: true, aigcMaterialList: [{ id: 1 }] } }, { today: TODAY }),
    ];
    for (const body of variants) {
        const { requested, unverifiable } = readBackPlan(body);
        const covered = [...Object.keys(requested), ...unverifiable.map((u) => u.field)].sort();
        assert.deepEqual(covered, Object.keys(body).sort());
        assert.equal(Object.keys(requested).some((k) => unverifiable.some((u) => u.field === k)), false, 'a key is in one list only');
    }
});

test('fields with no read-back are named, with a reason', () => {
    const body = buildR2CreateBody({ spuIds: ['s1', 's2'], roi: '2', budget: '1', materialSetting: [],
        extra: { somethingNew: 1, aigcMaterialList: [{ id: 1 }] } }, { today: TODAY });
    const { unverifiable } = readBackPlan(body);
    const fields = unverifiable.map((u) => u.field).sort();
    assert.deepEqual(fields, ['aigcMaterialList', 'ecomBizSpuIds', 'r2MaterialSetting', 'somethingNew']);
    assert.match(unverifiable.find((u) => u.field === 'somethingNew').reason, /no read-back mapping/);
    assert.match(unverifiable.find((u) => u.field === 'ecomBizSpuIds').reason, /2 SPUs were sent/);
    assert.equal(READBACK.promotionTargetMode !== undefined, true, 'a known field set through --extra is still compared');
});

test('long-term is judged by the page rule: a date after 2050-12-31', () => {
    assert.equal(timeTypeFromExpire('2919-01-01'), 0);
    assert.equal(timeTypeFromExpire('2050-12-31'), 1);
    assert.equal(timeTypeFromExpire('2026-12-31 23:59:59'), 1);
    assert.equal(timeTypeFromExpire(''), undefined, 'an empty date is not evidence of either');
    assert.equal(timeTypeFromExpire(undefined), undefined);
});

test('a full read-back yields observed values equal to the requested ones', () => {
    const body = buildR2CreateBody({ spuIds: ['s1'], roi: '3.5', budget: '300', excludeNoteIds: ['n2', 'n1'] }, { today: TODAY });
    const { requested } = readBackPlan(body);
    const detail = { marketingTarget: 3, optimizeTarget: 83, ecomBizSpuId: 's1', limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350,
        startTime: `${TODAY} 00:00:00`, expireTime: '2919-01-01', photoFillInfo: [], excludeNoteIds: ['n1', 'n2'], qcpxFlag: 1, enableManualSelectNote: false, aigcMaterialList: [] };
    const { observed } = observedFromDetail(detail, requested);
    assert.deepEqual(observed, requested);
    assert.equal(observedFromDetail(undefined, requested).observed, null);
});

test('today is taken in Beijing time', () => {
    assert.equal(todayInShanghai(new Date('2026-09-28T17:00:00Z')), '2026-09-29');
    assert.equal(todayInShanghai(new Date('2026-09-28T15:59:00Z')), '2026-09-28');
});

import { materialSettingFromNotes, recommendNotesBody } from '../src/ad/r2.mjs';
import { usesRecommended } from '../src/commands/trial-notes.mjs';

test('the recommendation request is the page\'s: bizType 10, 托管, 通投, 笔记 for goods', () => {
    assert.deepEqual(recommendNotesBody({ spuIds: ['s1'], excludeNoteIds: ['n9'] }), {
        bizType: 10, ecomSpuIds: ['s1'], excludeNoteIds: ['n9'], marketingTarget: 3, optimizeTarget: 83, promotionTarget: 1, deliveryMode: 1, placement: 4,
    });
    const live = recommendNotesBody({ promote: 'live', liveUserId: 'u1' });
    assert.deepEqual(live.liveUserIds, ['u1']);
    assert.equal(live.promotionTarget, 18);
});

test('r2MaterialSetting groups recommended notes per SPU, leaves out excluded ones, keeps empty SPUs', () => {
    const notes = [
        { noteId: 'a', noteSourceType: 1, noteType: 1, recoSpuIds: ['s1', 's2'] },
        { noteId: 'b', noteSourceType: 2, noteType: 2, recoSpuIds: ['s1'] },
        { noteId: 'x', noteSourceType: 1, noteType: 1, recoSpuIds: ['s1'] },
    ];
    const setting = materialSettingFromNotes({ spuIds: ['s1', 's2', 's3'], notes, excludeNoteIds: ['x'] });
    assert.deepEqual(setting, [
        { ecomBizSpuId: 's1', noteSetting: [{ noteId: 'a', noteSourceType: 1, noteRecType: 10, noteType: 1 }, { noteId: 'b', noteSourceType: 2, noteRecType: 10, noteType: 2 }] },
        { ecomBizSpuId: 's2', noteSetting: [{ noteId: 'a', noteSourceType: 1, noteRecType: 10, noteType: 1 }] },
        { ecomBizSpuId: 's3', noteSetting: [] },
    ]);
    assert.deepEqual(materialSettingFromNotes({ spuIds: ['s1'], notes, useRecommended: false }), [{ ecomBizSpuId: 's1', noteSetting: [] }]);
    assert.equal(materialSettingFromNotes({ promote: 'live', notes }).length, 1);
});

test('the page uses recommendations unless arkad_r2_ube, or 白盒 on both subtask whitelists', () => {
    assert.equal(usesRecommended({}), true);
    assert.equal(usesRecommended({ arkad_r2_ube: true }), false);
    assert.equal(usesRecommended({ arkad_r2_subtask_promotion_func_whitelist: true, arkad_r2_support_close_promotion_whitelist: true }, 0), false);
    assert.equal(usesRecommended({ arkad_r2_subtask_promotion_func_whitelist: true, arkad_r2_support_close_promotion_whitelist: true }, 1), true);
});

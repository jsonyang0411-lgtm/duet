// `coupon-edit` (the 券管理 list's 编辑 form) against a simulated platform. The page saves the WHOLE form: these tests hold the rebuild of the form from the template row, the page's locks and
// validators, the body (keys and order), the "nothing changes that was not asked" rule, and every outcome. Every id and value is invented; the page rules are the page code's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    AUTO_FLOOR_CHANNELS, CHANNEL, CHANNEL_LABEL, CLAIM_TYPE, CREATE_CHANNELS, DISCOUNT_TYPE, DISTRIBUTION, EDIT_CHANNELS, END_BLOCKED_WORDS, END_HIDDEN_CHANNELS, MAX_ITEMS, MAX_NAME_UNITS,
    MAX_NAME_UNITS_LIVE, MAX_YUAN, MEMBER, MEMBER_OPTIONS, PER_USER_ONE_CHANNELS, STATUS_WORDS, USE_TIME_TYPE, PAGE_EDIT_CHANNELS, SCOPE, STATUS, STOCK_TYPE, USE_TYPE, activityNameProblems, applyChanges, askedTerms, autoFloorProblem,
    buildCouponBody, claimTimeProblems, couponEditProblem, discountProblems, editChangesFromOptions, editGate, editUndo, expirationAllowed, exposureOf, floorProblems, formProblems,
    lowDiscountRatio, memberProblems, needsLowDiscountConfirm, normalizeForm, observedTerms, openEditForm, planEdit, readAutoFloor, readChannelCatalog, readNewcomerMinDiscount,
    readNewcomerOverlap, readTemplateRow, couponEndProblem, requestedTerms, rowToForm, stockProblems, termsOfBody, untouchedChanges, useTimeProblems, addYears, beijingDayStartTs, beijingText, yuanText, bypassFlagIn,
    statusWord,
} from '../src/ark/coupon-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/coupon-edit.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { mismatch, usage } from './support/http-harness.mjs';
import { CATALOG, NOW_TS, OTHER_ID, TID, couponHarness, couponPlatform, row, runCoupon, seq, ts } from './support/coupon-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true && e.exitCode === 2;
const parse = (over) => readTemplateRow(row(over));
const START = ts('2026-10-10 00:00:00');
const END = START + 30 * 86400;
const ongoing = (over = {}) => row({ ...over, basic_info: { display_status: 2, ...(over.basic_info ?? {}) } });
const row48 = (over = {}) => row({
    ...over, basic_info: { promotion_channel: 48, ...(over.basic_info ?? {}) },
    discount_info: { threshold_amount_fen: 0, discount_amount_fen: 500, ...(over.discount_info ?? {}) }, claim_limit: { claim_member_limit_type: 5, ...(over.claim_limit ?? {}) }, use_limit: { use_member_limit_type: 5 },
});
const row39 = (over = {}) => row({
    ...over, basic_info: { promotion_channel: 39, use_time_config: { use_time_type: 2, valid_seconds_after_claim: 259200 }, ...(over.basic_info ?? {}) },
    discount_info: { discount_type: 1, threshold_amount_fen: 5000, discount_amount_fen: 0, discount_rate: 850, max_discount_amount_fen: 2000, ...(over.discount_info ?? {}) }, claim_limit: { claim_member_limit_type: 1 },
});
const crowd = (ch) => row({ basic_info: { promotion_channel: ch }, defined_extra_info: { crowd_infos: [{ crowd_id: 'crowd-123456' }] } });
const run = (opts, cfg) => runCoupon(cmd, { 'template-id': TID, ...opts }, cfg);

// ════════ the form rebuild (the page's v / d / g) ════════

test('rowToForm: a store-wide 1001 row opens as the page opens it — channel, scope, window, 同领取时间, a 满100减10 in yuan, stock and limits as {type, amount}, the switches', () => {
    assert.deepEqual(rowToForm(parse({})), {
        channel: 1001, couponType: SCOPE.STORE, distributionType: 1, activityName: 'xhs-test 满100减10',
        claim: { startTs: START, endTs: END }, use: { type: USE_TYPE.SAME_AS_CLAIM, relativeDays: undefined },
        discount: { type: 0, moneys: [{ threshold: 100, discount: 10 }], rates: [] },
        amount: { stockType: STOCK_TYPE.UNLIMITED, totalStock: { type: true, amount: 1000 }, perUserTotal: { type: true, amount: 1 }, perUserDay: { type: false, amount: undefined } },
        expiration: { autoRenewal: false, autoRemindOpen: true }, memberLimit: undefined, directedCrowd: undefined, itemLimit: undefined,
    });
});

test('rowToForm: unlimited reads as {type: false}, a daily stock as the DAILY stock type, and a 折扣券 as percent / 元 (千分比 ÷ 10, 分 ÷ 100)', () => {
    const f = rowToForm(parse({ claim_limit: { claim_amount_info: { total_stock: -1, user_claim_total_amount: -1, user_has_valid_coupon_amount: 1, day_stock: 50 } } }));
    assert.deepEqual([f.amount.stockType, f.amount.dayStock, f.amount.totalStock, f.amount.perUserTotal], [STOCK_TYPE.DAILY, 50, { type: false, amount: undefined }, { type: false, amount: undefined }]);
    const d = rowToForm(parse(row39()));
    assert.deepEqual(d.discount, { type: 1, moneys: [], rates: [{ threshold: 50, discount: 85, maxDiscount: 20 }] });
    assert.deepEqual(d.use, { type: USE_TYPE.RELATIVE_DAYS, relativeDays: 3 });
    assert.equal(d.memberLimit, 1);
});

test('rowToForm: scope from the product markers (a GOODS template has an item), a 任务发放 template (13) is channel 11 in the form, a live template with 长期 is LongTerm, 48 keeps its member type, 42 / 100 their crowd', () => {
    assert.equal(rowToForm(parse({ use_limit: { product_use_limit: { item_id: 'item-1' } } })).couponType, SCOPE.GOODS);
    // the page tests truthiness: an empty list (truthy) of task ids is a GOODS marker too, an empty text is not
    assert.equal(rowToForm(parse({ use_limit: { product_use_limit: { allowed_item_task_ids: [] } } })).couponType, SCOPE.GOODS);
    assert.equal(rowToForm(parse({ use_limit: { product_use_limit: { item_id: '' } } })).couponType, SCOPE.STORE);
    const live = rowToForm(parse({ basic_info: { promotion_channel: 13, long_time_valid: true } }));
    assert.deepEqual([live.channel, live.distributionType, live.claim.type], [11, 2, 1]);
    const auto = rowToForm(parse({ basic_info: { promotion_channel: 11 } }));
    assert.deepEqual([auto.channel, auto.distributionType, auto.claim.type], [11, 1, 2]);
    assert.equal(rowToForm(parse(row48())).memberLimit, 5);
    assert.equal(rowToForm(parse(crowd(42))).directedCrowd, 'crowd-123456');
    assert.equal(rowToForm(parse({ basic_info: { promotion_channel: 20 }, use_limit: { exclude_channel: true } })).couponType, SCOPE.STORE_EXCLUDE_CHANNEL);
});

test('rowToForm is strict: a field the page reads and the row lacks is a SCHEMA_MISMATCH, never a default; so are a window of 0, a stage stock and a discount type that is neither 0 nor 1', () => {
    const lacking = (path) => {
        const r = row();
        const parts = path.split('.');
        let o = r;
        for (const k of parts.slice(0, -1)) o = o[k];
        delete o[parts.at(-1)];
        return r;
    };
    for (const path of ['basic_info.display_status', 'basic_info.promotion_channel', 'basic_info.activity_name', 'basic_info.long_time_valid', 'basic_info.auto_renew_open', 'basic_info.auto_remind_open',
        'basic_info.claim_time_config', 'basic_info.use_time_config', 'discount_info.discount_type', 'discount_info.threshold_amount_fen', 'discount_info.discount_amount_fen',
        'claim_limit.claim_amount_info.total_stock', 'claim_limit.claim_amount_info.user_claim_total_amount', 'claim_limit.claim_amount_info.user_claim_day_amount',
        'claim_limit.claim_amount_info.user_has_valid_coupon_amount']) {
        assert.throws(() => rowToForm(readTemplateRow(lacking(path))), mismatch, path);
    }
    assert.throws(() => rowToForm(parse({ basic_info: { claim_time_config: { claim_end_ts_second: 0 } } })), /no claim window/);
    assert.throws(() => rowToForm(parse({ claim_limit: { claim_amount_info: { stage_release_stocks: [{ a: 1 }] } } })), /stage_release_stocks/);
    assert.throws(() => rowToForm(parse({ discount_info: { discount_type: 2 } })), /neither 0/);
    assert.throws(() => rowToForm(parse({ basic_info: { use_time_config: { use_time_type: 3 } } })), /neither 1/);
    const noSeconds = row({ basic_info: { use_time_config: { use_time_type: 2 } } });
    delete noSeconds.basic_info.use_time_config.valid_seconds_after_claim;
    assert.throws(() => rowToForm(readTemplateRow(noSeconds)), /valid_seconds_after_claim/);
    const noMember = row48();
    delete noMember.claim_limit.claim_member_limit_type;
    assert.throws(() => rowToForm(readTemplateRow(noMember)), /claim_member_limit_type/);
    // an empty list of stages is "none", not a stage form
    assert.doesNotThrow(() => rowToForm(parse({ claim_limit: { claim_amount_info: { stage_release_stocks: [] } } })));
});

test('normalizeForm: the page\'s reactions — 粉丝券 / 新客券 / 店播新人券 are 1 per person; 自动续期 stays only for a window of 720 hours, 到期提醒 for 48 and a template that is waiting or ongoing', () => {
    const base = rowToForm(parse({ basic_info: { auto_renew_open: true, auto_remind_open: true } }));
    assert.deepEqual(base.expiration, { autoRenewal: true, autoRemindOpen: true }, '720 hours exactly keeps it');
    const short = normalizeForm({ ...base, claim: { startTs: START, endTs: START + 719 * 3600 + 3599 } });
    assert.deepEqual(short.expiration, { autoRenewal: false, autoRemindOpen: true });
    const tiny = normalizeForm({ ...base, claim: { startTs: START, endTs: START + 47 * 3600 } });
    assert.deepEqual(tiny.expiration, { autoRenewal: false, autoRemindOpen: false });
    const ended = normalizeForm(base, { status: STATUS.FINISHED });
    assert.deepEqual(ended.expiration, { autoRenewal: true, autoRemindOpen: false }, 'an ended template has no reminder');
    for (const ch of [20, 48, 67]) assert.deepEqual(normalizeForm({ ...base, channel: ch, amount: { ...base.amount, perUserTotal: { type: false, amount: undefined } } }).amount.perUserTotal, { type: true, amount: 1 }, String(ch));
    assert.deepEqual(normalizeForm({ ...base, amount: { ...base.amount, perUserTotal: { type: false } } }).amount.perUserTotal, { type: false }, '1001 keeps what it has');
    // a live template's 长期 window is unbounded
    const live = rowToForm(parse({ basic_info: { promotion_channel: 11, long_time_valid: true, auto_renew_open: true, claim_time_config: { claim_end_ts_second: START + 3600 } } }));
    assert.equal(live.expiration.autoRenewal, true);
    assert.deepEqual(expirationAllowed(rowToForm(parse({})), {}), { autoRenewal: true, autoRemind: true, hours: 720 });
    assert.deepEqual(expirationAllowed(live, {}), { autoRenewal: true, autoRemind: true, hours: Infinity });
});

// ════════ the body ════════

const BODY_RENAMED = '{"essential_info":{"activity_name":"xhs-test 改名","promotion_channel":1001,"template_id":"c0ffee00c0ffee00c0ffee01"},"claim_time_config":{"claim_start_ts_second":1791561600,"claim_end_ts_second":1794153600},'
    + '"grads_discount":{"discount_type":0,"discount_moneys":[{"threshold_amount_fen":10000,"discount_amount_fen":1000}],"discount_rates":[]},'
    + '"use_time_config":{"use_time_type":1,"use_start_ts_second":1791561600,"use_end_ts_second":1794153600},"user_member_limit":{},'
    + '"amount_config":{"total_stock":1000,"user_claim_total_amount":1,"user_claim_day_amount":-1,"user_has_valid_coupon_amount":-1},'
    + '"advanced_config":{"auto_renewal":false,"auto_remind_open":true,"long_time_valid":false},"frontend_version":""}';

test('the edit body is the page\'s: the whole form, snake_case, in sY\'s order, template_id inside essential_info, frontend_version last and empty, no price_risk, no related_templates', () => {
    const p = parse({});
    const { form } = openEditForm(p, { activityName: 'xhs-test 改名' });
    const body = buildCouponBody(form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.equal(JSON.stringify(body), BODY_RENAMED);
    assert.equal(couponEditProblem(body), null);
    assert.equal('price_risk' in body || 'related_templates' in body, false);
    assert.throws(() => buildCouponBody(form, { kind: 'copy' }), /kind must be create or edit/);
});

test('buildCouponBody for the other forms of an edit: a 折扣券 sends discount_rates (percent × 10, 元 × 100), a relative use time sends days × 24 × 3600, a daily stock leads the amounts, 42 / 100 send their crowd, 48 sends both member types', () => {
    const d = buildCouponBody(openEditForm(parse(row39()), { totalStock: { type: true, amount: 5 } }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.deepEqual(d.grads_discount, { discount_type: 1, discount_moneys: [], discount_rates: [{ threshold_amount_fen: 5000, discount_rate: 850, max_discount_amount_fen: 2000 }] });
    assert.deepEqual(d.use_time_config, { use_time_type: 2, valid_seconds_after_claim: 259200 });
    assert.deepEqual(d.user_member_limit, { use_member_limit_type: 1, claim_member_limit_type: 1 });
    const daily = buildCouponBody(openEditForm(parse({ claim_limit: { claim_amount_info: { day_stock: 50 } } }), { activityName: 'x' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.deepEqual(Object.keys(daily.amount_config), ['day_stock', 'total_stock', 'user_claim_total_amount', 'user_claim_day_amount', 'user_has_valid_coupon_amount']);
    for (const ch of [42, 100]) {
        const b = buildCouponBody(openEditForm(parse(crowd(ch)), { activityName: 'x' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
        assert.deepEqual(b.user_limit, { crow_ids: ['crowd-123456'] }, String(ch));
        assert.equal(couponEditProblem(b), null);
    }
    const n = buildCouponBody(openEditForm(parse(row48()), { activityName: 'x' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.deepEqual(n.user_member_limit, { use_member_limit_type: 5, claim_member_limit_type: 5 });
    // 任务发放: the form's channel 11 with the manual task goes out as 13, and 长期 as long_time_valid
    const live = buildCouponBody(openEditForm(parse({ basic_info: { promotion_channel: 13, long_time_valid: true } }), { activityName: 'x' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.deepEqual([live.essential_info.promotion_channel, live.advanced_config.long_time_valid], [13, true]);
});

test('every channel the tool edits builds a body its own registry check accepts (the builder and the guard cannot drift apart)', () => {
    const rows = { 1001: parse({}), 11: parse({ basic_info: { promotion_channel: 11 } }), 13: parse({ basic_info: { promotion_channel: 13, long_time_valid: true } }), 48: parse(row48()), 42: parse(crowd(42)),
        100: parse(crowd(100)), 39: parse(row39()), 67: parse({ basic_info: { promotion_channel: 67 } }), 25: parse({ basic_info: { promotion_channel: 25 } }),
        69: parse({ basic_info: { promotion_channel: 69 } }), 26: parse({ basic_info: { promotion_channel: 26 } }) };
    assert.deepEqual(Object.keys(rows).map(Number).sort((a, b) => a - b), [...EDIT_CHANNELS].sort((a, b) => a - b));
    for (const [ch, p] of Object.entries(rows)) {
        const b = buildCouponBody(openEditForm(p, { activityName: 'xhs-test' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
        assert.equal(couponEditProblem(b), null, ch);
    }
    assert.equal(PAGE_EDIT_CHANNELS.length, 12);
    assert.deepEqual(PAGE_EDIT_CHANNELS.filter((c) => !EDIT_CHANNELS.includes(c)), [20]);
});

test('termsOfBody / observedTerms are the same names for what a body asks and what a row shows; a member limit of {} asks for nothing', () => {
    const p = parse({});
    const { form } = openEditForm(p, { activityName: 'x' });
    const body = buildCouponBody(form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    const asked = termsOfBody(body);
    assert.equal('claim_member_limit_type' in asked, false);
    const shown = observedTerms(p);
    for (const [k, v] of Object.entries(asked)) if (k !== 'activity_name') assert.deepEqual(shown[k], v, k);
    assert.deepEqual(requestedTerms(body, { templateId: TID }).template_id, TID);
    assert.equal('open_status' in requestedTerms(body), false);
    assert.equal(observedTerms(p).claimed_amount, undefined);
    assert.equal('status' in shown, false);
});

test('the page\'s quirk is shown, not hidden: a template whose use window is not its claim window would be saved with the claim window — untouchedChanges lists it', () => {
    const p = parse({ basic_info: { use_time_config: { use_end_ts_second: END + 86400 } } });
    const { form } = openEditForm(p, { totalStock: { type: true, amount: 2000 } });
    const body = buildCouponBody(form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    const asked = askedTerms({ totalStock: { type: true, amount: 2000 } }, p.terms);
    assert.deepEqual(untouchedChanges(p.terms, termsOfBody(body), asked), [{ term: 'use_end_ts_second', now: END + 86400, would: END }]);
    // asking for the use time (or the claim window, when the use window follows it) is asking
    assert.deepEqual(untouchedChanges(p.terms, termsOfBody(body), new Set(['use_end_ts_second', 'total_stock'])), []);
    assert.equal([...askedTerms({ claim: { endTs: END + 1 } }, p.terms)].includes('use_end_ts_second'), false, 'a use window that does not follow the claim window is not asked for by moving it');
    assert.equal([...askedTerms({ claim: { endTs: END + 1 } }, parse({}).terms)].includes('use_end_ts_second'), true);
    // a term the row does not show is nothing to compare
    assert.deepEqual(untouchedChanges({}, { total_stock: 5 }), []);
});

// ════════ the options ════════

test('editChangesFromOptions: each option in the form\'s own units; every malformed value is a usage error naming it; at least one change is required', () => {
    assert.deepEqual(editChangesFromOptions({ totalStock: '2000', perUser: 'unlimited' }), { totalStock: { type: true, amount: 2000 }, perUser: { type: false, amount: undefined } });
    const c = editChangesFromOptions({ activityName: 'n', claimFrom: '2026-10-10 00:00:00', claimTo: '2026-11-09 00:00:00', useDays: '3', threshold: '100', discount: '10', autoRenew: 'on', remind: 'off' });
    assert.deepEqual(c, {
        activityName: 'n', claim: { startTs: START, endTs: END }, use: { type: USE_TYPE.RELATIVE_DAYS, relativeDays: 3 }, discount: { threshold: 100, discount: 10 }, autoRenewal: true, autoRemindOpen: false,
    });
    assert.deepEqual(editChangesFromOptions({ useSameAsClaim: true }).use, { type: USE_TYPE.SAME_AS_CLAIM, relativeDays: undefined });
    assert.deepEqual(editChangesFromOptions({ claimTo: '2026-11-09 00:00:00' }).claim, { endTs: END }, 'one end keeps the other');
    for (const bad of [{}, { totalStock: '0' }, { totalStock: '-1' }, { totalStock: '1.5' }, { totalStock: 'many' }, { perUser: '0' }, { claimFrom: '2026-10-10' }, { claimTo: '2026-02-30 00:00:00' },
        { useDays: '0' }, { useDays: '1.5' }, { useDays: '3', useSameAsClaim: true }, { threshold: '1.5' }, { discount: '0' }, { discount: '990001' }, { autoRenew: 'yes' }, { remind: '1' },
        { activityName: '' }, { activityName: '   ' }]) {
        assert.throws(() => editChangesFromOptions(bad), usage, JSON.stringify(bad));
    }
});

test('applyChanges lays the changes over a copy (the form it was given is not touched); a claim end alone keeps the start; a discount of one field keeps the other', () => {
    const f = rowToForm(parse({}));
    const g = applyChanges(f, { activityName: 'n', totalStock: { type: false }, claim: { endTs: END + 5 }, discount: { discount: 20 }, use: { type: USE_TYPE.RELATIVE_DAYS, relativeDays: 2 }, autoRenewal: true });
    assert.deepEqual([g.activityName, g.amount.totalStock, g.claim, g.discount.moneys, g.use, g.expiration.autoRenewal],
        ['n', { type: false }, { startTs: START, endTs: END + 5 }, [{ threshold: 100, discount: 20 }], { type: USE_TYPE.RELATIVE_DAYS, relativeDays: 2 }, true]);
    assert.deepEqual([f.activityName, f.amount.totalStock, f.claim.endTs, f.discount.moneys[0].discount, f.expiration.autoRenewal], ['xhs-test 满100减10', { type: true, amount: 1000 }, END, 10, false]);
});

// ════════ the page's validators ════════

test('claimTimeProblems: start before end, a window of at most two years (calendar years, Feb 29 clamped), a picked start not before today', () => {
    const f = (startTs, endTs, channel = 1001) => ({ channel, claim: { startTs, endTs } });
    assert.deepEqual(claimTimeProblems(f(START, END)), []);
    assert.deepEqual(claimTimeProblems(f(START, START)), ['开始时间需要小于结束时间']);
    assert.deepEqual(claimTimeProblems(f(END, START)), ['开始时间需要小于结束时间']);
    assert.deepEqual(claimTimeProblems(f(undefined, END)), ['请选择开始时间']);
    assert.deepEqual(claimTimeProblems(f(START, undefined)), ['请选择结束时间']);
    const twoYears = addYears(START, 2);
    assert.deepEqual(claimTimeProblems(f(START, twoYears)), []);
    assert.deepEqual(claimTimeProblems(f(START, twoYears + 1)), ['券的领取时间需要小于等于两年']);
    assert.deepEqual(claimTimeProblems(f(START, twoYears + 1, 20)), ['粉丝券的领取时间需要小于等于 2 年']);
    assert.equal(addYears(ts('2024-02-29 12:00:00'), 2), ts('2026-02-28 12:00:00'));
    const today0 = beijingDayStartTs(NOW_TS);
    assert.equal(today0, ts('2026-10-08 00:00:00'));
    assert.deepEqual(claimTimeProblems(f(today0 - 1, END), { nowTs: NOW_TS, picked: true }).length, 1);
    assert.deepEqual(claimTimeProblems(f(today0, END), { nowTs: NOW_TS, picked: true }), []);
    assert.deepEqual(claimTimeProblems(f(today0 - 1, END), { nowTs: NOW_TS, picked: false }), [], 'a start nobody picked is not the picker\'s to refuse');
    // 长期 of the live channel has no window to judge
    assert.deepEqual(claimTimeProblems({ channel: 11, claim: { type: 1, startTs: undefined, endTs: undefined } }), []);
    assert.equal(beijingText(START), '2026-10-10 00:00:00');
});

test('useTimeProblems: a choice is required; days are positive integers (39 offers 3 / 1 / 0.25); the 店播新人券 takes at most 7', () => {
    const f = (use, channel = 1001) => ({ channel, use });
    assert.deepEqual(useTimeProblems(f(undefined)), ['请选择使用时间']);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.SAME_AS_CLAIM })), []);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 3 })), []);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 0 })), ['请选择可用时间']);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 1.5 })), ['请输入正整数']);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 0.25 }, 39)), []);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 2 }, 39)), ['请输入正整数'], '39 offers only its three');
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 8 }, 67)), ['店播新人券可用天数不可超过7天']);
    assert.deepEqual(useTimeProblems(f({ type: USE_TYPE.RELATIVE_DAYS, relativeDays: 7 }, 67)), []);
});

test('discountProblems (满减): integers, the threshold above the discount, 0 – 990000 元, no duplicate tier; 1% – 70% of the threshold (2% for the channels other than 1001 / 100); 39 and 67 have their own', () => {
    const f = (threshold, discount, channel = 1001, over = {}) => ({ channel, couponType: SCOPE.STORE, discount: { type: 0, moneys: [{ threshold, discount }], rates: [] }, ...over });
    assert.deepEqual(discountProblems(f(100, 10)), []);
    assert.deepEqual(discountProblems(f(0, 5)), []);
    assert.deepEqual(discountProblems(f(1.5, 1)), ['门槛需要是大于等于 0 的整数']);
    assert.deepEqual(discountProblems(f(-1, 1)), ['门槛需要是大于等于 0 的整数']);
    assert.deepEqual(discountProblems(f(100, 0)), ['优惠必须是正整数']);
    assert.deepEqual(discountProblems(f(100, 2.5)), ['优惠必须是正整数']);
    assert.deepEqual(discountProblems(f(10, 20)), ['门槛金额需大于优惠金额']);
    assert.deepEqual(discountProblems(f(990001, 5)), ['门槛和减免金额需要是 0 ～ 990000 的整数']);
    assert.deepEqual(discountProblems(f(0, 990001)), ['门槛和减免金额需要是 0 ～ 990000 的整数']);
    assert.deepEqual(discountProblems(f(990000, 9900)), []);
    assert.deepEqual(discountProblems({ channel: 1001, couponType: 0, discount: { type: 0, moneys: [{ threshold: 1, discount: 1 }, { threshold: 2, discount: 1 }], rates: [] } }), ['券面额只能配置一档（页面 min:1, max:1）']);
    // 1001 / 100: 1 % to 70 %
    assert.deepEqual(discountProblems(f(100, 1)), []);
    assert.match(discountProblems(f(1000, 9))[0], /优惠力度过小, 折扣比例需为30%～99%, 减额可填写的区间为¥10～¥700/);
    assert.deepEqual(discountProblems(f(1000, 10)), []);
    assert.deepEqual(discountProblems(f(1000, 700)), []);
    assert.match(discountProblems(f(1000, 701))[0], /优惠力度过大, 折扣比例需为30%～99%, 减额可填写的区间为¥10～¥700/);
    assert.deepEqual(discountProblems(f(150, 2)), [], '1.5 is the floor of 150: 2 passes');
    assert.match(discountProblems(f(150, 1))[0], /¥1.5～¥105/);
    // the other channels: 2 % to 70 % (30% ~ 98%)
    assert.deepEqual(discountProblems(f(100, 2, 42)), []);
    assert.match(discountProblems(f(1000, 19, 42))[0], /30%～98%, 减额可填写的区间为¥20～¥700/);
    assert.deepEqual(discountProblems(f(1000, 20, 42)), []);
    // 购物车惊喜券: 无门槛 at least 5 元; 1% .. 70% of the threshold
    assert.deepEqual(discountProblems(f(0, 4, 39)), ['购物车惊喜券 无门槛券面额需要大于等于 5 元']);
    assert.deepEqual(discountProblems(f(0, 5, 39)), []);
    assert.match(discountProblems(f(1000, 9, 39))[0], /购物车惊喜券折扣比例需为30%～99%/);
    assert.deepEqual(discountProblems(f(1000, 10, 39)), []);
    // 店播新人券 at most half
    assert.deepEqual(discountProblems(f(100, 50, 67)), []);
    assert.deepEqual(discountProblems(f(100, 51, 67)), ['店播新人券 优惠最高为5折']);
});

test('discountProblems: the page\'s floors — a 店铺新客券 face value below the platform\'s minimum, and an AUTO coupon above the shop\'s 粉丝专享券 (whole-shop scope only)', () => {
    const f = (threshold, discount, channel, scope = SCOPE.STORE) => ({ channel, couponType: scope, discount: { type: 0, moneys: [{ threshold, discount }], rates: [] } });
    assert.deepEqual(discountProblems(f(0, 2, 48), { newcomerMinFen: 200 }), []);
    assert.deepEqual(discountProblems(f(0, 1, 48), { newcomerMinFen: 200 }), ['优惠力度过小，立减面额需高于2.00元']);
    assert.deepEqual(discountProblems(f(0, 1, 48)), [], 'no floor read: the page had none to apply (the command refuses before: the read is required)');
    const auto = { minDiscountAmount: 8, noThresholdId: 'c0ffee00c0ffee00c0ffee77', minDiscountRatio: 0.85, fullMinusId: 'c0ffee00c0ffee00c0ffee78' };
    assert.match(discountProblems(f(0, 9, 1001), { auto })[0], /当前券的减免金额需要小于等于8元.*c0ffee00c0ffee00c0ffee77/);
    assert.deepEqual(discountProblems(f(0, 8, 1001), { auto }), []);
    assert.match(discountProblems(f(100, 20, 1001), { auto })[0], /折扣率需要小于等于85折.*c0ffee00c0ffee00c0ffee78/);
    assert.deepEqual(discountProblems(f(100, 15, 1001), { auto }), []);
    assert.deepEqual(discountProblems(f(100, 20, 1001, SCOPE.GOODS), { auto }), [], 'on items the floor does not apply');
    assert.match(discountProblems(f(0, 9, 100), { auto })[0], /当前券的减免金额/);
    assert.deepEqual(AUTO_FLOOR_CHANNELS, [1001, 100]);
    assert.equal(autoFloorProblem([{ threshold: 0, discount: 9 }], { minDiscountAmount: 0, minDiscountRatio: 0 }), undefined, 'no fans coupon: no floor');
});

test('discountProblems (折扣券 of 39): a threshold of at least 10 元, a whole percent 30 – 99 and a whole cap', () => {
    const f = (threshold, discount, maxDiscount, channel = 39) => ({ channel, couponType: 0, discount: { type: 1, moneys: [], rates: [{ threshold, discount, maxDiscount }] } });
    assert.deepEqual(discountProblems(f(50, 85, 20)), []);
    assert.deepEqual(discountProblems(f(9, 85, 20)), ['金额应在10元以上']);
    assert.deepEqual(discountProblems(f(-1, 85, 20)), ['门槛需要是正整数']);
    assert.deepEqual(discountProblems(f(50, 29, 20)), ['折扣比例需要是 30 ～ 99 的整数']);
    assert.deepEqual(discountProblems(f(50, 100, 20)), ['折扣比例需要是 30 ～ 99 的整数']);
    assert.deepEqual(discountProblems(f(50, 85.5, 20)), ['折扣比例需要是 30 ～ 99 的整数']);
    assert.deepEqual(discountProblems(f(50, 85, 0)), [], '39 takes a cap of 0');
    assert.deepEqual(discountProblems(f(50, 85, -1)), ['折扣上限需要是正整数']);
    assert.deepEqual(discountProblems(f(50, 99, 5, 42)), ['折扣比例需要是 30 ～ 98 的整数'], 'other channels top out at 98');
    assert.deepEqual(discountProblems(f(50, 85, 0, 42)), ['折扣上限需要是正整数'], 'and need a cap of at least 1');
    assert.deepEqual(discountProblems(f(50, 51, 5, 67)), ['店播新人券 优惠最高为5折']);
});

test('stockProblems: positive whole numbers, 1 per person for 粉丝券 / 新客券 / 店播新人券, the per-person limit within the total; an ongoing template\'s limited totals only go up and an unlimited one cannot be limited', () => {
    const f = (total, per, channel = 1001, day = { type: false }) => ({ channel, amount: { totalStock: total, perUserTotal: per, perUserDay: day } });
    const lim = (n) => ({ type: true, amount: n });
    const unl = { type: false, amount: undefined };
    assert.deepEqual(stockProblems(f(lim(10), lim(1))), []);
    assert.deepEqual(stockProblems(f(unl, unl)), []);
    assert.deepEqual(stockProblems(f(lim(0), unl)), ['发行总量请输入正整数']);
    assert.deepEqual(stockProblems(f(lim(0), lim(1))), ['发行总量请输入正整数', '每人限领不能大于发行总量'], 'the page shows both: the second field is judged against a total of 0');
    assert.deepEqual(stockProblems(f(lim(1.5), lim(1))), ['发行总量请输入正整数']);
    assert.deepEqual(stockProblems(f(lim(10), lim(0))), ['每人限领请输入正整数']);
    assert.deepEqual(stockProblems(f(lim(10), lim(11))), ['每人限领不能大于发行总量']);
    assert.deepEqual(stockProblems(f(lim(10), lim(10))), []);
    assert.deepEqual(stockProblems(f(unl, lim(11))), [], 'an unlimited total bounds nothing');
    assert.deepEqual(stockProblems(f(lim(10), lim(2), 48)), ['粉丝券/新客券/店播新人券每人限领只能为 1 张']);
    assert.deepEqual(stockProblems(f(lim(10), lim(1), 48)), []);
    assert.deepEqual(stockProblems(f(lim(10), lim(1), 1001, lim(0))), ['每人每日限领请输入正整数']);
    const initial = { amount: { totalStock: lim(100), perUserTotal: lim(2) } };
    const ed = (total, per, status) => stockProblems(f(total, per), { formType: 'edit', status, initial });
    assert.deepEqual(ed(lim(100), lim(2), STATUS.ONGOING), []);
    assert.deepEqual(ed(lim(101), lim(3), STATUS.ONGOING), []);
    assert.deepEqual(ed(lim(99), lim(2), STATUS.ONGOING), ['进行中限量时发行总量只能增加不能减少']);
    assert.deepEqual(ed(lim(100), lim(1), STATUS.ONGOING), ['进行中限量时每人限领只能增加不能减少']);
    assert.deepEqual(ed(lim(50), lim(1), STATUS.WAITING), [], 'a waiting template may go down');
    assert.deepEqual(ed(unl, unl, STATUS.ONGOING), [], 'limited → unlimited is what the page lets an ongoing template do');
    const wasUnlimited = { amount: { totalStock: unl, perUserTotal: unl } };
    assert.deepEqual(stockProblems(f(lim(50), unl), { formType: 'edit', status: STATUS.ONGOING, initial: wasUnlimited }), ['进行中的券原来不限量，页面不给改成限量']);
    assert.deepEqual(stockProblems(f(unl, lim(5)), { formType: 'edit', status: STATUS.ONGOING, initial: wasUnlimited }), ['进行中的券原来每人不限领，页面不给改成限领']);
    assert.deepEqual(stockProblems(f(lim(50), unl), { formType: 'edit', status: STATUS.WAITING, initial: wasUnlimited }), []);
});

test('memberProblems / activityNameProblems / formProblems: the visible 生效人群 control must hold one of its options; the name is required and at most 50 (30 for live); formProblems gathers every part', () => {
    assert.deepEqual(memberProblems({ channel: 48, memberLimit: 5 }), []);
    assert.deepEqual(memberProblems({ channel: 48, memberLimit: 6 }), ['请选择生效人群']);
    assert.deepEqual(memberProblems({ channel: 39, memberLimit: 6 }), []);
    assert.deepEqual(memberProblems({ channel: 39, memberLimit: undefined }), ['请选择生效人群']);
    assert.deepEqual(memberProblems({ channel: 1001, memberLimit: undefined }), []);
    assert.equal(memberProblems({ channel: 1001, memberLimit: 5 }).length, 1);
    assert.deepEqual(activityNameProblems({ channel: 1001, activityName: 'x'.repeat(50) }), []);
    assert.equal(activityNameProblems({ channel: 1001, activityName: 'x'.repeat(51) }).length, 1);
    assert.equal(activityNameProblems({ channel: 11, activityName: 'x'.repeat(31) }).length, 1);
    assert.deepEqual(activityNameProblems({ channel: 11, activityName: 'x'.repeat(30) }), []);
    assert.deepEqual(activityNameProblems({ channel: 1001, activityName: '  ' }), ['请填写优惠券活动名称']);
    assert.deepEqual(activityNameProblems({ channel: 1001, activityName: undefined }), ['请填写优惠券活动名称']);
    const bad = { ...rowToForm(parse({})), activityName: '' };
    assert.deepEqual(formProblems(bad, { formType: 'edit', status: 1, initial: rowToForm(parse({})), nowTs: NOW_TS }), ['请填写优惠券活动名称']);
});

test('the 5折 confirm: a threshold whose discount is more than half of it (or a 折扣券 under 50) asks, a 无门槛 coupon never does, exactly half does not', () => {
    const f = (threshold, discount) => ({ discount: { type: 0, moneys: [{ threshold, discount }], rates: [] } });
    assert.equal(needsLowDiscountConfirm(f(100, 60)), true);
    assert.equal(needsLowDiscountConfirm(f(100, 51)), true);
    assert.equal(needsLowDiscountConfirm(f(100, 50)), false);
    assert.equal(needsLowDiscountConfirm(f(100, 10)), false);
    assert.equal(needsLowDiscountConfirm(f(0, 50)), false);
    assert.equal(lowDiscountRatio(f(0, 50)), -Infinity);
    assert.equal(lowDiscountRatio(f(0, 0)), null, '0 / 0 is no ratio');
    const r = (discount) => ({ discount: { type: 1, moneys: [], rates: [{ threshold: 100, discount, maxDiscount: 5 }] } });
    assert.equal(needsLowDiscountConfirm(r(49)), true);
    assert.equal(needsLowDiscountConfirm(r(50)), false);
    assert.equal(needsLowDiscountConfirm(r(85)), false);
});

// ════════ the validators' reads ════════

test('the reads of the page\'s validators are strict, because none of them has been seen live: a shape other than the page\'s is a SCHEMA_MISMATCH', () => {
    assert.equal(readNewcomerMinDiscount({ min_discount: 200 }), 200);
    assert.equal(readNewcomerMinDiscount({ min_discount: 0 }), 0);
    for (const bad of [null, {}, { min_discount: '200' }, { min_discount: -1 }, { minDiscount: 200 }, []]) assert.throws(() => readNewcomerMinDiscount(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readNewcomerOverlap({ template: { basic_info: {} } }), { overlaps: true });
    assert.deepEqual(readNewcomerOverlap({ template: null }), { overlaps: false });
    assert.deepEqual(readNewcomerOverlap({}), { overlaps: false });
    // seen live 2026-10-13: HTTP 200, success true, data: null — "there is none"
    assert.deepEqual(readNewcomerOverlap(null), { overlaps: false });
    for (const bad of ['x', [], { template: 'yes' }, { template: [] }, 5]) assert.throws(() => readNewcomerOverlap(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readAutoFloor(null, null), { minDiscountAmount: 0, noThresholdId: undefined, minDiscountRatio: 0, fullMinusId: '' });
    assert.deepEqual(readAutoFloor({}, { template: null }), { minDiscountAmount: 0, noThresholdId: undefined, minDiscountRatio: 0, fullMinusId: '' });
    const fans0 = { template: { discount_info: { discount_type: 0, discount_amount_fen: 1000, threshold_amount_fen: 0 }, basic_info: { template_id: 'c0ffee00c0ffee00c0ffee77' } } };
    const fans1 = { template: { discount_info: { discount_type: 0, discount_amount_fen: 1500, threshold_amount_fen: 10000 }, basic_info: { template_id: 'c0ffee00c0ffee00c0ffee78' } } };
    assert.deepEqual(readAutoFloor(fans0, fans1), { minDiscountAmount: 10, noThresholdId: 'c0ffee00c0ffee00c0ffee77', minDiscountRatio: 0.85, fullMinusId: 'c0ffee00c0ffee00c0ffee78' });
    const rate = { template: { discount_info: { discount_type: 1, discount_rate: 880 }, basic_info: { template_id: 'c0ffee00c0ffee00c0ffee79' } } };
    assert.equal(readAutoFloor({}, rate).minDiscountRatio, 0.88);
    for (const [a, b] of [['x', {}], [{}, 'x'], [5, {}], [{ template: 'x' }, {}], [{ template: {} }, {}], [{}, { template: { discount_info: { discount_type: 5 } } }],
        [{}, { template: { discount_info: { discount_type: 0, threshold_amount_fen: 0, discount_amount_fen: 1 } } }], [{}, { template: { discount_info: { discount_type: 1, discount_rate: 1.5 } } }]]) {
        assert.throws(() => readAutoFloor(a, b), mismatch, JSON.stringify([a, b]));
    }
    assert.deepEqual(floorProblems({ channel: 48, startTs: START, endTs: END }, { newcomerOverlaps: true }), ['2026-10-10 00:00:00 ~ 2026-11-09 00:00:00 期间已有新客券，同一时间最多只能生效一张券']);
    assert.deepEqual(floorProblems({ channel: 48, startTs: START, endTs: END }, { newcomerOverlaps: false }), []);
    assert.deepEqual(floorProblems({ channel: 1001, startTs: START, endTs: END }, { newcomerOverlaps: true }), []);
});

test('the channel catalog is read as seen live (groups → indicators with enable and types); a missing part is a SCHEMA_MISMATCH', () => {
    const c = readChannelCatalog({ groups: CATALOG });
    assert.deepEqual([c.get(1001), c.get(48), c.get(77).enabled], [{ name: '全网自动推广券', enabled: true, types: [0, 1] }, { name: '店铺新客券', enabled: true, types: [0] }, false]);
    for (const bad of [null, {}, { groups: [{}] }, { groups: [{ indicators: [{ promotion_channel: 1, enable: 'yes', types: [] }] }] }, { groups: [{ indicators: [{ promotion_channel: 1, enable: true }] }] }]) {
        assert.throws(() => readChannelCatalog(bad), mismatch, JSON.stringify(bad));
    }
});

// ════════ planEdit ════════

const catalog = () => readChannelCatalog({ groups: CATALOG });
const plan = (rowOver, changes, extra = {}) => {
    const parsed = readTemplateRow(rowOver);
    const { initial, form } = openEditForm(parsed, changes);
    return planEdit({ parsed, changes, initial, form, catalog: catalog(), nowTs: NOW_TS, ...extra });
};

test('planEdit: a clean change gives the body, the terms to read back (all of them, template_id included) and the exposure; nothing else', () => {
    const r = plan(row(), { totalStock: { type: true, amount: 2000 } });
    assert.deepEqual(r.problems, []);
    assert.equal(r.body.amount_config.total_stock, 2000);
    assert.equal(r.requested.template_id, TID);
    assert.equal(r.requested.total_stock, 2000);
    assert.equal(r.exposure.maxYuan, '20000.00');
    assert.deepEqual(r.untouched, []);
});

test('planEdit: the page\'s locks of an ongoing template — claim time, use time, face value — and the 折扣券\'s fields are not built', () => {
    for (const [changes, re] of [[{ claim: { endTs: END + 1 } }, /领取时间/], [{ use: { type: USE_TYPE.SAME_AS_CLAIM } }, /使用时间/], [{ discount: { discount: 20 } }, /券面额/]]) {
        const r = plan(ongoing(), changes);
        assert.ok(r.problems.some((p) => re.test(p)), JSON.stringify(changes));
        assert.equal(r.body, undefined);
    }
    assert.ok(plan(row39(), { discount: { discount: 60 } }).problems.some((p) => /折扣券的折扣率与上限没有做/.test(p)));
    assert.deepEqual(plan(ongoing(), { activityName: 'n', totalStock: { type: true, amount: 1001 } }).problems, [], 'name and stock are not locked');
});

test('planEdit: the expiration switches — asked on in a window too short, or on a template the platform says does not support it', () => {
    const shortRow = row({ basic_info: { claim_time_config: { claim_end_ts_second: START + 10 * 86400 }, use_time_config: { use_end_ts_second: START + 10 * 86400 } } });
    assert.ok(plan(shortRow, { autoRenewal: true }).problems.some((p) => /自动续期需要领取时间不少于 720 小时.*240 小时/.test(p)));
    const tiny = row({ basic_info: { claim_time_config: { claim_end_ts_second: START + 3600 }, use_time_config: { use_end_ts_second: START + 3600 }, auto_remind_open: false } });
    assert.ok(plan(tiny, { autoRemindOpen: true }).problems.some((p) => /到期提醒需要领取时间不少于 48 小时/.test(p)));
    assert.ok(plan(row({ basic_info: { support_auto_renew: false } }), { autoRenewal: true }).problems.some((p) => /support_auto_renew 为 false/.test(p)));
    assert.ok(plan(row({ basic_info: { support_auto_remind: false } }), { autoRemindOpen: true }).problems.some((p) => /support_auto_remind 为 false/.test(p)));
    assert.deepEqual(plan(row(), { autoRenewal: true }).problems, []);
    assert.equal(plan(row(), { autoRenewal: true }).body.advanced_config.auto_renewal, true);
});

test('planEdit: a channel gone from the catalog or a scope the channel does not offer (the page would switch it), the 新客券 floor and overlap, the AUTO floor, the 5折 confirm', () => {
    const none = readChannelCatalog({ groups: [{ indicators: [] }] });
    const parsed = parse({});
    const { initial, form } = openEditForm(parsed, { activityName: 'n' });
    assert.ok(planEdit({ parsed, changes: { activityName: 'n' }, initial, form, catalog: none, nowTs: NOW_TS }).problems[0].includes('渠道 1001 不在渠道目录里'));
    const goods = row({ use_limit: { product_use_limit: { item_id: 'item-1' } }, basic_info: { promotion_channel: 48 }, discount_info: { threshold_amount_fen: 0 } });
    assert.ok(plan(goods, { activityName: 'n' }, { floors: { newcomerMinFen: 0 } }).problems.some((p) => /不支持这张券的适用范围 1/.test(p)));
    // …and a 指定商品 template of a channel that does offer the scope is refused for the item list the page's save would carry (nothing is guessed about item_limit)
    const goodsAuto = plan(row({ use_limit: { product_use_limit: { item_id: 'item-1' } } }), { totalStock: { type: true, amount: 2000 } });
    assert.equal(goodsAuto.body, undefined);
    assert.equal(goodsAuto.problems.length, 1);
    assert.match(goodsAuto.problems[0], /适用范围是指定商品.*item_limit.*不发指定商品券的编辑/);
    assert.deepEqual(plan(row(), { totalStock: { type: true, amount: 2000 } }).problems, [], 'a whole-shop template is not held back');
    assert.ok(plan(row48(), { discount: { discount: 1 } }, { floors: { newcomerMinFen: 200 } }).problems.some((p) => /立减面额需高于2.00元/.test(p)));
    assert.ok(plan(row48(), { activityName: 'n' }, { floors: { newcomerMinFen: 0, newcomerOverlaps: true } }).problems.some((p) => /同一时间最多只能生效一张券/.test(p)));
    assert.deepEqual(plan(row48(), { activityName: 'n' }, { floors: { newcomerMinFen: 0, newcomerOverlaps: false } }).problems, []);
    const auto = { minDiscountAmount: 0, noThresholdId: undefined, minDiscountRatio: 0.95, fullMinusId: 'c0ffee00c0ffee00c0ffee78' };
    assert.ok(plan(row(), { activityName: 'n' }, { floors: { auto } }).problems.some((p) => /折扣率需要小于等于95折/.test(p)));
    const low = row({ discount_info: { threshold_amount_fen: 10000, discount_amount_fen: 6000 } });
    assert.ok(plan(low, { activityName: 'n' }).problems.some((p) => /--ack-low-discount/.test(p)));
    assert.deepEqual(plan(low, { activityName: 'n' }, { ackLowDiscount: true }).problems, []);
});

test('planEdit: a body that would also change what was not asked refuses with the terms (an expiration switch the window is too short for goes off; a use window that is not the claim window)', () => {
    const odd = row({ basic_info: { auto_renew_open: true, claim_time_config: { claim_end_ts_second: START + 10 * 86400 }, use_time_config: { use_end_ts_second: START + 10 * 86400 } } });
    const r = plan(odd, { activityName: 'n' });
    assert.equal(r.untouched.length, 1);
    assert.deepEqual(r.untouched[0], { term: 'auto_renewal', now: true, would: false });
    assert.match(r.problems[0], /auto_renewal true → false/);
    assert.deepEqual(plan(odd, { activityName: 'n', autoRenewal: false }).problems, [], 'asking for it is asking');
    const use = row({ basic_info: { use_time_config: { use_end_ts_second: END + 86400 } } });
    assert.match(plan(use, { totalStock: { type: true, amount: 5 } }).problems[0], /use_end_ts_second/);
});

// ════════ the registry ════════

const editBody = () => JSON.parse(BODY_RENAMED);
const putOf = (b) => ({ method: 'PUT', url: 'https://ark.xiaohongshu.com/api/edith/coupon/templates/edit', body: JSON.stringify(b), headers: [] });

test('the registry holds the edit to the page\'s body: its keys, whole yuan in 分, the page\'s ranges, no continue flag, no item or host or sender, no copy field, nothing for 粉丝专享券', () => {
    const e = writeEntry('coupon.template.edit');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.live], ['PUT', '/api/edith/coupon/templates/edit', RISK.MONEY, 'coupon.template.end', 'coupon', null]);
    assert.equal(assertWriteRequest(putOf(editBody()), 'coupon.template.edit').id, 'coupon.template.edit');
    const mut = (f) => { const b = editBody(); f(b); return b; };
    for (const [b, why] of [
        [mut((x) => { x.price_risk = {}; }), 'price_risk'], [mut((x) => { x.related_templates = []; }), 'related_templates'], [mut((x) => { x.item_limit = { allowed_item_ids: ['i1'] }; }), 'item_limit'],
        [mut((x) => { x.sender_limit = { sender_id: 'u' }; }), 'sender_limit'], [mut((x) => { x.host_limit = { allowed_host_ids: ['u'] }; }), 'host_limit'],
        [mut((x) => { x.confirm_delivery = false; }), 'a stray key'], [mut((x) => { x.advanced_config.original_template_id = TID; }), 'copy field'],
        [mut((x) => { x.advanced_config.ignore_warning = true; }), 'a continue flag in a nested object'], [mut((x) => { x.essential_info.force = true; }), 'a force flag'],
        [mut((x) => { delete x.essential_info.template_id; }), 'no template_id'], [mut((x) => { x.essential_info.template_id = 'v2'; }), 'template_id v2'],
        [mut((x) => { x.essential_info.template_name = 'name'; }), 'the hidden name'], [mut((x) => { x.essential_info.promotion_channel = 20; }), 'fans coupon'],
        [mut((x) => { x.essential_info.promotion_channel = 40; }), 'a channel without edit'], [mut((x) => { x.essential_info.activity_name = ''; }), 'empty name'],
        [mut((x) => { x.essential_info.activity_name = 'x'.repeat(51); }), 'long name'], [mut((x) => { x.claim_time_config.claim_end_ts_second = x.claim_time_config.claim_start_ts_second; }), 'end = start'],
        [mut((x) => { x.claim_time_config.claim_end_ts_second += 3 * 365 * 86400; x.use_time_config.use_end_ts_second = x.claim_time_config.claim_end_ts_second; }), 'longer than two years'],
        [mut((x) => { x.claim_time_config.claim_start_ts_second = 1.5; }), 'fractional seconds'],
        [mut((x) => { x.grads_discount.discount_moneys[0].discount_amount_fen = 1050; }), 'fractional yuan'], [mut((x) => { x.grads_discount.discount_moneys[0].discount_amount_fen = 0; }), 'zero discount'],
        [mut((x) => { x.grads_discount.discount_moneys[0].discount_amount_fen = 20000; }), 'discount above threshold'], [mut((x) => { x.grads_discount.discount_moneys[0].threshold_amount_fen = 99000100; x.grads_discount.discount_moneys[0].discount_amount_fen = 100; }), 'above 990000 元'],
        [mut((x) => { x.grads_discount.discount_moneys.push({ threshold_amount_fen: 0, discount_amount_fen: 100 }); }), 'two tiers'], [mut((x) => { x.grads_discount.discount_rates = [{}]; }), 'rates on a 满减'],
        [mut((x) => { x.grads_discount.discount_type = 2; }), 'unknown type'],
        [mut((x) => { x.use_time_config.use_end_ts_second += 1; }), 'use window ≠ claim window'], [mut((x) => { x.use_time_config = { use_time_type: 2, valid_seconds_after_claim: 3601 }; }), 'not whole days'],
        [mut((x) => { delete x.use_time_config; }), 'no use time'], [mut((x) => { x.user_member_limit = { use_member_limit_type: 5, claim_member_limit_type: 5 }; }), 'a member control the channel does not show'],
        [mut((x) => { x.amount_config.total_stock = 0; }), 'zero stock'], [mut((x) => { x.amount_config.user_claim_total_amount = 2000; }), 'per-user above total'],
        [mut((x) => { x.amount_config.user_has_valid_coupon_amount = 1; }), 'inconsistent has_valid'], [mut((x) => { x.amount_config.stage_release_stocks = [{}]; }), 'stage stocks'],
        [mut((x) => { x.amount_config.day_stock = 0; }), 'zero day stock'], [mut((x) => { delete x.amount_config.user_claim_day_amount; }), 'missing amount'],
        [mut((x) => { x.advanced_config.auto_renewal = 'yes'; }), 'text switch'], [mut((x) => { x.advanced_config.long_time_valid = true; }), 'long term on a non-live channel'],
        [mut((x) => { x.claim_time_config.claim_end_ts_second = x.claim_time_config.claim_start_ts_second + 10 * 86400; x.use_time_config.use_end_ts_second = x.claim_time_config.claim_end_ts_second; x.advanced_config.auto_renewal = true; }), 'renewal in a short window'],
        [mut((x) => { x.frontend_version = 5; }), 'a number for the label'], [mut((x) => { delete x.frontend_version; }), 'no label'], [mut((x) => { x.user_limit = { crow_ids: ['c'] }; }), 'a crowd on 1001'],
        [[1, 2], 'an array body'],
    ]) assert.throws(() => assertWriteRequest(putOf(b), 'coupon.template.edit'), refused, why);
    assert.throws(() => assertWriteRequest({ ...putOf(editBody()), method: 'POST' }, 'coupon.template.edit'), refused, 'the wrong method');
    assert.throws(() => assertWriteRequest({ ...putOf(editBody()), url: 'https://ark.xiaohongshu.com/api/edith/coupon/templates/v2' }, 'coupon.template.edit'), refused, 'the create path');
    assert.equal(isReadRequest('PUT', '/api/edith/coupon/templates/edit'), false);
    // 复购券 / 定向人群优惠券 must carry their crowd; others must not
    const c = buildCouponBody(openEditForm(parse(crowd(42)), { activityName: 'x' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.equal(couponEditProblem(c), null);
    const noCrowd = { ...c }; delete noCrowd.user_limit;
    assert.match(couponEditProblem(noCrowd), /carries its crowd in user_limit/);
    assert.match(couponEditProblem({ ...c, user_limit: { crow_ids: ['a', 'b'] } }), /one crowd id/);
    assert.match(couponEditProblem({ ...c, user_limit: { crow_ids: ['bad id'] } }), /one crowd id/);
    // the 6-hour use time is 39's alone
    const six = buildCouponBody(openEditForm(parse(row39({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 21600 } } })), { activityName: 'x' }).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.equal(couponEditProblem(six), null);
    assert.match(couponEditProblem({ ...six, essential_info: { ...six.essential_info, promotion_channel: 42 }, user_limit: { crow_ids: ['c'] }, grads_discount: editBody().grads_discount }), /whole days/);
});

// ════════ the command ════════

test('preview: the whole form\'s shape with the template\'s own values as null, nothing read or sent — and that body is not sendable (the registry refuses a null)', async () => {
    const { r, h, st, out, it } = await run({ 'total-stock': '2000', 'activity-name': 'n' }, { rows: [] });
    assert.deepEqual([h.seen.length, st.writes.length, out.exitCode, r.executed, r.summary.overall, r.write.id, r.write.risk], [0, 0, 0, false, 'PREVIEW_ONLY', 'coupon.template.edit', 'money']);
    assert.equal(it.request.method, 'PUT');
    assert.deepEqual([it.request.body.essential_info, it.request.body.amount_config.total_stock, it.request.body.claim_time_config.claim_start_ts_second, it.request.body.frontend_version],
        [{ activity_name: 'n', promotion_channel: null, template_id: TID }, 2000, null, '']);
    assert.deepEqual(r.changes, { activityName: 'n', totalStock: 2000 });
    assert.match(r.wholeForm, /the page saves the whole form/);
    assert.match(r.units.exposure, /unlimited/);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: it.request.url, body: JSON.stringify(it.request.body) }, 'coupon.template.edit'), refused);
});

test('execute (待领取): the template, the catalog and the fans-floor reads, ONE PUT with the whole form, the template again → VERIFIED_SUCCESS; the row shows the exposure and the undo', async () => {
    const { r, h, st, out, it } = await run({ 'activity-name': 'xhs-test 改名', execute: true }, { rows: [row()] });
    assert.deepEqual(seq(h), ['GET coupon/templates/v2', 'GET coupon/promotion_channels', 'GET coupon/auto/min_discount_fans_exclusive', 'GET coupon/auto/min_discount_fans_exclusive', 'PUT coupon/templates/edit', 'GET coupon/templates/v2']);
    assert.equal(h.seen[4].rawBody, BODY_RENAMED);
    assert.deepEqual(h.seen[2].query, { claim_start_ts_second: String(START), claim_end_ts_second: String(END), threshold_amount_fen: '0' });
    assert.equal(h.seen[3].query.threshold_amount_fen, '1');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, it.readBack.unverified, it.readBack.mismatched], ['VERIFIED_SUCCESS', 0, 1, TID, [], []]);
    assert.ok(it.readBack.matched.includes('template_id') && it.readBack.matched.includes('total_stock') && it.readBack.matched.includes('activity_name'));
    assert.deepEqual(it.state.activityName, { before: 'xhs-test 满100减10', after: 'xhs-test 改名' });
    assert.equal(it.state.exposure.maxYuan, '10000.00');
    assert.equal(it.undo, `xhs coupon-edit --template-id ${TID} --activity-name "xhs-test 满100减10" --execute`);
    assert.equal(r.stopped, null);
    assert.deepEqual(it.request.body.essential_info, { activity_name: 'xhs-test 改名', promotion_channel: 1001, template_id: TID });
    const shown = JSON.stringify(r);
    for (const secret of ['SELLER-SECRET-1', 'CREATOR-SECRET-1', 'Creator Secret Name', 'example.invalid']) assert.equal(shown.includes(secret), false, secret);
});

test('execute (领取中): stock and per-person limit may go up; the exposure is the new stock × the face value; going down, or unlimited → limited, is STATE_CONFLICT with the page\'s words and nothing is sent', async () => {
    const up = await run({ 'total-stock': '2000', 'per-user': '2', execute: true }, { rows: [ongoing()] });
    assert.deepEqual([up.it.outcome, up.it.state.exposure.maxYuan, up.it.state.perUser, up.it.state.cannotRestore.length, 'undo' in up.it], ['VERIFIED_SUCCESS', '20000.00', { before: 1, after: 2 }, 2, false]);
    const down = await run({ 'total-stock': '999', execute: true }, { rows: [ongoing()] });
    assert.deepEqual([down.it.outcome, down.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(down.it.detail, /进行中限量时发行总量只能增加不能减少/);
    const limited = await run({ 'total-stock': '10', execute: true }, { rows: [ongoing({ claim_limit: { claim_amount_info: { total_stock: -1 } } })] });
    assert.deepEqual([limited.it.outcome, limited.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(limited.it.detail, /原来不限量，页面不给改成限量/);
    const unl = await run({ 'total-stock': 'unlimited', execute: true }, { rows: [ongoing()] });
    assert.equal(unl.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(unl.it.state.exposure.unlimited, true);
    assert.match(unl.it.state.exposure.words, /不限量/);
    assert.equal(unl.st.writes[0].body.amount_config.total_stock, -1);
});

test('execute: the claim window and the face value of a 待领取 template change as one form; the use window that followed the claim window follows it', async () => {
    const { st, it } = await run({ 'claim-to': '2026-12-01 00:00:00', discount: '20', execute: true }, { rows: [row()] });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    const b = st.writes[0].body;
    assert.deepEqual([b.claim_time_config.claim_end_ts_second, b.use_time_config.use_end_ts_second, b.grads_discount.discount_moneys[0]], [ts('2026-12-01 00:00:00'), ts('2026-12-01 00:00:00'), { threshold_amount_fen: 10000, discount_amount_fen: 2000 }]);
    assert.equal(it.undo, `xhs coupon-edit --template-id ${TID} --claim-from "2026-10-10 00:00:00" --claim-to "2026-11-09 00:00:00" --threshold 100 --discount 10 --execute`);
});

test('execute: 48 reads the 新客券 floor and the overlap with its own template id excluded; 1001 reads the fans floor; both are refused with the page\'s words when they say no', async () => {
    const ok48 = await run({ 'total-stock': '2000', execute: true }, { rows: [row48()], minDiscount: 200 });
    assert.equal(ok48.it.outcome, 'VERIFIED_SUCCESS');
    const reads = ok48.h.seen.filter((s) => s.pathname.endsWith('/newcomer/template'));
    assert.deepEqual(reads[0].query, { claim_start_ts_second: String(START), claim_end_ts_second: String(END), template_id: TID });
    const overlap = await run({ 'total-stock': '2000', execute: true }, { rows: [row48()], minDiscount: 200, newcomer: { basic_info: { template_id: OTHER_ID } } });
    assert.deepEqual([overlap.it.outcome, overlap.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(overlap.it.detail, /同一时间最多只能生效一张券/);
    const floor = await run({ 'discount': '1', execute: true }, { rows: [row48()], minDiscount: 200 });
    assert.match(floor.it.detail, /立减面额需高于2.00元/);
    const fans = { discount_info: { discount_type: 0, discount_amount_fen: 500, threshold_amount_fen: 0 }, basic_info: { template_id: OTHER_ID } };
    const beats = await run({ 'total-stock': '2000', execute: true }, { rows: [row({ discount_info: { threshold_amount_fen: 0, discount_amount_fen: 1000 } })], fansZero: fans });
    assert.deepEqual([beats.it.outcome, beats.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(beats.it.detail, /当前券的减免金额需要小于等于5元/);
});

test('execute: the 5折 confirm needs --ack-low-discount; a template of an unreadable shape (the validators\' read without the page\'s field) stops the run before anything is sent', async () => {
    const low = { discount_info: { threshold_amount_fen: 10000, discount_amount_fen: 6000 } };
    const refusedRun = await run({ 'activity-name': 'n', execute: true }, { rows: [row(low)] });
    assert.deepEqual([refusedRun.it.outcome, refusedRun.st.writes.length], ['STATE_CONFLICT', 0]);
    const acked = await run({ 'activity-name': 'n', 'ack-low-discount': true, execute: true }, { rows: [row(low)] });
    assert.equal(acked.it.outcome, 'VERIFIED_SUCCESS');
    const odd = await run({ 'total-stock': '2000', execute: true }, { rows: [row48()], minDiscountShape: {} });
    assert.deepEqual([odd.it.outcome, odd.it.notSent, odd.st.writes.length], ['FAILED', true, 0]);
    assert.match(odd.it.detail, /min_discount/);
});

test('execute: not found, ended, a channel the page offers no 编辑 for, 粉丝专享券, a body that would change what was not asked → STATE_CONFLICT; nothing to change → NO_CHANGE_NEEDED', async () => {
    const cases = [
        [{ rows: [] }, /no template has the id/], [{ rows: [row({ basic_info: { display_status: 3 } })] }, /页面只给 待领取 \/ 领取中 编辑|offers 编辑 only for 待领取/],
        [{ rows: [row({ basic_info: { promotion_channel: 40 } })] }, /offers no 编辑 for channel 40/], [{ rows: [row({ basic_info: { promotion_channel: 20 } })] }, /粉丝专享券/],
        [{ rows: [row({ basic_info: { use_time_config: { use_end_ts_second: END + 86400 } } })] }, /use_end_ts_second/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st } = await run({ 'total-stock': '2000', execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length], ['STATE_CONFLICT', 0]);
        assert.match(it.detail, re);
    }
    const same = await run({ 'total-stock': '1000', 'activity-name': 'xhs-test 满100减10', execute: true }, { rows: [row()] });
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
});

test('execute: a platform that answers ok and keeps the old terms → ACCEPTED_UNVERIFIED with both values and the recheck; one that says no → FAILED; one that loses the answer → INDETERMINATE; the PUT is sent once', async () => {
    const ignored = await run({ 'total-stock': '2000', execute: true }, { rows: [row()], ignoreWrite: true });
    assert.deepEqual([ignored.it.outcome, ignored.st.writes.length, ignored.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(ignored.it.readBack.mismatched, [{ field: 'total_stock', requested: 2000, observed: 1000 }]);
    assert.match(ignored.it.recheck, /xhs coupon --template-id/);
    const no = await run({ 'total-stock': '2000', execute: true }, { rows: [row()], say: { code: -1, success: false, msg: '库存不合法', data: null } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.st.writes.length], ['FAILED', 1, 1]);
    assert.match(no.it.detail, /库存不合法/);
    const lost = await run({ 'total-stock': '2000', execute: true }, { rows: [row()], lose: true });
    assert.deepEqual([lost.it.outcome, lost.st.writes.length], ['INDETERMINATE', 1]);
    assert.match(lost.it.recheck, /xhs coupon --template-id/);
});

test('execute: a read that lags the write is read again with a wait (the PUT is not repeated); a field the platform moves on its own is a mismatch, not a success', async () => {
    const lag = await run({ 'total-stock': '2000', execute: true }, { rows: [row()], lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    // a platform that clamps the per-person limit: the read-back shows another value than the body asked
    const p = couponPlatform({ rows: [row()] });
    const inner = p.handler;
    const h = couponHarness((r) => {
        const out = inner(r);
        if (r.method === 'PUT') p.st.rows.get(TID).claim_limit.claim_amount_info.user_claim_total_amount = 5;
        return out;
    });
    const out = await cmd.run({ 'template-id': TID, 'total-stock': '2000', execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(out.result.items[0].readBack.mismatched.map((m) => m.field), ['user_claim_total_amount']);
});

test('usage: an id and at least one change are required and checked before anything is read; --claim-from must be before --claim-to; a write never goes over direct HTTP', async () => {
    for (const opts of [{}, { 'template-id': TID }, { 'total-stock': '5' }, { 'template-id': '../x', 'total-stock': '5' }, { 'template-id': TID, 'total-stock': '0' }, { 'template-id': TID, 'auto-renew': 'maybe' },
        { 'template-id': TID, 'claim-from': '2026-11-01 00:00:00', 'claim-to': '2026-10-01 00:00:00' }, { 'template-id': TID, 'claim-from': '2026-11-01 00:00:00', 'claim-to': '2026-11-01 00:00:00' },
        { 'template-id': TID, 'use-days': '2', 'use-same-as-claim': true }]) {
        const p = couponPlatform({ rows: [row()] });
        const h = couponHarness(p.handler);
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    for (const [o, env] of [[{ transport: 'http' }, {}], [{}, { XHS_TRANSPORT: 'http' }]]) {
        const p = couponPlatform({ rows: [row()] });
        const h = couponHarness(p.handler);
        h.ctx.env = env;
        await assert.rejects(() => cmd.run({ 'template-id': TID, 'total-stock': '5', execute: true, ...o }, h.ctx), usage, JSON.stringify([o, env]));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('helpers: yuanText formats 分 as 元 with two decimals; editUndo gives the way back for what can go back and names what cannot', () => {
    assert.deepEqual([yuanText(0), yuanText(5), yuanText(1050), yuanText(99000000), yuanText(-250)], ['0.00', '0.05', '10.50', '990000.00', '-2.50']);
    const before = parse({}).terms;
    const u = editUndo({ id: TID, before, changes: { activityName: 'n', totalStock: { type: true, amount: 5 }, perUser: { type: true, amount: 5 }, use: { type: 1 }, autoRenewal: true, autoRemindOpen: false }, status: STATUS.WAITING });
    assert.equal(u.command, `xhs coupon-edit --template-id ${TID} --activity-name "xhs-test 满100减10" --total-stock 1000 --per-user 1 --use-same-as-claim --auto-renew off --remind on --execute`);
    assert.deepEqual(u.cannotRestore, []);
    const g = editUndo({ id: TID, before, changes: { totalStock: { type: true, amount: 5 }, perUser: { type: false } }, status: STATUS.ONGOING });
    assert.equal(g.command, null);
    assert.equal(g.cannotRestore.length, 2);
    const rel = editUndo({ id: TID, before: parse(row39()).terms, changes: { use: { type: 2, relativeDays: 1 } }, status: STATUS.WAITING });
    assert.match(rel.command, /--use-days 3/);
    const unl = editUndo({ id: TID, before: parse({ claim_limit: { claim_amount_info: { total_stock: -1 } } }).terms, changes: { totalStock: { type: true, amount: 5 } }, status: STATUS.WAITING });
    assert.match(unl.command, /--total-stock unlimited/);
    assert.deepEqual(editGate({ promotion_channel: 1001, status: 2 }), {});
    assert.equal(exposureOf(buildCouponBody(rowToForm(parse(row39())), { kind: 'edit', templateId: TID, frontendVersion: '' })).maxYuan, '20000.00');
    const nocap = parse(row39({ discount_info: { max_discount_amount_fen: 0 } }));
    assert.match(exposureOf(buildCouponBody(rowToForm(nocap), { kind: 'edit', templateId: TID, frontendVersion: '' })).note, /no ceiling/);
    assert.equal(DISCOUNT_TYPE.DISCOUNT, 1);
});

test('through the CLI: the preview needs no browser; no change, a bad id and --transport http exit 2 without touching it; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const pre = await cli(['coupon-edit', '--template-id', TID, '--total-stock', '2000'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.amount_config.total_stock, 2000);
        for (const argv of [['coupon-edit'], ['coupon-edit', '--template-id', TID], ['coupon-edit', '--template-id', '../x', '--total-stock', '5'],
            ['coupon-edit', '--template-id', TID, '--total-stock', '5', '--transport', 'http', '--execute'], ['coupon-edit', '--template-id', TID, '--total-stock', '5', '--force']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  coupon-edit /);
        assert.match((await cli(['coupon-edit', '--help'], {})).stdout, /The page saves the whole form/);
    } finally { await chrome.close(); }
});

// ════════ the rebuild, edge by edge ════════

test('rowToForm, the edges the page\'s own code has: a member type is required for 39 as for 48; a claim start of 0 is no window; stage stocks of any non-null shape are refused; a day stock is daily only above 0; a relative use time of 0 seconds is 0 days', () => {
    const noMember = row39();
    delete noMember.claim_limit.claim_member_limit_type;
    assert.throws(() => rowToForm(readTemplateRow(noMember)), /claim_member_limit_type/);
    assert.throws(() => rowToForm(parse({ basic_info: { claim_time_config: { claim_start_ts_second: 0 } } })), /no claim window/);
    assert.doesNotThrow(() => rowToForm(parse({ basic_info: { claim_time_config: { claim_start_ts_second: 1, claim_end_ts_second: 3 } } })));
    for (const bad of ['x', {}, 5, true, [1]]) assert.throws(() => rowToForm(parse({ claim_limit: { claim_amount_info: { stage_release_stocks: bad } } })), /stage_release_stocks/, JSON.stringify(bad));
    assert.doesNotThrow(() => rowToForm(parse({ claim_limit: { claim_amount_info: { stage_release_stocks: null } } })));
    assert.equal(rowToForm(parse({ claim_limit: { claim_amount_info: { day_stock: 0 } } })).amount.stockType, STOCK_TYPE.UNLIMITED);
    const one = rowToForm(parse({ claim_limit: { claim_amount_info: { day_stock: 1 } } }));
    assert.deepEqual([one.amount.stockType, one.amount.dayStock], [STOCK_TYPE.DAILY, 1]);
    assert.equal(rowToForm(parse({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 0 } } })).use.relativeDays, 0);
    assert.equal(rowToForm(parse({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 86400 } } })).use.relativeDays, 1);
    // only the fans coupon\'s 排除渠道 marker makes the scope that; a flag on another channel is nothing
    assert.equal(rowToForm(parse({ use_limit: { exclude_channel: true } })).couponType, SCOPE.STORE);
    // the member type is read only where the page\'s control is visible
    assert.equal(rowToForm(parse({ claim_limit: { claim_member_limit_type: 5 } })).memberLimit, undefined);
    assert.equal(rowToForm(parse(row39())).memberLimit, 1);
});

test('the page\'s enums are the bundle\'s (promotionark 3211.074c66f3.js 模块 77521 / 62902, 1166.1870d9f4.js 模块 46128, 31250): channels, labels, scopes, statuses, use types, stock types, member types and options, the limits', () => {
    assert.deepEqual({ ...CHANNEL }, {
        TARGET_CROWD: 100, AUTO: 1001, RED_BRAND_LIVE: 11, COUPON_SENDER_LIVE: 13, FANS_STORE: 20, SELLER_CRM: 25, CUSTOMER_SERVICE: 26, CART_SURPRISE: 39, REPEAT_PURCHASE: 42,
        NEW_CUSTOMER: 48, LIVING_NEW_CUSTOMER: 67, CHAT_EXCLUSIVE: 69, SURPRISE: 2, SHARE_ORDER: 40, NEWCOMER_ENVELOPE: 49, POINT_EXCHANGE: 44, GROUP_NEW_CUSTOMER: 62, DAILY_COUPON: 78,
    });
    assert.deepEqual({ ...CHANNEL_LABEL }, {
        1001: '全网自动推广券', 100: '定向人群优惠券', 11: '直播间专享券（自动发放）', 13: '直播间专享券（任务发放）', 20: '粉丝专享券', 25: '店铺CRM', 26: '客服发券', 39: '购物车惊喜券',
        42: '复购券', 48: '店铺新客券', 67: '店播新人券', 69: '群聊专享券', 2: '惊喜薯券', 40: '晒单有礼', 49: '新人红包', 44: '积分兑换券', 62: '群聊新人券', 78: '天天领券',
    });
    assert.deepEqual([...CREATE_CHANNELS], [1001, 48]);
    assert.deepEqual([...PAGE_EDIT_CHANNELS], [1001, 11, 13, 48, 20, 42, 100, 39, 67, 25, 69, 26]);
    assert.deepEqual([...END_HIDDEN_CHANNELS], [40, 2, 49]);
    assert.deepEqual(Object.keys(END_BLOCKED_WORDS).map(Number).sort((a, b) => a - b), [44, 62, 78]);
    assert.deepEqual([...PER_USER_ONE_CHANNELS], [20, 48, 67]);
    assert.deepEqual({ ...STATUS }, { WAITING: 1, ONGOING: 2, FINISHED: 3, FINISHED_ALT: 4 });
    assert.deepEqual({ ...STATUS_WORDS }, { 1: '待领取', 2: '领取中', 3: '已结束', 4: '已结束' });
    assert.deepEqual({ ...SCOPE }, { STORE: 0, GOODS: 1, STORE_EXCLUDE_CHANNEL: 2 });
    assert.deepEqual({ ...DISCOUNT_TYPE }, { REDUCE: 0, DISCOUNT: 1 });
    assert.deepEqual({ ...USE_TIME_TYPE }, { ABSOLUTE: 1, RELATIVE: 2 });
    assert.deepEqual({ ...USE_TYPE }, { SAME_AS_CLAIM: 1, RELATIVE_DAYS: 2 });
    assert.deepEqual({ ...CLAIM_TYPE }, { LONG_TERM: 1, CUSTOM: 2 });
    assert.deepEqual({ ...DISTRIBUTION }, { AUTO: 1, MANUAL_TASK: 2 });
    assert.deepEqual({ ...STOCK_TYPE }, { UNLIMITED: 0, DAILY: 1, STAGED: 2 });
    assert.deepEqual({ ...MEMBER }, { NEW: 5, OLD: 6, ALL: 1 });
    assert.deepEqual({ ...MEMBER_OPTIONS }, { 39: [5, 6, 1], 48: [5] });
    assert.deepEqual([MAX_NAME_UNITS, MAX_NAME_UNITS_LIVE, MAX_YUAN, MAX_ITEMS], [50, 30, 990000, 20]);
    assert.deepEqual([...AUTO_FLOOR_CHANNELS], [1001, 100]);
});

test('beijingDayStartTs is the start of the Beijing day at every hour (including the last one before midnight), and yuanText leaves what is not whole 分 as it is', () => {
    const midnight = ts('2026-10-08 00:00:00');
    for (const hhmmss of ['00:00:00', '00:00:01', '12:00:00', '15:59:59', '16:00:00', '23:00:00', '23:59:59']) assert.equal(beijingDayStartTs(ts(`2026-10-08 ${hhmmss}`)), midnight, hhmmss);
    assert.equal(beijingDayStartTs(midnight - 1), midnight - 86400);
    assert.equal(yuanText(1.5), '1.5');
    assert.equal(yuanText('x'), 'x');
});

test('bypassFlagIn finds a continue flag in an array at any index and in any depth, by the page\'s own words, and reports where', () => {
    assert.equal(bypassFlagIn({ list: [{ ok: 1 }, { ignoreWarning: true }] }), 'list[1].ignoreWarning');
    assert.equal(bypassFlagIn([{ a: 1 }, { b: { skip: 1 } }]), '[1].b.skip');
    assert.equal(bypassFlagIn({ a: [[{ bypassX: 1 }]] }), 'a[0][0].bypassX');
    assert.equal(bypassFlagIn({ a: [1, 2, 3], b: 'force', c: null }), null);
    assert.equal(bypassFlagIn(null), null);
    assert.equal(bypassFlagIn('forceX'), null);
});

// ════════ the validators, at their edges ════════

test('discountProblems at the edges of 满减: a discount equal to the threshold is "too big" not "not below the threshold"; 1 元 thresholds; 990000 as a discount; the 1% / 2% / 70% lines exactly', () => {
    const f = (threshold, discount, channel = 1001) => ({ channel, couponType: SCOPE.STORE, discount: { type: 0, moneys: [{ threshold, discount }], rates: [] } });
    assert.deepEqual(discountProblems(f(1, 2)), ['门槛金额需大于优惠金额']);
    assert.match(discountProblems(f(10, 10))[0], /优惠力度过大/);
    assert.match(discountProblems(f(1, 1))[0], /优惠力度过大/);
    assert.deepEqual(discountProblems(f(0, 990000)), []);
    assert.deepEqual(discountProblems(f(0, 990000, 42)), []);
    assert.deepEqual(discountProblems(f(100, 1)), [], '1 % of 100 is 1: exactly on the line');
    assert.match(discountProblems(f(101, 1))[0], /优惠力度过小/);
    assert.deepEqual(discountProblems(f(100, 2, 42)), [], '2 % of 100 is 2');
    assert.match(discountProblems(f(101, 2, 42))[0], /优惠力度过小.*30%～98%/);
    assert.deepEqual(discountProblems(f(1000, 700)), [], '70 % exactly');
    assert.match(discountProblems(f(1000, 701, 42))[0], /优惠力度过大.*30%～98%/);
    // 购物车惊喜券: the same lines
    const g = (threshold, discount) => f(threshold, discount, 39);
    assert.match(discountProblems(g(1000, 701))[0], /优惠力度过大, 购物车惊喜券折扣比例需为30%～99%, 减额可填写的区间为¥10～¥700/);
    assert.deepEqual(discountProblems(g(1000, 700)), []);
    assert.match(discountProblems(g(1, 1))[0], /优惠力度过大/);
    assert.match(discountProblems(g(101, 1))[0], /优惠力度过小/);
    assert.deepEqual(discountProblems(g(100, 1)), []);
    assert.deepEqual(discountProblems(g(0, 5)), []);
    // 店播新人券: threshold 0 has no ratio; 1 元 with a discount of 1 is more than half
    assert.deepEqual(discountProblems(f(0, 5, 67)), []);
    assert.deepEqual(discountProblems(f(1, 1, 67)), ['店播新人券 优惠最高为5折']);
    // the 新客券 floor: the comparison is on the 元 text of the floor (101 分 is 1.01 元)
    const n = (discount) => ({ channel: 48, couponType: SCOPE.STORE, discount: { type: 0, moneys: [{ threshold: 0, discount }], rates: [] } });
    assert.deepEqual(discountProblems(n(1), { newcomerMinFen: 101 }), ['优惠力度过小，立减面额需高于1.01元']);
    assert.deepEqual(discountProblems(n(2), { newcomerMinFen: 101 }), []);
    assert.deepEqual(discountProblems(n(2), { newcomerMinFen: 200 }), [], 'a discount equal to the floor passes');
});

test('discountProblems (折扣券) at its edges: thresholds 0 and 10, a cap of 1, percents 30 / 31 / 98 / 99, 67\'s half, and a list that is not one row', () => {
    const f = (threshold, discount, maxDiscount, channel = 39) => ({ channel, couponType: 0, discount: { type: 1, moneys: [], rates: [{ threshold, discount, maxDiscount }] } });
    assert.deepEqual(discountProblems(f(0, 85, 20)), ['金额应在10元以上'], 'a threshold of 0 is not "not a whole number": it is below 10');
    assert.deepEqual(discountProblems(f(10, 85, 20)), []);
    assert.deepEqual(discountProblems(f(50, 85, 1, 42)), []);
    assert.deepEqual(discountProblems(f(50, 30, 5)), []);
    assert.deepEqual(discountProblems(f(50, 99, 5)), []);
    assert.deepEqual(discountProblems(f(50, 30, 5, 42)), []);
    assert.deepEqual(discountProblems(f(50, 98, 5, 42)), []);
    assert.deepEqual(discountProblems(f(50, 99, 5, 42)), ['折扣比例需要是 30 ～ 98 的整数']);
    assert.deepEqual(discountProblems(f(50, 29, 5, 42)), ['折扣比例需要是 30 ～ 98 的整数']);
    assert.deepEqual(discountProblems(f(50, 85.5, 5, 42)), ['折扣比例需要是 30 ～ 98 的整数']);
    assert.deepEqual(discountProblems(f(50, 50, 5, 67)), []);
    assert.deepEqual(discountProblems(f(50, 51, 5, 67)), ['店播新人券 优惠最高为5折']);
    assert.deepEqual(discountProblems({ channel: 39, couponType: 0, discount: { type: 1, moneys: [], rates: [] } }), ['折扣券只能配置一档']);
    assert.deepEqual(discountProblems({ channel: 39, couponType: 0, discount: { type: 1, moneys: [], rates: undefined } }), ['折扣券只能配置一档']);
    assert.deepEqual(discountProblems({ channel: 39, couponType: 0, discount: { type: 1, moneys: [], rates: [{ threshold: 50, discount: 85, maxDiscount: 5 }, { threshold: 60, discount: 80, maxDiscount: 5 }] } }), ['折扣券只能配置一档']);
});

test('useTimeProblems at its edges: a negative or zero number of days, and 39\'s own three choices', () => {
    const f = (relativeDays, channel = 1001) => ({ channel, use: { type: USE_TYPE.RELATIVE_DAYS, relativeDays } });
    assert.deepEqual(useTimeProblems(f(-1)), ['请选择可用时间']);
    assert.deepEqual(useTimeProblems(f(undefined)), ['请选择可用时间']);
    assert.deepEqual(useTimeProblems(f(3, 39)), []);
    assert.deepEqual(useTimeProblems(f(1, 39)), []);
    assert.deepEqual(useTimeProblems(f(0.5, 39)), ['请输入正整数']);
    assert.deepEqual(useTimeProblems(f(0.25, 1001)), ['请输入正整数']);
    assert.deepEqual(useTimeProblems(f(1, 1001)), []);
});

test('the per-day limit, the scope\'s items and the 5折 line are held at their edges', () => {
    const f = (day) => ({ channel: 1001, amount: { totalStock: { type: false }, perUserTotal: { type: false }, perUserDay: day } });
    assert.deepEqual(stockProblems(f({ type: true, amount: 1 })), []);
    assert.deepEqual(stockProblems(f({ type: true, amount: 2 })), []);
    assert.deepEqual(stockProblems(f({ type: true, amount: '2' })), ['每人每日限领请输入正整数']);
    assert.deepEqual(stockProblems(f({ type: true, amount: 1.5 })), ['每人每日限领请输入正整数']);
    assert.deepEqual(stockProblems(f({ type: false })), []);
    const goods = (itemLimit) => ({ couponType: SCOPE.GOODS, itemLimit });
    assert.deepEqual(formProblems({ ...rowToForm(parse({})), couponType: SCOPE.GOODS, itemLimit: undefined }, { formType: 'create', nowTs: NOW_TS }), ['请选择商品']);
    assert.deepEqual(formProblems({ ...rowToForm(parse({})), couponType: SCOPE.GOODS, itemLimit: { allowedItemIds: [] } }, { formType: 'create', nowTs: NOW_TS }), ['请选择商品']);
    assert.deepEqual(formProblems({ ...rowToForm(parse({})), couponType: SCOPE.GOODS, itemLimit: { allowedItemIds: ['i1'] } }, { formType: 'create', nowTs: NOW_TS }), []);
    assert.deepEqual(formProblems({ ...rowToForm(parse({})), couponType: SCOPE.GOODS, itemLimit: undefined }, { formType: 'edit', status: 1, initial: rowToForm(parse({})), nowTs: NOW_TS }), [], 'an edit adds items, it does not need any');
    assert.equal(goods(undefined).couponType, SCOPE.GOODS);
    // the confirm: 0 < ratio < 0.5 — a ratio of exactly 0 (the discount is the whole threshold) asks for no confirmation
    const r = (threshold, discount) => ({ discount: { type: 0, moneys: [{ threshold, discount }], rates: [] } });
    assert.equal(needsLowDiscountConfirm(r(100, 100)), false);
    assert.equal(lowDiscountRatio(r(100, 100)), 0);
    assert.equal(lowDiscountRatio({ discount: { type: 0, moneys: [], rates: [] } }), null);
    assert.equal(lowDiscountRatio({ discount: { type: 1, moneys: [], rates: [] } }), null);
    assert.equal(lowDiscountRatio({ discount: { type: 1, moneys: [], rates: [{ threshold: 50, discount: 150, maxDiscount: 5 }] } }), 1, 'the page starts the minimum from 1');
    assert.equal(lowDiscountRatio(r(100, 5)), 0.95);
});

test('autoFloorProblem skips a row it cannot compute and says the page\'s 折 text (the page strips trailing zeros of the percent: 90 → 9, 85 → 85)', () => {
    assert.equal(autoFloorProblem([{ threshold: 'x', discount: 5 }], { minDiscountAmount: 1, minDiscountRatio: 0.9 }), undefined);
    assert.equal(autoFloorProblem([{ threshold: 100, discount: undefined }], { minDiscountAmount: 1, minDiscountRatio: 0.9 }), undefined);
    const auto = (ratio) => ({ minDiscountAmount: 0, minDiscountRatio: ratio, fullMinusId: 'c0ffee00c0ffee00c0ffee78' });
    assert.match(autoFloorProblem([{ threshold: 100, discount: 20 }], auto(0.9)), /折扣率需要小于等于9折。.*折扣率为9折/);
    assert.match(autoFloorProblem([{ threshold: 100, discount: 20 }], auto(0.85)), /折扣率需要小于等于85折。.*折扣率为85折/);
    assert.match(autoFloorProblem([{ threshold: 100, discount: 5 }], auto(0.96)), /折扣率需要小于等于96折/);
    assert.equal(autoFloorProblem([{ threshold: 100, discount: 10 }], auto(0.9)), undefined, 'the same pay fraction is not more generous');
    assert.equal(autoFloorProblem([{ threshold: 0, discount: 5 }], { minDiscountAmount: 5, noThresholdId: 'x', minDiscountRatio: 0 }), undefined, 'the same amount passes');
});

// ════════ the reactions and the builder, at their edges ════════

test('normalizeForm / expirationAllowed at their lines: 到期提醒 from exactly 48 hours, 自动续期 from exactly 720; a live channel without 长期 is judged by its window; status 1 and 2 are open, 3 is not', () => {
    const base = rowToForm(parse({ basic_info: { auto_renew_open: true, auto_remind_open: true } }));
    const at = (hours, over = {}) => normalizeForm({ ...base, claim: { startTs: START, endTs: START + hours * 3600 }, ...over });
    assert.deepEqual(at(48).expiration, { autoRenewal: false, autoRemindOpen: true });
    assert.deepEqual(at(47).expiration, { autoRenewal: false, autoRemindOpen: false });
    assert.deepEqual(at(720).expiration, { autoRenewal: true, autoRemindOpen: true });
    assert.deepEqual(at(719).expiration, { autoRenewal: false, autoRemindOpen: true });
    // a live channel's template that is not 长期 has a window like any other; 长期 has none to judge
    const liveCustom = (hours) => normalizeForm({ ...base, channel: 11, claim: { type: CLAIM_TYPE.CUSTOM, startTs: START, endTs: START + hours * 3600 } });
    assert.deepEqual(liveCustom(24).expiration, { autoRenewal: false, autoRemindOpen: false });
    assert.deepEqual(expirationAllowed({ channel: 11, claim: { type: CLAIM_TYPE.CUSTOM, startTs: START, endTs: START + 24 * 3600 } }), { autoRenewal: false, autoRemind: false, hours: 24 });
    assert.deepEqual(expirationAllowed({ channel: 1001, claim: { type: CLAIM_TYPE.LONG_TERM, startTs: START, endTs: START + 24 * 3600 } }), { autoRenewal: false, autoRemind: false, hours: 24 }, 'only the live channel has 长期');
    assert.deepEqual(expirationAllowed({ channel: 11, claim: { type: CLAIM_TYPE.LONG_TERM, startTs: START, endTs: START + 24 * 3600 } }).hours, Infinity);
    // the status: 待领取 and 领取中 and "not known yet" (a create) are open; 已结束 is not
    const form = { channel: 1001, claim: { startTs: START, endTs: START + 100 * 3600 } };
    for (const [status, open] of [[undefined, true], [STATUS.WAITING, true], [STATUS.ONGOING, true], [STATUS.FINISHED, false], [0, false]]) {
        assert.equal(expirationAllowed(form, { status }).autoRemind, open, String(status));
        assert.equal(normalizeForm({ ...base, claim: form.claim }, { status }).expiration.autoRemindOpen, open, String(status));
    }
    // a window of only one end has no hours
    assert.equal(expirationAllowed({ channel: 1001, claim: { startTs: START } }).hours, 0);
    assert.equal(normalizeForm({ ...base, claim: { startTs: undefined, endTs: END } }).expiration.autoRenewal, false);
    assert.equal(normalizeForm({ ...base, claim: { startTs: START, endTs: undefined } }).expiration.autoRenewal, false);
});

test('planEdit: 到期提醒 may be asked on from exactly 48 hours and by a template that is waiting or ongoing', () => {
    const win = (hours, status) => row({ basic_info: { display_status: status, auto_remind_open: false, claim_time_config: { claim_end_ts_second: START + hours * 3600 }, use_time_config: { use_end_ts_second: START + hours * 3600 } } });
    for (const status of [1, 2]) {
        const r = plan(win(48, status), { autoRemindOpen: true });
        assert.deepEqual(r.problems, [], `status ${status}`);
        assert.equal(r.body.advanced_config.auto_remind_open, true);
    }
    assert.ok(plan(win(47, 1), { autoRemindOpen: true }).problems.some((p) => /不少于 48 小时/.test(p)));
    // …and off is always allowed
    assert.deepEqual(plan(win(100, 1), { autoRemindOpen: false }).problems, []);
});

test('buildCouponBody at its branches: a live channel is sent as 13 only for the manual task, 长期 only for a live channel, no use time when the form has none, a zero-day relative use time is 0 seconds, scope markers and the crowd', () => {
    const f = (over) => ({ ...rowToForm(parse({})), ...over });
    const body = (form) => buildCouponBody(form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    assert.equal(body(f({ channel: 1001, distributionType: DISTRIBUTION.MANUAL_TASK })).essential_info.promotion_channel, 1001);
    assert.equal(body(f({ channel: 11, distributionType: DISTRIBUTION.AUTO })).essential_info.promotion_channel, 11);
    assert.equal(body(f({ channel: 11, distributionType: DISTRIBUTION.MANUAL_TASK })).essential_info.promotion_channel, 13);
    assert.equal(body(f({ channel: 1001, claim: { type: CLAIM_TYPE.LONG_TERM, startTs: START, endTs: END } })).advanced_config.long_time_valid, false);
    assert.equal(body(f({ channel: 11, claim: { type: CLAIM_TYPE.CUSTOM, startTs: START, endTs: END } })).advanced_config.long_time_valid, false);
    assert.equal(body(f({ channel: 11, claim: { type: CLAIM_TYPE.LONG_TERM, startTs: START, endTs: END } })).advanced_config.long_time_valid, true);
    assert.equal('use_time_config' in body(f({ use: undefined })), false);
    assert.equal('use_time_config' in body(f({ use: { type: undefined } })), false);
    assert.deepEqual(body(f({ use: { type: USE_TYPE.RELATIVE_DAYS, relativeDays: 0 } })).use_time_config, { use_time_type: 2, valid_seconds_after_claim: 0 });
    assert.deepEqual(body(f({ use: { type: USE_TYPE.RELATIVE_DAYS, relativeDays: 2 } })).use_time_config, { use_time_type: 2, valid_seconds_after_claim: 172800 });
    // the 排除渠道 scope belongs to the fans coupon alone; items only to a GOODS scope that has them
    assert.equal('item_limit' in body(f({ channel: 20, couponType: SCOPE.STORE })), false);
    assert.deepEqual(body(f({ channel: 20, couponType: SCOPE.STORE_EXCLUDE_CHANNEL })).item_limit, { applicable_scope: 2 });
    assert.equal('item_limit' in body(f({ channel: 1001, couponType: SCOPE.STORE_EXCLUDE_CHANNEL })), false);
    assert.equal('item_limit' in body(f({ couponType: SCOPE.GOODS, itemLimit: undefined })), false);
    assert.equal('item_limit' in body(f({ couponType: SCOPE.STORE, itemLimit: { allowedItemIds: ['i1'] } })), false);
    assert.deepEqual(body(f({ couponType: SCOPE.GOODS, itemLimit: { allowedItemIds: ['i1'] } })).item_limit, { allowed_item_ids: ['i1'] });
    // the crowd belongs to 复购券 and 定向人群优惠券 and is sent only when chosen
    assert.equal('user_limit' in body(f({ channel: 1001, directedCrowd: 'crowd-1' })), false);
    assert.equal('user_limit' in body(f({ channel: 42, directedCrowd: undefined })), false);
    assert.deepEqual(body(f({ channel: 100, directedCrowd: 'crowd-1' })).user_limit, { crow_ids: ['crowd-1'] });
    // a member limit goes into both keys; a stage list into amount_config only when the stock type says so
    assert.deepEqual(body(f({ memberLimit: 6 })).user_member_limit, { use_member_limit_type: 6, claim_member_limit_type: 6 });
    const staged = body(f({ amount: { ...f({}).amount, stockType: STOCK_TYPE.STAGED, stageReleaseStocks: [{ a: 1 }] } }));
    assert.equal('stage_release_stocks' in staged.amount_config, false, 'the staged form is not built: its list is never sent');
});

test('termsOfBody for a 折扣券 and for a relative use time, from the body the page sends; exposureOf with a cap of one 分 is still a cap', () => {
    const p = parse(row39());
    const { form } = openEditForm(p, { activityName: 'x' });
    const body = buildCouponBody(form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    const t = termsOfBody(body);
    assert.deepEqual([t.discount_type, t.threshold_amount_fen, t.discount_rate, t.max_discount_amount_fen, t.use_time_type, t.valid_seconds_after_claim, t.claim_member_limit_type, t.use_member_limit_type],
        [1, 5000, 850, 2000, 2, 259200, 1, 1]);
    assert.equal('discount_amount_fen' in t, false);
    assert.equal('use_start_ts_second' in t, false);
    const capOne = { ...body, grads_discount: { ...body.grads_discount, discount_rates: [{ ...body.grads_discount.discount_rates[0], max_discount_amount_fen: 1 }] } };
    assert.equal(exposureOf(capOne).faceValueYuan, '0.01');
});

test('claimTimeProblems: a start before today is the picker\'s to refuse only when it was picked, and the live channel judges by its 长期 type, not by its number alone', () => {
    const f = (over) => ({ channel: 1001, claim: { startTs: beijingDayStartTs(NOW_TS) - 3600, endTs: END }, ...over });
    assert.deepEqual(claimTimeProblems(f({}), { nowTs: NOW_TS }), [], 'not picked by default');
    assert.equal(claimTimeProblems(f({}), { nowTs: NOW_TS, picked: true }).length, 1);
    // a live channel that is not 长期 is judged like any other (start after end is refused)
    assert.deepEqual(claimTimeProblems({ channel: 11, claim: { type: CLAIM_TYPE.CUSTOM, startTs: END, endTs: START } }), ['开始时间需要小于结束时间']);
    assert.deepEqual(claimTimeProblems({ channel: 1001, claim: { type: CLAIM_TYPE.LONG_TERM, startTs: END, endTs: START } }), ['开始时间需要小于结束时间']);
    assert.deepEqual(claimTimeProblems({ channel: 11, claim: { type: CLAIM_TYPE.LONG_TERM, startTs: END, endTs: START } }), []);
});

// ════════ the registry's edit check, one rule at a time ════════

test('couponEditProblem: what the edit adds to the shared shape rules, and the 折扣券 rows, each with its own words', () => {
    const body = (rowOver, changes = { activityName: 'x' }) => buildCouponBody(openEditForm(readTemplateRow(rowOver), changes).form, { kind: 'edit', templateId: TID, frontendVersion: '' });
    const p = (f, rowOver = row()) => { const b = body(rowOver); f(b); return couponEditProblem(b); };
    assert.equal(couponEditProblem(body(row())), null);
    for (const [f, re] of [
        [(b) => { b.essential_info.extra = 1; }, /essential_info is \{activity_name, promotion_channel, template_id\}/],
        [(b) => { delete b.essential_info.template_id; }, /essential_info is \{activity_name, promotion_channel, template_id\}/],
        [(b) => { b.essential_info.template_id = 'v2'; }, /template_id must be the template's id/],
        [(b) => { b.essential_info.template_id = 'edit'; }, /template_id must be the template's id/],
        [(b) => { b.essential_info.template_id = 'ab'; }, /template_id must be the template's id/],
        [(b) => { b.essential_info.template_id = 42424242; }, /template_id must be the template's id/],
        [(b) => { b.essential_info.promotion_channel = 20; }, /promotion_channel 20 is not a channel this write sends/],
        [(b) => { b.price_risk = {}; }, /price_risk is not part of the page's edit body/],
        [(b) => { b.related_templates = []; }, /related_templates is not part of the page's edit body/],
        [(b) => { b.item_limit = { allowed_item_ids: ['i1'] }; }, /item_limit: item changes, live accounts and hosts are not built/],
        [(b) => { b.sender_limit = {}; }, /sender_limit: item changes/],
        [(b) => { b.host_limit = {}; }, /host_limit: item changes/],
        [(b) => { b.user_limit = { crow_ids: ['c1'] }; }, /user_limit belongs to 复购券 \/ 定向人群优惠券 only/],
        [(b) => { b.advanced_config.long_time_valid = true; }, /long_time_valid is true only for the live channels/],
        [(b) => { b.amount_config.stage_release_stocks = []; }, /amount_config is \{total_stock|stage_release_stocks \(分阶段发放\) is not built/],
        [(b) => { b.advanced_config.original_template_id = TID; }, /original_template_id is the copy form/],
        [(b) => { b.frontend_version = 5; }, /frontend_version must be a text/],
    ]) assert.match(p(f), re, f.toString());
    // the crowd of 复购券 / 定向人群优惠券
    for (const ch of [42, 100]) {
        const r = crowd(ch);
        assert.match(p((b) => { delete b.user_limit; }, r), /carries its crowd in user_limit/, String(ch));
        assert.match(p((b) => { b.user_limit = 'c'; }, r), /user_limit is \{crow_ids: \[one crowd id\]\}/);
        assert.match(p((b) => { b.user_limit = { crow_ids: ['a', 'b'] }; }, r), /one crowd id/);
        assert.match(p((b) => { b.user_limit = { crow_ids: 'a' }; }, r), /one crowd id/);
        assert.match(p((b) => { b.user_limit = { crow_ids: ['a'], extra: 1 }; }, r), /one crowd id/);
        assert.match(p((b) => { b.user_limit = { crow_ids: ['a b'] }; }, r), /one crowd id/);
        assert.match(p((b) => { b.user_limit = { crow_ids: [1.5] }; }, r), /one crowd id/);
        assert.equal(p((b) => { b.user_limit = { crow_ids: [4242] }; }, r), null);
    }
    // the live channels take 长期
    assert.equal(p((b) => { b.advanced_config.long_time_valid = true; }, row({ basic_info: { promotion_channel: 13 } })), null);
    assert.equal(p((b) => { b.advanced_config.long_time_valid = true; }, row({ basic_info: { promotion_channel: 11 } })), null);
    assert.match(p((b) => { b.advanced_config.long_time_valid = true; }, row({ basic_info: { promotion_channel: 25 } })), /only for the live channels/);
    // the live channels' names are held to 30
    assert.match(p((b) => { b.essential_info.activity_name = 'x'.repeat(31); }, row({ basic_info: { promotion_channel: 11 } })), /longer than the page's 30/);
    assert.match(p((b) => { b.essential_info.activity_name = 'x'.repeat(31); }, row({ basic_info: { promotion_channel: 13 } })), /longer than the page's 30/);
    assert.equal(p((b) => { b.essential_info.activity_name = 'x'.repeat(30); }, row({ basic_info: { promotion_channel: 13 } })), null);
    // 折扣券 rows
    const d = (f) => p(f, row39());
    assert.equal(d(() => {}), null);
    for (const [f, re] of [
        [(b) => { b.grads_discount.discount_moneys = [{ threshold_amount_fen: 0, discount_amount_fen: 100 }]; }, /carries no discount_moneys/],
        [(b) => { b.grads_discount.discount_moneys = 'x'; }, /carries no discount_moneys/],
        [(b) => { b.grads_discount.discount_rates = []; }, /discount_rates must be exactly one row/],
        [(b) => { b.grads_discount.discount_rates = 'x'; }, /discount_rates must be exactly one row/],
        [(b) => { b.grads_discount.discount_rates[0].extra = 1; }, /discount_rates row is/],
        [(b) => { b.grads_discount.discount_rates = [null]; }, /discount_rates row is/],
        [(b) => { b.grads_discount.discount_rates[0].threshold_amount_fen = 900; }, /at least 10 元/],
        [(b) => { b.grads_discount.discount_rates[0].threshold_amount_fen = 5050; }, /at least 10 元/],
        [(b) => { b.grads_discount.discount_rates[0].discount_rate = 295; }, /percent × 10/],
        [(b) => { b.grads_discount.discount_rates[0].discount_rate = 1000; }, /percent × 10/],
        [(b) => { b.grads_discount.discount_rates[0].discount_rate = 851; }, /percent × 10/],
        [(b) => { b.grads_discount.discount_rates[0].max_discount_amount_fen = -100; }, /max_discount_amount_fen must be whole 元/],
        [(b) => { b.grads_discount.discount_rates[0].max_discount_amount_fen = 150; }, /max_discount_amount_fen must be whole 元/],
        [(b) => { b.grads_discount.discount_type = 2; }, /discount_type must be 0/],
    ]) assert.match(d(f), re, f.toString());
    assert.equal(d((b) => { b.grads_discount.discount_rates[0].discount_rate = 300; }), null);
    assert.equal(d((b) => { b.grads_discount.discount_rates[0].discount_rate = 990; }), null);
    assert.equal(d((b) => { b.grads_discount.discount_rates[0].threshold_amount_fen = 1000; }), null);
    assert.equal(d((b) => { b.grads_discount.discount_rates[0].max_discount_amount_fen = 0; }), null);
    // 39 alone offers 6 hours and a member control
    assert.equal(d((b) => { b.use_time_config = { use_time_type: 2, valid_seconds_after_claim: 21600 }; }), null);
    assert.match(d((b) => { b.user_member_limit = {}; }), /control is visible/);
    assert.match(d((b) => { b.user_member_limit = { use_member_limit_type: 7, claim_member_limit_type: 7 }; }), /not an option of channel 39/);
    // a body that is not an object at all is refused by the guard before the check (assertWriteRequest), and the check itself does not throw on one
    assert.throws(() => assertWriteRequest(putOf([]), 'coupon.template.edit'), refused);
});

test('couponEndProblem: only a path of exactly one template id after /api/edith/coupon/templates/', () => {
    for (const ok of [`/api/edith/coupon/templates/${TID}`, '/api/edith/coupon/templates/abcdef', `/api/edith/coupon/templates/${'a'.repeat(64)}`, '/api/edith/coupon/templates/a_b-c1']) assert.equal(couponEndProblem(ok), null, ok);
    for (const bad of ['/api/edith/coupon/templates/v2', '/api/edith/coupon/templates/edit', '/api/edith/coupon/templates/', '/api/edith/coupon/templates', '/api/edith/coupon/templates/abcdef/item_infos', '/api/edith/coupon/x/abcdef',
        '/api/edith/coupon/templates/abcde', `/api/edith/coupon/templates/${'a'.repeat(65)}`, '/api/edith/coupon/templates/abc.def', '/api/edith/coupon/templates/abc def', '', undefined, null]) {
        assert.equal(typeof couponEndProblem(bad), 'string', String(bad));
    }
    assert.match(couponEndProblem('/api/edith/coupon/templates/v2'), /"v2" is not a template id/);
    assert.match(couponEndProblem('/api/edith/coupon/templates/edit'), /"edit" is not a template id/);
    assert.match(couponEndProblem('/api/edith/coupon/templates/abcde'), /letters, digits, - and _ \(6 to 64\)/);
    assert.match(couponEndProblem('/api/edith/coupon/templates/a/b'), /the path is/);
});

test('the validators\' reads, edge by edge: a floor that is not a finite number, a fans coupon with an amount of 0, a threshold of 1, a null amount, the template id of the fans coupon', () => {
    for (const bad of [Infinity, NaN, -0.5, '1', null, undefined, true]) assert.throws(() => readNewcomerMinDiscount({ min_discount: bad }), /numeric min_discount/, String(bad));
    assert.throws(() => readAutoFloor({ template: 'x' }, {}), /neither an object nor empty/);
    assert.throws(() => readAutoFloor({}, { template: 5 }), /neither an object nor empty/);
    assert.throws(() => readAutoFloor({ template: {} }, {}), /has no discount_info/);
    assert.throws(() => readAutoFloor({ template: { discount_info: 'x' } }, {}), /has no discount_info/);
    const zero = (fen) => ({ template: { discount_info: { discount_amount_fen: fen }, basic_info: { template_id: 'c0ffee00c0ffee00c0ffee77' } } });
    for (const bad of [1.5, '5', {}, true]) assert.throws(() => readAutoFloor(zero(bad), {}), /discount_amount_fen is not a whole number/, JSON.stringify(bad));
    assert.equal(readAutoFloor(zero(0), {}).minDiscountAmount, 0, 'an amount of 0 is a floor of 0, not 0.01');
    assert.equal(readAutoFloor(zero(null), {}).minDiscountAmount, 0);
    assert.equal(readAutoFloor(zero(undefined), {}).minDiscountAmount, 0);
    assert.equal(readAutoFloor(zero(1250), {}).minDiscountAmount, 12.5);
    assert.equal(readAutoFloor(zero(1250), {}).noThresholdId, 'c0ffee00c0ffee00c0ffee77');
    assert.equal(readAutoFloor({ template: { discount_info: {} } }, {}).noThresholdId, undefined, 'no basic_info: no id');
    const one = (di, bi) => ({ template: { discount_info: di, ...(bi ? { basic_info: bi } : {}) } });
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 1, discount_amount_fen: 0 })).minDiscountRatio, 1);
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 1, discount_amount_fen: null })).minDiscountRatio, 1);
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 200, discount_amount_fen: 50 })).minDiscountRatio, 0.75);
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 200 })).minDiscountRatio, 1);
    for (const di of [{ discount_type: 0, threshold_amount_fen: 0, discount_amount_fen: 1 }, { discount_type: 0, threshold_amount_fen: -5, discount_amount_fen: 1 }, { discount_type: 0, threshold_amount_fen: 100, discount_amount_fen: 1.5 },
        { discount_type: 0, threshold_amount_fen: 100, discount_amount_fen: 'x' }, { discount_type: 0, threshold_amount_fen: '100', discount_amount_fen: 1 }]) {
        assert.throws(() => readAutoFloor({}, one(di)), /satisfy|usable threshold_amount_fen/, JSON.stringify(di));
    }
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 200, discount_amount_fen: 50 }, { template_id: 'c0ffee00c0ffee00c0ffee78' })).fullMinusId, 'c0ffee00c0ffee00c0ffee78');
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 200, discount_amount_fen: 50 }, { template_id: 5 })).fullMinusId, '');
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 200, discount_amount_fen: 50 }, 'x')).fullMinusId, '');
    assert.equal(readAutoFloor({}, one({ discount_type: 0, threshold_amount_fen: 200, discount_amount_fen: 50 })).fullMinusId, '');
    assert.throws(() => readAutoFloor({}, one({ discount_type: 1, discount_rate: 'x' })), /discount_rate is not a whole number/);
    assert.throws(() => readAutoFloor({}, one({ discount_type: 4 })), /discount_type is neither 0 nor 1/);
});

test('observedTerms keeps the row\'s terms for a read-back (never the status, the finish time or the claimed count) and adds open_status only for a create; editGate and judgeEnd refuse a row that lacks what they judge by', () => {
    const o = (status, opts) => observedTerms(readTemplateRow(row({ basic_info: { display_status: status } })), opts);
    assert.equal('open_status' in o(1), false);
    assert.deepEqual([o(1, { create: true }).open_status, o(2, { create: true }).open_status, o(3, { create: true }).open_status, o(4, { create: true }).open_status], [true, true, false, false]);
    const shown = o(1);
    for (const k of ['status', 'finish_ts_second', 'claimed_amount']) assert.equal(k in shown, false, k);
    assert.equal(shown.template_id, TID);
    assert.equal(shown.total_stock, 1000);
    for (const bad of [{}, { promotion_channel: 1001 }, { status: 1 }, { promotion_channel: '1001', status: 1 }]) assert.throws(() => editGate(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(editGate({ promotion_channel: 25, status: 2 }), {});
    assert.match(editGate({ promotion_channel: 40, status: 2 }).conflict, /offers no 编辑 for channel 40 \(晒单有礼\)/);
    assert.match(editGate({ promotion_channel: 1001, status: 4 }).conflict, /display_status 4 \(已结束\)/);
    assert.match(editGate({ promotion_channel: 1001, status: 0 }).conflict, /display_status 0 \(\?\)/);
    assert.equal(editChangesFromOptions({ useDays: '1' }).use.relativeDays, 1);
});

test('applyChanges / askedTerms / editUndo, field by field: a threshold-only or a discount-only change keeps the other, a start-only or an end-only change asks only for its own term, an unlimited per-person limit goes back as "unlimited"', () => {
    const f = rowToForm(parse({}));
    const t = applyChanges(f, { discount: { threshold: 200 } });
    assert.deepEqual(t.discount.moneys, [{ threshold: 200, discount: 10 }]);
    const d = applyChanges(f, { discount: { discount: 20 } });
    assert.deepEqual(d.discount.moneys, [{ threshold: 100, discount: 20 }]);
    const both = applyChanges(f, { discount: { threshold: 300, discount: 30 } });
    assert.deepEqual(both.discount.moneys, [{ threshold: 300, discount: 30 }]);
    // a 折扣券 takes the same two numbers into its rate row
    const r = applyChanges(rowToForm(parse(row39())), { discount: { threshold: 80, discount: 60 } });
    assert.deepEqual(r.discount.rates, [{ threshold: 80, discount: 60, maxDiscount: 20 }]);
    const terms = parse({}).terms;
    assert.deepEqual([...askedTerms({ claim: { startTs: START + 1 } }, terms)].sort(), ['claim_start_ts_second', 'use_end_ts_second', 'use_start_ts_second']);
    assert.deepEqual([...askedTerms({ claim: { endTs: END + 1 } }, terms)].sort(), ['claim_end_ts_second', 'use_end_ts_second', 'use_start_ts_second']);
    assert.deepEqual([...askedTerms({ claim: { startTs: START + 1, endTs: END + 1 } }, parse({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 86400 } } }).terms)].sort(), ['claim_end_ts_second', 'claim_start_ts_second']);
    assert.deepEqual([...askedTerms({ activityName: 'n', totalStock: { type: false }, perUser: { type: false }, discount: { discount: 5 }, autoRenewal: true, autoRemindOpen: false, use: { type: 1 } }, terms)].sort(),
        ['activity_name', 'auto_remind_open', 'auto_renewal', 'discount_amount_fen', 'threshold_amount_fen', 'total_stock', 'use_end_ts_second', 'use_start_ts_second', 'use_time_type', 'user_claim_total_amount',
            'user_has_valid_coupon_amount', 'valid_seconds_after_claim']);
    const unl = editUndo({ id: TID, before: parse({ claim_limit: { claim_amount_info: { user_claim_total_amount: -1, user_has_valid_coupon_amount: 1 } } }).terms, changes: { perUser: { type: true, amount: 3 } }, status: STATUS.WAITING });
    assert.match(unl.command, /--per-user unlimited/);
    const single = editUndo({ id: TID, before: terms, changes: { claim: { endTs: END + 1 } }, status: STATUS.WAITING });
    assert.equal(single.command, `xhs coupon-edit --template-id ${TID} --claim-from "2026-10-10 00:00:00" --claim-to "2026-11-09 00:00:00" --execute`);
    const use = editUndo({ id: TID, before: parse({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 5 * 86400 } } }).terms, changes: { use: { type: 1 } }, status: STATUS.WAITING });
    assert.match(use.command, /--use-days 5/);
    const odd = editUndo({ id: TID, before: parse({ basic_info: { use_time_config: { use_time_type: 2, valid_seconds_after_claim: 21600 } } }).terms, changes: { use: { type: 1 } }, status: STATUS.WAITING });
    assert.equal(odd.command, null, '6 hours is not a number of days the option takes');
});

test('planEdit: the picker\'s "not before today" applies to a start that was picked and not to one that is merely there; a 长期 live template longer than two years is the registry\'s to refuse, in its own words', () => {
    const past = ts('2026-10-01 00:00:00');
    const old = row({ basic_info: { claim_time_config: { claim_start_ts_second: past, claim_end_ts_second: past + 30 * 86400 }, use_time_config: { use_start_ts_second: past, use_end_ts_second: past + 30 * 86400 } } });
    assert.deepEqual(plan(old, { activityName: 'n' }).problems, [], 'a start nobody picked is not refused');
    assert.deepEqual(plan(old, { claim: { endTs: past + 40 * 86400 } }).problems, [], 'moving only the end keeps the start that is already there');
    assert.ok(plan(old, { claim: { startTs: past + 3600 } }).problems.some((p) => /不能选今天之前的日期/.test(p)));
    assert.deepEqual(plan(old, { claim: { startTs: ts('2026-10-09 10:00:00') } }).problems, []);
    const long = row({ basic_info: { promotion_channel: 11, long_time_valid: true, claim_time_config: { claim_start_ts_second: START, claim_end_ts_second: START + 3 * 365 * 86400 }, use_time_config: { use_end_ts_second: START + 3 * 365 * 86400 } } });
    const r = plan(long, { activityName: 'n' });
    assert.match(r.problems[0], /write registry accepts.*longer than two years/);
    assert.equal(r.body.claim_time_config.claim_end_ts_second, START + 3 * 365 * 86400);
});

test('execute: a face value changed with its threshold (both ride the one form); a threshold alone keeps the discount; an edit of 复购券 / 定向人群优惠券 / 39 / 67 sends its crowd, its member type and its relative use time as they were', async () => {
    const both = await run({ threshold: '200', discount: '20', execute: true }, { rows: [row()] });
    assert.equal(both.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(both.st.writes[0].body.grads_discount.discount_moneys, [{ threshold_amount_fen: 20000, discount_amount_fen: 2000 }]);
    assert.equal(both.it.state.discount.after[0], 20000);
    const threshold = await run({ threshold: '200', execute: true }, { rows: [row()] });
    assert.deepEqual(threshold.st.writes[0].body.grads_discount.discount_moneys, [{ threshold_amount_fen: 20000, discount_amount_fen: 1000 }]);
    const c42 = await run({ 'total-stock': '5000', execute: true }, { rows: [crowd(42)] });
    assert.deepEqual([c42.it.outcome, c42.st.writes[0].body.user_limit], ['VERIFIED_SUCCESS', { crow_ids: ['crowd-123456'] }]);
    const c39 = await run({ 'total-stock': '5000', execute: true }, { rows: [row39()] });
    assert.deepEqual([c39.it.outcome, c39.st.writes[0].body.use_time_config, c39.st.writes[0].body.user_member_limit, c39.st.writes[0].body.grads_discount.discount_type],
        ['VERIFIED_SUCCESS', { use_time_type: 2, valid_seconds_after_claim: 259200 }, { use_member_limit_type: 1, claim_member_limit_type: 1 }, 1]);
    const c67 = await run({ 'total-stock': '5000', execute: true }, { rows: [row({ basic_info: { promotion_channel: 67 } })] });
    assert.deepEqual([c67.it.outcome, c67.st.writes[0].body.amount_config.user_claim_total_amount], ['VERIFIED_SUCCESS', 1]);
    const c13 = await run({ 'total-stock': '5000', execute: true }, { rows: [row({ basic_info: { promotion_channel: 13, long_time_valid: true } })] });
    assert.deepEqual([c13.it.outcome, c13.st.writes[0].body.essential_info.promotion_channel, c13.st.writes[0].body.advanced_config.long_time_valid], ['VERIFIED_SUCCESS', 13, true]);
});

// ════════ the edges the first mutation pass found open ════════

test('preview, every option: each asked value in the wire\'s unit, the template\'s own values as null, and the header says what was asked (元 ×100, 张 or -1, days × 86400, Beijing time as seconds)', async () => {
    const all = { 'activity-name': 'xhs-test 改名', 'total-stock': '800', 'per-user': 'unlimited', 'claim-from': '2026-10-20 00:00:00', 'claim-to': '2026-11-20 00:00:00', 'use-days': '7', threshold: '100', discount: '10', 'auto-renew': 'on', remind: 'off' };
    const a = await run(all, { rows: [] });
    assert.equal(a.h.seen.length, 0);
    assert.deepEqual(a.it.request.body, {
        essential_info: { activity_name: 'xhs-test 改名', promotion_channel: null, template_id: TID },
        claim_time_config: { claim_start_ts_second: ts('2026-10-20 00:00:00'), claim_end_ts_second: ts('2026-11-20 00:00:00') },
        grads_discount: { discount_type: null, discount_moneys: [{ threshold_amount_fen: 10000, discount_amount_fen: 1000 }], discount_rates: null },
        use_time_config: { use_time_type: 2, valid_seconds_after_claim: 7 * 86400 },
        user_member_limit: null,
        amount_config: { total_stock: 800, user_claim_total_amount: -1, user_claim_day_amount: null, user_has_valid_coupon_amount: 1 },
        advanced_config: { auto_renewal: true, auto_remind_open: false, long_time_valid: null },
        frontend_version: '',
    });
    assert.deepEqual(a.r.changes, {
        activityName: 'xhs-test 改名', totalStock: 800, perUser: 'unlimited', claim: { startTs: ts('2026-10-20 00:00:00'), endTs: ts('2026-11-20 00:00:00') }, use: { days: 7 },
        discount: { threshold: 100, discount: 10 }, autoRenewal: true, autoRemindOpen: false,
    });
    const b = await run({ 'use-same-as-claim': true, 'per-user': '3', 'auto-renew': 'off', remind: 'on' }, { rows: [] });
    assert.deepEqual(b.it.request.body.use_time_config, { use_time_type: 1, use_start_ts_second: null, use_end_ts_second: null });
    assert.deepEqual(b.it.request.body.amount_config, { total_stock: null, user_claim_total_amount: 3, user_claim_day_amount: null, user_has_valid_coupon_amount: -1 });
    assert.deepEqual(b.it.request.body.advanced_config, { auto_renewal: false, auto_remind_open: true, long_time_valid: null });
    assert.deepEqual(b.r.changes, { perUser: 3, use: 'same as the claim window', autoRenewal: false, autoRemindOpen: true });
    const none = await run({ 'total-stock': '5' }, { rows: [] });
    assert.deepEqual(none.it.request.body.grads_discount, { discount_type: null, discount_moneys: null, discount_rates: null });
    assert.equal(none.it.request.body.use_time_config, null);
    assert.deepEqual(none.it.request.body.amount_config, { total_stock: 5, user_claim_total_amount: null, user_claim_day_amount: null, user_has_valid_coupon_amount: null });
});

test('execute: the row shows what moved — every asked field with its value before and after, in the platform\'s units — and nothing that was not asked', async () => {
    const all = await run({
        'activity-name': 'xhs-test 改名', 'total-stock': '800', 'per-user': '2', 'claim-from': '2026-10-20 00:00:00', 'claim-to': '2026-11-20 00:00:00', threshold: '100', discount: '20', execute: true,
    }, { rows: [row()] });
    assert.equal(all.it.outcome, 'VERIFIED_SUCCESS');
    const { exposure, ...moved } = all.it.state;
    assert.deepEqual(moved, {
        status: '待领取', activityName: { before: 'xhs-test 满100减10', after: 'xhs-test 改名' }, totalStock: { before: 1000, after: 800 }, perUser: { before: 1, after: 2 },
        claim: { before: [START, END], after: [ts('2026-10-20 00:00:00'), ts('2026-11-20 00:00:00')] }, discount: { before: [10000, 1000], after: [10000, 2000], unit: '分' },
    });
    assert.equal(exposure.maxYuan, '16000.00');
    const one = await run({ 'total-stock': '800', execute: true }, { rows: [row()] });
    assert.deepEqual(Object.keys(one.it.state), ['status', 'exposure', 'totalStock']);
    const name = await run({ 'activity-name': 'xhs-test 改名', execute: true }, { rows: [row()] });
    assert.deepEqual(Object.keys(name.it.state), ['status', 'exposure', 'activityName']);
});

test('execute: a read that never catches up is read three more times, once per wait, then the row says what it saw; a template gone from the list is not a read-back at all', async () => {
    const stuck = await run({ 'total-stock': '2000', execute: true }, { rows: [row()], lag: 99 });
    assert.deepEqual([stuck.it.outcome, stuck.st.writes.length, stuck.it.readBack.reads, stuck.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, 4, [2000, 2000, 2000]]);
    assert.deepEqual(stuck.it.readBack.mismatched, [{ field: 'total_stock', requested: 2000, observed: 1000 }]);
    const gone = await run({ 'total-stock': '2000', execute: true }, { rows: [row()], vanishAfterWrite: true });
    assert.deepEqual([gone.it.outcome, gone.st.writes.length, gone.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.equal(gone.it.readBack.unverified.includes('total_stock'), true);
    assert.deepEqual(gone.it.readBack.matched, []);
    assert.deepEqual(gone.it.state.totalStock, { before: 1000, after: undefined });
});

test('execute: a start picked before today is refused with the picker\'s words — "today" is the clock\'s second, not a nearby number', async () => {
    const early = await run({ 'claim-from': '2026-10-03 00:00:00', execute: true }, { rows: [row()] });
    assert.deepEqual([early.it.outcome, early.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(early.it.detail, /领取时间不能选今天之前的日期/);
    // the page's own start of today (Beijing 00:00 of the 8th) is a day the picker offers
    const today = await run({ 'claim-from': '2026-10-08 00:00:00', execute: true }, { rows: [row()] });
    assert.equal(today.it.outcome, 'VERIFIED_SUCCESS');
});

test('an empty --site is not "the default site": it is refused, in the preview too (the execute path asks again, the preview does not)', async () => {
    const p = couponPlatform({ rows: [row()] });
    const h = couponHarness(p.handler);
    await assert.rejects(() => cmd.run({ 'template-id': TID, 'total-stock': '5', site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'template-id': TID, 'total-stock': '5', site: '', execute: true }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('the lines of the page\'s code at their edges, once more from the pure side: a floor of 1000.4 分 is 10 元 as the page rounds it; a row whose numbers are not numbers is not judged; a claim window with one end missing has no length', () => {
    const f = (discount) => ({ channel: CHANNEL.NEW_CUSTOMER, couponType: SCOPE.STORE, discount: { type: DISCOUNT_TYPE.REDUCE, moneys: [{ threshold: 0, discount }], rates: [] } });
    assert.deepEqual(discountProblems(f(10), { newcomerMinFen: 1000.4 }), []);
    assert.deepEqual(discountProblems(f(10), { newcomerMinFen: 1005 }), ['优惠力度过小，立减面额需高于10.05元']);
    const auto = { minDiscountAmount: 5, noThresholdId: 'tpl-a', minDiscountRatio: 0.9, fullMinusId: 'tpl-b' };
    assert.equal(autoFloorProblem([{ threshold: 0, discount: '9' }], auto), undefined);
    assert.equal(autoFloorProblem([{ threshold: '0', discount: 9 }], auto), undefined);
    assert.match(autoFloorProblem([{ threshold: 0, discount: 9 }], auto), /减免金额需要小于等于5元/);
    const g = (claim) => ({ channel: CHANNEL.AUTO, claim, expiration: { autoRenewal: true, autoRemindOpen: true }, amount: { perUserTotal: { type: true, amount: 1 } } });
    assert.deepEqual(normalizeForm(g({ startTs: 0, endTs: END }), {}).expiration, { autoRenewal: false, autoRemindOpen: false });
    assert.deepEqual(normalizeForm(g({ startTs: START, endTs: 0 }), {}).expiration, { autoRenewal: false, autoRemindOpen: false });
    assert.deepEqual(expirationAllowed({ channel: CHANNEL.AUTO, claim: { startTs: 0, endTs: END } }), { autoRenewal: false, autoRemind: false, hours: 0 });
    assert.deepEqual(expirationAllowed({ channel: CHANNEL.AUTO, claim: { startTs: START, endTs: 0 } }), { autoRenewal: false, autoRemind: false, hours: 0 });
    assert.equal(normalizeForm(g({ startTs: START, endTs: END }), {}).expiration.autoRenewal, true);
    // the picker's rule applies to a start somebody picked, not to one that is merely there
    const form = rowToForm(parse({ basic_info: { claim_time_config: { claim_start_ts_second: ts('2026-10-01 00:00:00'), claim_end_ts_second: ts('2026-11-01 00:00:00') } } }));
    assert.deepEqual(formProblems(form, { formType: 'edit', nowTs: NOW_TS }), []);
    assert.match(formProblems(form, { formType: 'edit', nowTs: NOW_TS, claimPicked: true }).join(), /领取时间不能选今天之前的日期/);
    // a template that claims at the first second of the epoch still has a window as far as the form goes: only 0 is "no window"
    assert.doesNotThrow(() => rowToForm(parse({ basic_info: { claim_time_config: { claim_start_ts_second: 1, claim_end_ts_second: 1 } } })));
    // a catalog entry that is not an object is a changed answer, not a crash
    for (const bad of [null, 5, 'x', []]) assert.throws(() => readChannelCatalog({ groups: [{ indicators: [bad] }] }), mismatch, JSON.stringify(bad));
});

test('couponEditProblem at the lines of the shared shape rules: a discount equal to the threshold is the ratio rule\'s business, one second of use is not whole days, one second of a window is a window', () => {
    const form = rowToForm(parse({}));
    const body = () => JSON.parse(JSON.stringify(buildCouponBody(form, { kind: 'edit', templateId: TID, frontendVersion: '' })));
    const p = (f) => { const b = body(); f(b); return couponEditProblem(b); };
    assert.equal(couponEditProblem(body()), null);
    assert.equal(p((b) => { b.grads_discount.discount_moneys[0].discount_amount_fen = 10000; }), null, 'the edit registry holds the shape; the 70 % line is the form\'s');
    assert.match(p((b) => { b.use_time_config = { use_time_type: 2, valid_seconds_after_claim: 1 }; }), /must be whole days/);
    assert.equal(p((b) => {
        b.claim_time_config = { claim_start_ts_second: 1, claim_end_ts_second: 2 };
        b.use_time_config = { use_time_type: 1, use_start_ts_second: 1, use_end_ts_second: 2 };
        b.advanced_config.auto_remind_open = false;
    }), null);
});

test('statusWord: the page\'s word for 1 – 4, and the number itself for a status the page has no word for (nothing is made up)', () => {
    assert.deepEqual([1, 2, 3, 4].map(statusWord), ['待领取', '领取中', '已结束', '已结束']);
    assert.deepEqual([0, 5, 9999, undefined, 'x'].map(statusWord), [0, 5, 9999, undefined, 'x']);
    for (const inherited of ['constructor', 'toString', '__proto__']) assert.equal(statusWord(inherited), inherited);
});

test('the registry entry of the edit names the page\'s keys and nothing else — the form\'s nine, in sY\'s order, with no price_risk, related_templates or item_limit', () => {
    const e = writeEntry('coupon.template.edit');
    assert.deepEqual(e.keys, ['essential_info', 'claim_time_config', 'grads_discount', 'use_time_config', 'user_member_limit', 'amount_config', 'user_limit', 'advanced_config', 'frontend_version']);
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.live], ['PUT', '/api/edith/coupon/templates/edit', RISK.MONEY, 'coupon.template.end', 'coupon', null]);
});

test('execute: a 指定商品 template is refused with the reason and nothing is sent — any of the item markers the row may carry (an item, a task list of items allowed or blocked)', async () => {
    for (const markers of [{ item_id: 'item-1' }, { allowed_item_task_ids: ['t1'] }, { blocked_item_task_ids: ['t2'] }]) {
        const { it, st, out } = await run({ 'total-stock': '2000', execute: true }, { rows: [row({ use_limit: { product_use_limit: markers } })] });
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], JSON.stringify(markers));
        assert.match(it.detail, /适用范围是指定商品/);
    }
    // the preview does not read, so it cannot know: it is the same preview
    const pre = await run({ 'total-stock': '2000' }, { rows: [] });
    assert.equal(pre.r.summary.overall, 'PREVIEW_ONLY');
});

test('the crowd of a 复购券 / 定向人群优惠券 is read back like any term: it rides the edit, it must still be the row\'s crowd afterwards, and a row that shows another or none is not a success', async () => {
    const body = JSON.parse(BODY_RENAMED);
    body.essential_info.promotion_channel = 42;
    body.user_limit = { crow_ids: ['crowd-123456'] };
    assert.equal(termsOfBody(body).crowd_id, 'crowd-123456');
    assert.equal('crowd_id' in termsOfBody(JSON.parse(BODY_RENAMED)), false, 'no crowd in the body, no crowd asked for');
    assert.equal(observedTerms(parse({ defined_extra_info: { crowd_infos: [{ crowd_id: 'crowd-123456' }] } })).crowd_id, 'crowd-123456');
    assert.equal('crowd_id' in observedTerms(parse({})), false);
    const ok = await run({ 'total-stock': '5000', execute: true }, { rows: [crowd(42)] });
    assert.deepEqual([ok.it.outcome, ok.it.readBack.matched.includes('crowd_id')], ['VERIFIED_SUCCESS', true]);
    for (const after of [[{ crowd_id: 'crowd-other-9' }], []]) {
        const p = couponPlatform({ rows: [crowd(42)] });
        const inner = p.handler;
        const h = couponHarness((r) => {
            const out = inner(r);
            if (r.method === 'PUT') p.st.rows.get(TID).defined_extra_info.crowd_infos = after;
            return out;
        });
        const out = await cmd.run({ 'template-id': TID, 'total-stock': '5000', execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED', JSON.stringify(after));
        assert.deepEqual(after.length ? it.readBack.mismatched : it.readBack.unverified, after.length ? [{ field: 'crowd_id', requested: 'crowd-123456', observed: 'crowd-other-9' }] : ['crowd_id']);
    }
});

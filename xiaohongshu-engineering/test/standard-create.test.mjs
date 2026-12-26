// `standard-create` (the 乘风 创编 page's 立即投放 for one 标准投 商品推广 plan) against a simulated platform: the feature flags, the duplicate-name search, the notes by id, their products,
// their own 置顶评论区 text, the create, the pause, the plan list and GET ad/detail. Asserted: the page's body (keys, order, ×100 units, the profile's fixed values), the page's own rules
// (bounds, gates, the plan kinds each choice exists for), what is read and sent in which order, that nothing is sent when a rule fails, and every outcome that is not clean.
//
// The account has no 标准投 plan and no note: no create answer, no detail answer and no note row has ever been seen, so every shape here is the page's own (fictitious values). Seen live
// 2026-10-14 (fictitious ids, an account with nothing): note/batch_note {notes: [], total: 0}, spu/note_relate_spu {relateSpuInfos: []}, note_relate_comment {relateCommentMap: {}},
// campaign/base/list {totalCount: 0, totalPage: 0, dataList: [], pageNum: 1, pageSize: 100}.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    ABNORMAL_TYPES, BODY_KEYS, E, FLAGS, FLAG_NAMES, LIMITS, NOTE_UNUSABLE_STATUS, ORDER_TARGETS, PRODUCT_BAR_CONTENT, ROI_TARGETS, STANDARD_CREATE_HEADERS, STANDARD_PATHS, TIME_PERIOD_PLACEHOLDER,
    accountProblems, bidMaxYuan, buildCreateBody, creativityNameOf, readAccountState,
    gateProblems, nameDigest, nameListBody, noteUnusable, observedFromDetail, pauseHint, readBackPlan, readCreateOptions, readFlags, readNamePage, readNoteIds, readNoteRows, readPerNote,
    readRelateComments, readRelateSpu, readSpuOption, resolveNotes, stampOf, standardCreateProblem, targetSpec,
} from '../src/ad/standard-create.mjs';
import { RISK, WRITES, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { compareFields } from '../src/write-plan.mjs';
import { transportProblem } from '../tools/dry-execute.mjs';
import * as cmd from '../src/commands/standard-create.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, usage } from './support/http-harness.mjs';

const ark = getSite('ark');
const guard = (e) => e.code === 'WRITE_GUARD' && e.exitCode === 2 && e.requestNotSent === true;
const NOW_MS = NOW.getTime();
const TODAY = '2026-10-08';                    // Beijing day of NOW (14:35:50)
const STAMP = '20261008_143550';
const Z24 = '0'.repeat(24);

const SPU = 'spu-test-0001';                   // fictitious ids and values throughout
const OTHER_SPU = 'spu-test-0002';
const NOTE_A = 'note-test-000001';
const NOTE_B = 'note-test-000002';
const OWNER = 'owner-test-001';
const ID = 4000000007;
const OWN_TEXT = '同款好物推荐';
const TYPED_TEXT = '手写的评论文案';
const NAME = 'xhs-test-标准投';
const P = '/api/edith/ad/';
const URL_OF = {
    whitelist: `${P}common/whitelist/userid`, names: `${P}campaign/base/list`, notes: `${P}note/batch_note`, relate: `${P}spu/note_relate_spu`, comment: `${P}note_relate_comment`,
    create: `${P}ad/create`, detail: `${P}ad/detail`, status: `${P}campaign/update/status`, list: `${P}campaign/list`, user: `${P}user/info`,
    apply: `${P}user/apply/status_v2`, resource: `${P}resource/info`,
};
/** The three account reads of a normal account (fictitious; the shapes are the ones seen live 2026-10-14: booleans, small codes, JSON texts). */
const userOf = (o = {}) => ({
    roleType: 6, shadowType: -1, overseasKol: false, isFriendlySeller: true,
    userAccountStatus: { level0: '{"isLevel0":false}', accountAdFreeze: '{"accountAdStatus":1}', isBrandPunishAccount: '', promotionQualityState: -1, subjectState: 200 },
    ...o,
});
const applyOf = (o = {}) => ({ subjectStatus: 1, certStatus: 1, roleType: 6, professionalStatus: 300, mcnCommercialCertificationStatus: 0, ...o });
const resourceOf = (o = {}) => ({ secondHandLuxuryLimit: false, paidIndustryOnlySecondHandLuxury: false, hitHiddenMarketingTrade: false, isFinancialUser: false, excludeNoteIds: [], ...o });
const ACCOUNT_READS = ['POST common/whitelist/userid', 'GET user/info', 'POST user/apply/status_v2', 'POST resource/info'];

/** The options of a plain 日常销售 run (the preview is the same without `execute`). */
const BASE = { 'spu-id': [SPU], 'note-id': [NOTE_A, NOTE_B], name: NAME, budget: '300', roi: '3.5', qcpx: 'on', comment: TYPED_TEXT };
const BOOST = { 'marketing-target': '3', ...BASE };
const parsed = (o = {}) => readCreateOptions({ ...BASE, ...o }, { today: TODAY });

const noteRow = (id, o = {}) => ({ noteId: id, noteType: 1, noteSourceType: 1, status: 1, title: 'SECRET-NOTE-TITLE', image: 'SECRET-IMAGE-URL', authorName: 'SECRET-AUTHOR', ...o });
const relateRow = (id, spuId = SPU, o = {}) => ({ noteId: id, spuId, spuType: 1, spuOwnerSellerId: OWNER, hasValidSku: true, spuName: 'SECRET-SPU-NAME', ...o });
const resolved = (spec, over = {}) => resolveNotes(spec, {
    rows: new Map(spec.noteIds.map((id) => [id, { noteId: id, noteType: 1, noteSourceType: 1, status: null, disable: null, invalidItem: false, cooperateState: false, cooperateComponentType: null }])),
    missing: [], relate: spec.noteIds.map((id) => ({ noteId: id, spuId: spec.spuId, spuType: 1, spuOwnerSellerId: OWNER, hasValidSku: true })),
    comments: new Map(), flags: Object.fromEntries(FLAG_NAMES.map((n) => [n, false])), ...over,
});
const bodyOf = (o = {}, { enter = NOW_MS, submit = NOW_MS, over } = {}) => {
    const spec = parsed(o);
    const r = resolved(spec, over);
    assert.deepEqual(r.conflicts, []);
    return buildCreateBody(spec, r.notes, { creativityName: creativityNameOf(spec.name, STAMP), enterTime: enter, submitTime: submit });
};
const post = (path, body) => buildRequest({ site: ark, path, method: 'POST', body });
const accepted = (body) => assertWriteRequest(post('ad:/ad/create', body), 'ad.standard.create');
const clone = (v) => JSON.parse(JSON.stringify(v));

// ════════ the options: the page's own rules, offline ════════

test('the options of a plain run give the page\'s defaults: 日常销售, 86, 加速, 长期投放 from today, the bid and the budget ×100', () => {
    const s = parsed();
    assert.deepEqual([s.marketingTarget, s.optimizeTarget, s.constraintType, s.name, s.spuId, s.noteIds, s.pacingMode, s.qcpxFlag, s.timeType, s.startTime, s.expireTime, s.component],
        [3, 86, 86, NAME, SPU, [NOTE_A, NOTE_B], E.pacingFast, E.qcpxOn, E.timeLongTerm, TODAY, '', 'product']);
    assert.deepEqual([s.budget, s.bidFen], [{ unlimited: false, fen: 30000 }, 350]);
    assert.equal(parsed({ budget: 'unlimited' }).budget.unlimited, true);
    assert.equal(parsed({ budget: ' UNLIMITED ' }).budget.unlimited, true);
    assert.equal(parsed({ budget: '999999' }).budget.fen, 99999900);
    assert.equal(parsed({ budget: '300.5' }).budget.fen, 30050);
    assert.equal(parsed({ 'optimize-target': '88' }).constraintType, 88);
    assert.equal(parsed({ qcpx: 'off' }).qcpxFlag, E.qcpxPending);
    assert.equal(parsed({ pacing: 'even' }).pacingMode, E.pacingEven);
    assert.deepEqual([parsed({ end: '2026-12-31' }).timeType, parsed({ end: '2026-12-31' }).expireTime, parsed({ start: '2026-10-09', end: '2026-10-09' }).startTime], [E.timeCustom, '2026-12-31', '2026-10-09']);
    // 笔记加热: the bid is 元 per interaction; no ROI, no 智能优惠券, the component defaults to 不使用组件
    const b = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' }, { today: TODAY });
    assert.deepEqual([b.marketingTarget, b.optimizeTarget, b.constraintType, b.bidFen, b.qcpxFlag, b.component], [4, 1, 1, 150, E.qcpxNo, 'none']);
});

test('usage is checked offline, before anything is read or sent: every page rule refuses on its own', () => {
    const bad = [
        [{ 'marketing-target': '15' }, /--marketing-target must be 3/], [{ 'marketing-target': 'x' }, /--marketing-target must be 3/],
        [{ 'optimize-target': '87' }, /--optimize-target for 商品推广 × 日常销售 must be one of 86, 88/], [{ 'optimize-target': '17' }, /must be one of 86, 88/],
        [{ name: undefined }, /--name is required/], [{ name: '   ' }, /--name is required/], [{ name: 'x'.repeat(51) }, /limit is 50/],
        [{ 'spu-id': undefined }, /exactly one --spu-id/], [{ 'spu-id': [SPU, OTHER_SPU] }, /exactly one --spu-id/], [{ 'spu-id': ['a b'] }, /--spu-id must be/],
        [{ 'note-id': undefined }, /at least one --note-id/], [{ 'note-id': [NOTE_A, NOTE_A] }, /the same note twice/], [{ 'note-id': ['n'] }, /--note-id must be/],
        [{ 'note-id': Array.from({ length: LIMITS.maxNotes + 1 }, (_, i) => `note-test-${String(i).padStart(6, '0')}`) }, /at most 10 notes/],
        [{ budget: undefined }, /--budget is required/], [{ budget: '299.99' }, /300 to 999999/], [{ budget: '1000000' }, /300 to 999999/], [{ budget: '300.123' }, /two decimals/], [{ budget: 'abc' }, /two decimals/],
        [{ roi: undefined }, /--roi is required/], [{ roi: '0.09' }, /outside what the page takes/], [{ roi: '100.01' }, /outside what the page takes/], [{ roi: '3.123' }, /two decimals/], [{ roi: '0' }, /greater than 0/],
        [{ bid: '1' }, /--bid is the 笔记加热 option/],
        [{ pacing: 'slow' }, /--pacing must be fast/], [{ pacing: 'even', budget: 'unlimited' }, /--pacing even needs a daily budget/],
        [{ qcpx: undefined }, /--qcpx on\|off is required/], [{ qcpx: 'maybe' }, /--qcpx on\|off is required/],
        [{ start: '2026-10-07' }, /before today/], [{ start: '2026-10-09' }, /--start 2026-10-09 needs --end/], [{ start: '2026-02-30' }, /real calendar day/], [{ end: '2026-10-07' }, /before --start/], [{ end: 'soon' }, /real calendar day/],
        [{ start: '2026-10-10', end: '2026-10-09' }, /before --start/],
        [{ component: 'search' }, /--component for 商品推广 × 日常销售 must be product/], [{ component: 'none' }, /must be product/],
        [{ comment: 'x'.repeat(31) }, /limit is 30/], [{ comment: '  ' }, /must not be empty/], [{ 'search-word': 'x' }, /only for --component search|--search-word is for/],
        [{ 'note-type': ['3'] }, /--note-type must be 0/], [{ 'note-type': ['1', '1', '1'] }, /given 3 times for 2 notes/], [{ 'note-source-type': ['0'] }, /--note-source-type must be/], [{ 'note-type': ['x'] }, /whole numbers/],
    ];
    for (const [o, re] of bad) {
        assert.throws(() => readCreateOptions(Object.fromEntries(Object.entries({ ...BASE, ...o }).filter(([, v]) => v !== undefined)), { today: TODAY }), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    }
    // 笔记加热
    const boost = { 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' };
    const badBoost = [
        [{ roi: '3.5' }, /--roi is the 日常销售 option/], [{ bid: undefined }, /--bid is required/], [{ bid: '0.09' }, /outside what the page takes/], [{ bid: '500' }, /outside what the page takes/],
        [{ budget: '300', bid: '300.01' }, /outside what the page takes/], [{ qcpx: 'on' }, /--qcpx is for 日常销售/], [{ 'optimize-target': '86' }, /must be one of 1/],
        [{ component: 'search' }, /--search-word is required/], [{ comment: 'x' }, /--comment is for the 商品组件/], [{ component: 'product', 'search-word': 'x' }, /--search-word is for --component search/],
        [{ component: 'search', 'search-word': 'x'.repeat(21) }, /limit is 20/], [{ component: 'video' }, /--component for 商品推广 × 笔记加热 must be none \| product \| search/],
        [{ budget: 'unlimited', bid: '499.99' }, null],
    ];
    for (const [o, re] of badBoost) {
        const opts = Object.fromEntries(Object.entries({ ...boost, ...o }).filter(([, v]) => v !== undefined));
        if (re === null) { assert.equal(readCreateOptions(opts, { today: TODAY }).bidFen, 49999); continue; }
        assert.throws(() => readCreateOptions(opts, { today: TODAY }), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    }
});

test('the bid and the budget hold each other as the page\'s form does: an ROI is at most 100; a 笔记加热 bid is at most the smaller of the budget and 499.99; a budget is at least the bid and 300', () => {
    assert.equal(bidMaxYuan({ optimizeTarget: 86, budget: { unlimited: false, fen: 30000 } }), 100);
    assert.equal(bidMaxYuan({ optimizeTarget: 88, budget: { unlimited: true } }), 100);
    assert.equal(bidMaxYuan({ optimizeTarget: 1, budget: { unlimited: false, fen: 30000 } }), 300);
    assert.equal(bidMaxYuan({ optimizeTarget: 1, budget: { unlimited: false, fen: 99999900 } }), 499.99);
    assert.equal(bidMaxYuan({ optimizeTarget: 1, budget: { unlimited: true } }), 499.99);
    const boost = { 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME };
    assert.equal(readCreateOptions({ ...boost, budget: '300', bid: '300' }, { today: TODAY }).bidFen, 30000, 'a bid equal to the budget is allowed');
    assert.equal(readCreateOptions({ ...boost, budget: '1000', bid: '499.99' }, { today: TODAY }).bidFen, 49999);
    assert.throws(() => readCreateOptions({ ...boost, budget: '1000', bid: '500' }, { today: TODAY }), usage);
    assert.equal(readCreateOptions({ ...boost, budget: '301', bid: '300.5' }, { today: TODAY }).bidFen, 30050);
});

test('per-note options: once for all, or once per note in order; commas work; the count must fit', () => {
    assert.deepEqual(readPerNote('note-type', ['1'], 3), [1, 1, 1]);
    assert.deepEqual(readPerNote('note-type', ['1', '2'], 2), [1, 2]);
    assert.deepEqual(readPerNote('note-type', ['1,2'], 2), [1, 2]);
    assert.equal(readPerNote('note-type', undefined, 2), null);
    assert.throws(() => readPerNote('note-type', ['1', '2'], 3), usage);
    assert.throws(() => readPerNote('note-type', ['a'], 1), usage);
    assert.deepEqual(readNoteIds(['note-test-000001,note-test-000002']), ['note-test-000001', 'note-test-000002']);
    assert.equal(readSpuOption([' spu-test-0001 ']), 'spu-test-0001');
});

test('the creative\'s name is the page\'s G: a name with a stamp gets the new stamp, any other gets _<stamp>, cut to 50 in all; the stamp is Beijing time', () => {
    assert.equal(stampOf(NOW), STAMP);
    assert.equal(stampOf(new Date('2026-12-31T16:00:00Z')), '20270101_000000', 'midnight is 00, not 24');
    assert.equal(creativityNameOf('商品推广_日常销售_20260101_010101', STAMP), `商品推广_日常销售_${STAMP}`);
    assert.equal(creativityNameOf('  plan  ', STAMP), `plan_${STAMP}`);
    assert.equal(creativityNameOf('a_20260101_010101_b_20250505_050505', STAMP), `a_${STAMP}_b_20250505_050505`, 'the first stamp only');
    const long = creativityNameOf('x'.repeat(50), STAMP);
    assert.equal(long.length, 50);
    assert.equal(long, `${'x'.repeat(34)}_${STAMP}`);
    assert.equal(creativityNameOf('', STAMP), `_${STAMP}`);
    for (const none of [undefined, null, 5]) assert.equal(creativityNameOf(none, STAMP), `_${STAMP}`, 'a name that is not a text is no name');
});

// ════════ the body ════════

test('the body is the page\'s: the keys in its order, camelCase, ×100 whole numbers, the profile\'s fixed values; undefined keys are not there', () => {
    const body = bodyOf();
    const entry = (id, comment, own) => ({
        noteId: id, multiSpuList: [{ spuId: SPU, spuType: 1, spuOwnerSellerId: OWNER }], creativityName: `${NAME}_${STAMP}`, conversionType: 1, conversionComponentTypes: [0, 1], comment,
        userDefineComment: !own, barContent: PRODUCT_BAR_CONTENT, noteSourceType: 1, liveUserId: '', noteType: 1, photoFillInfo: [], titleFillInfo: [],
    });
    const expected = {
        baseConfig: {
            qcpxFlag: 1, campaignName: NAME, marketingTarget: 3, placement: 4, optimizeTarget: 86, promotionTarget: 1, biddingStrategy: 7, limitDayBudget: 1, campaignDayBudget: 30000, pacingMode: 2,
            timeType: 0, startTime: TODAY, expireTime: '', timePeriodType: 0,
            timePeriod: { mon: Z24, tues: Z24, wed: Z24, thur: Z24, fri: Z24, sat: Z24, sun: Z24 },
            constraintType: 86, constraintValue: 350, deliveryMode: 1, windSearchSwitch: 0, targetTemplateId: '', promotionTargetMode: 0, enableProductPriority: 1, enableManualSelectNote: 1, exploreState: 0,
        },
        targetConfig: { targetType: 2, targetAreaCode: '-1', targetCity: 'all', targetGender: 'all', targetAge: 'all', targetExtensionSwitch: 1 },
        keywordInfo: { keywordWithBid: [], keywordGenType: 2 },
        creativityConfig: { creativityList: [entry(NOTE_A, TYPED_TEXT, false), entry(NOTE_B, TYPED_TEXT, false)], optimizeTools: { enable: false, optimizeType: [] }, aigcMaterialList: [] },
        pageEnterTime: NOW_MS, pageSubmitTime: NOW_MS,
    };
    // userDefineComment is true for a text typed (no note has its own here)
    for (const e of expected.creativityConfig.creativityList) e.userDefineComment = true;
    assert.equal(JSON.stringify(body), JSON.stringify(expected), 'the exact bytes: the page signs JSON.stringify of the object it sends');
    assert.deepEqual(Object.keys(body), [...BODY_KEYS].filter((k) => k !== 'x'));
    assert.deepEqual(Object.keys(body), ['baseConfig', 'targetConfig', 'keywordInfo', 'creativityConfig', 'pageEnterTime', 'pageSubmitTime']);
    assert.deepEqual(STANDARD_CREATE_HEADERS.map(([k]) => k), ['uploader-bizname', 'uploader-scene', 'uploader-keys']);
    assert.equal(STANDARD_CREATE_HEADERS[2][1], '["creativityConfig.creativityList.liveRoomImage", "creativityConfig.creativityList.photoFillInfo.fileKey", "creativityConfig.aigcMaterialList.imageInfo.images.fileId"]');
});

test('the choices change exactly what the page changes: 不限预算 drops campaignDayBudget; 自定义 dates; 匀速; 智能优惠券 待开启; the 88 target; the 搜索组件 positions', () => {
    const unlimited = bodyOf({ budget: 'unlimited' }).baseConfig;
    assert.deepEqual([unlimited.limitDayBudget, 'campaignDayBudget' in unlimited], [0, false]);
    const custom = bodyOf({ start: '2026-10-09', end: '2026-12-31' }).baseConfig;
    assert.deepEqual([custom.timeType, custom.startTime, custom.expireTime], [1, '2026-10-09', '2026-12-31']);
    assert.equal(bodyOf({ pacing: 'even' }).baseConfig.pacingMode, 1);
    assert.equal(bodyOf({ qcpx: 'off' }).baseConfig.qcpxFlag, 2);
    const s88 = bodyOf({ 'optimize-target': '88' }).baseConfig;
    assert.deepEqual([s88.optimizeTarget, s88.constraintType, s88.constraintValue], [88, 88, 350]);
    assert.equal(bodyOf({ roi: '0.1' }).baseConfig.constraintValue, 10);
    assert.equal(bodyOf({ roi: '100' }).baseConfig.constraintValue, 10000);
    assert.equal(bodyOf({ roi: '2.8' }).baseConfig.constraintValue, 280, 'no float noise: 2.8 × 100 is 280');
    assert.equal(bodyOf({ roi: '1.15' }).baseConfig.constraintValue, 115);
    assert.equal(bodyOf({ budget: '300.1' }).baseConfig.campaignDayBudget, 30010);
});

test('the three components: 商品组件 keeps a note\'s own text (userDefineComment false) and types the others\'; 搜索组件 has a search word and a 置顶评论区 position only with a comment; 不使用组件 has none of them', () => {
    // 商品组件: note A has its own text, note B has none (--comment)
    const spec = parsed({ component: 'product' });
    const r = resolved(spec, { comments: new Map([[NOTE_A, OWN_TEXT]]) });
    const body = buildCreateBody(spec, r.notes, { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    const [a, b] = body.creativityConfig.creativityList;
    assert.deepEqual([a.comment, a.userDefineComment, b.comment, b.userDefineComment], [OWN_TEXT, false, TYPED_TEXT, true]);
    assert.deepEqual(r.notes.map((n) => n.commentSource), ['note', 'option']);
    // 笔记加热 × 搜索组件
    const boost = { 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' };
    const search = (extra) => {
        const s = readCreateOptions({ ...boost, component: 'search', 'search-word': '同款', ...extra }, { today: TODAY });
        return buildCreateBody(s, resolved(s).notes, { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    };
    const withComment = search({ comment: TYPED_TEXT }).creativityConfig.creativityList[0];
    assert.deepEqual([withComment.conversionType, withComment.conversionComponentTypes, withComment.comment, withComment.barContent, 'userDefineComment' in withComment], [8, [0, 1], TYPED_TEXT, '同款', false]);
    const without = search({}).creativityConfig.creativityList[0];
    assert.deepEqual([without.conversionType, without.conversionComponentTypes, 'comment' in without, without.barContent], [8, [0], false, '同款']);
    // 不使用组件
    const s = readCreateOptions(boost, { today: TODAY });
    const none = buildCreateBody(s, resolved(s).notes, { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    const e = none.creativityConfig.creativityList[0];
    assert.deepEqual(Object.keys(e), ['noteId', 'multiSpuList', 'creativityName', 'conversionType', 'noteSourceType', 'liveUserId', 'noteType', 'photoFillInfo', 'titleFillInfo']);
    assert.equal(e.conversionType, 0);
    // 笔记加热 has none of the 日常销售 keys: no windSearchSwitch, exploreState or keywordInfo; qcpxFlag is 0; the bid is 元 × 100
    assert.deepEqual(Object.keys(none.baseConfig), ['qcpxFlag', 'campaignName', 'marketingTarget', 'placement', 'optimizeTarget', 'promotionTarget', 'biddingStrategy', 'limitDayBudget', 'campaignDayBudget',
        'pacingMode', 'timeType', 'startTime', 'expireTime', 'timePeriodType', 'timePeriod', 'constraintType', 'constraintValue', 'deliveryMode', 'targetTemplateId', 'promotionTargetMode',
        'enableProductPriority', 'enableManualSelectNote']);
    assert.deepEqual([none.baseConfig.qcpxFlag, none.baseConfig.optimizeTarget, none.baseConfig.constraintType, none.baseConfig.constraintValue, 'keywordInfo' in none], [0, 1, 1, 150, false]);
});

// ════════ the registry's check ════════

test('the registered write: money, undoable by a pause, the page\'s six top-level keys, a check of its own, evidence, run live once (2026-10-15, VALIDATION F46)', () => {
    const w = writeEntry('ad.standard.create');
    assert.deepEqual([w.method, w.path, w.risk, w.undo, w.read, w.live], ['POST', '/api/edith/ad/ad/create', RISK.MONEY, 'ad.campaign.status', 'campaigns', { date: '2026-10-15', section: '三十四' }]);
    assert.deepEqual([...w.keys].sort(), [...BODY_KEYS].sort(), 'the registry and the builder name the same top-level keys');
    assert.equal(typeof w.check, 'function');
    assert.ok(w.evidence.length > 100 && w.note.includes('建成即投放'));
    assert.deepEqual(w.http, { date: '2026-10-15', section: '三十四' }, 'accepted over direct HTTP (VALIDATION F52: create + pause + delete from a session file)');
    assert.equal(WRITES.filter((x) => x.path === '/api/edith/ad/ad/create').length, 1, 'the only write to ad/ad/create');
    assert.equal(isReadRequest('POST', '/api/edith/ad/ad/create', '{}'), false, 'a read command cannot send it');
    assert.equal(writeEntry('ad.campaign.status').undo, 'self', 'and the pause it is undone by is the registered one');
});

test('every body the command can build passes the registry; the registry refuses a stray key, a continue / bypass flag anywhere, and each value the profile fixes or the page bounds', () => {
    const boostSpec = (extra) => readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A, NOTE_B], name: NAME, budget: '300', bid: '1.5', ...extra }, { today: TODAY });
    const build = (s) => buildCreateBody(s, resolved(s, { comments: new Map([[NOTE_A, OWN_TEXT]]) }).notes, { creativityName: creativityNameOf(s.name, STAMP), enterTime: NOW_MS, submitTime: NOW_MS });
    const goods = [
        bodyOf(), bodyOf({ budget: 'unlimited', end: '2027-01-31', qcpx: 'off', 'optimize-target': '88', roi: '100' }), bodyOf({ roi: '0.1', budget: '999999', pacing: 'even' }),
        build(boostSpec({})), build(boostSpec({ component: 'product', comment: TYPED_TEXT })), build(boostSpec({ component: 'search', 'search-word': '同款' })),
        build(boostSpec({ component: 'search', 'search-word': '同款', comment: TYPED_TEXT, budget: 'unlimited', bid: '499.99' })), build(boostSpec({ bid: '300' })),
    ];
    for (const b of goods) assert.equal(accepted(b).id, 'ad.standard.create');

    const base = bodyOf();
    const boost = build(boostSpec({}));
    const mut = (src, fn) => { const b = clone(src); fn(b); return b; };
    const cases = [
        // keys
        [mut(base, (b) => { b.extra = 1; }), 'a top-level key the page does not send'],
        [mut(base, (b) => { b.baseConfig.ecomBizSpuId = SPU; }), 'ecomBizSpuId is 托管plus only'],
        [mut(base, (b) => { b.baseConfig.liveQuickFlag = 1; }), 'the quick bids are off'],
        [mut(base, (b) => { b.baseConfig.newCustomerFlag = 1; }), 'the quick bids are off'],
        [mut(base, (b) => { b.baseConfig.excludeNoteIds = []; }), 'no platform-chosen notes'],
        [mut(base, (b) => { b.baseConfig.recNoteIds = []; }), 'no platform-chosen notes'],
        [mut(base, (b) => { b.baseConfig.noteRecType = 20; }), 'no platform-chosen notes'],
        [mut(base, (b) => { b.baseConfig.campaignId = 5; }), 'a create has no campaignId'],
        [mut(base, (b) => { b.baseConfig.fusionAdType = 1; }), 'no 组合投放'],
        [mut(base, (b) => { b.baseConfig.exploreConfig = { campaignDayBudget: 1 }; }), 'no 一键起量'],
        [mut(base, (b) => { b.baseConfig.searchBidRatio = 0.8; }), 'no 搜索快投'],
        [mut(base, (b) => { delete b.keywordInfo; }), '日常销售 sends the keyword object'],
        [mut(boost, (b) => { b.keywordInfo = { keywordWithBid: [], keywordGenType: 2 }; }), '笔记加热 sends none'],
        [mut(boost, (b) => { b.baseConfig.windSearchSwitch = 0; }), '笔记加热 has no windSearchSwitch'],
        [mut(boost, (b) => { b.baseConfig.exploreState = 0; }), '笔记加热 has no exploreState'],
        // continue / bypass flags, anywhere
        [mut(base, (b) => { b.confirmDelivery = true; }), 'confirmDelivery'],
        [mut(base, (b) => { b.baseConfig.ignoreWarning = true; }), 'ignoreWarning in baseConfig'],
        [mut(base, (b) => { b.baseConfig.ignoreNotice = true; }), 'ignoreNotice'],
        [mut(base, (b) => { b.creativityConfig.creativityList[0].skipCheck = true; }), 'skipCheck in a note'],
        [mut(base, (b) => { b.creativityConfig.bypassExpressNoVerification = true; }), 'bypass flag'],
        [mut(base, (b) => { b.targetConfig.force = true; }), 'force'],
        // fixed values
        [mut(base, (b) => { b.baseConfig.marketingTarget = 15; }), 'a target that is not built'],
        [mut(boost, (b) => { b.baseConfig.marketingTarget = 15; }), 'a target that is not built, in a body shaped like 笔记加热'],
        [mut(base, (b) => { b.baseConfig.placement = 2; }), 'only 通投'],
        [mut(base, (b) => { b.baseConfig.deliveryMode = 3; }), 'only 托管'],
        [mut(base, (b) => { b.baseConfig.promotionTarget = 19; }), 'only 笔记'],
        [mut(base, (b) => { b.baseConfig.biddingStrategy = 3; }), 'only 控成本投放'],
        [mut(base, (b) => { b.baseConfig.optimizeTarget = 17; }), 'an unbuilt optimize target'],
        [mut(boost, (b) => { b.baseConfig.optimizeTarget = 86; }), 'a 笔记加热 target is 1'],
        [mut(base, (b) => { b.baseConfig.constraintType = 17; }), 'constraintType follows the target'],
        [mut(boost, (b) => { b.baseConfig.constraintType = 86; }), '笔记加热 is 互动成本 1'],
        [mut(base, (b) => { b.baseConfig.promotionTargetMode = 1; }), '白盒 only'],
        [mut(base, (b) => { b.baseConfig.enableProductPriority = 0; }), '新版 only'],
        [mut(base, (b) => { b.baseConfig.enableManualSelectNote = 0; }), '手动上传 only'],
        [mut(base, (b) => { b.baseConfig.targetTemplateId = 'tpl-1'; }), 'no bound 定向包'],
        [mut(base, (b) => { b.baseConfig.timePeriodType = 1; }), 'no custom schedule'],
        [mut(base, (b) => { b.baseConfig.timePeriod.mon = '1'.repeat(24); }), 'the placeholder as it is'],
        [mut(base, (b) => { b.baseConfig.windSearchSwitch = 1; }), '搜索快投 off'],
        [mut(base, (b) => { b.baseConfig.exploreState = 1; }), '一键起量 off'],
        [mut(base, (b) => { b.baseConfig.qcpxFlag = 0; }), '日常销售 is 1 or 2'],
        [mut(base, (b) => { b.baseConfig.qcpxFlag = 3; }), 'a flag the page does not have'],
        [mut(boost, (b) => { b.baseConfig.qcpxFlag = 1; }), '笔记加热 is 0'],
        // the page's ranges
        [mut(base, (b) => { b.baseConfig.campaignName = ''; }), 'an empty name'],
        [mut(base, (b) => { b.baseConfig.campaignName = ' x'; }), 'an untrimmed name'],
        [mut(base, (b) => { b.baseConfig.campaignName = 'x'.repeat(51); }), 'a 51-character name'],
        [mut(base, (b) => { b.baseConfig.campaignName = 5; }), 'a name that is not text'],
        [mut(base, (b) => { b.baseConfig.constraintValue = 9; }), 'an ROI below 0.1'],
        [mut(base, (b) => { b.baseConfig.constraintValue = 10001; }), 'an ROI above 100'],
        [mut(base, (b) => { b.baseConfig.constraintValue = 350.5; }), 'a fraction of 分'],
        [mut(base, (b) => { b.baseConfig.constraintValue = '350'; }), 'a text'],
        [mut(boost, (b) => { b.baseConfig.constraintValue = 50000; }), 'a bid above 499.99'],
        [mut(boost, (b) => { b.baseConfig.constraintValue = 30001; }), 'a bid above the budget'],
        [mut(base, (b) => { b.baseConfig.limitDayBudget = 2; }), 'an unknown budget mode'],
        [mut(base, (b) => { delete b.baseConfig.campaignDayBudget; }), 'a limited budget with no amount'],
        [mut(base, (b) => { b.baseConfig.campaignDayBudget = 29999; }), 'a budget below 300'],
        [mut(base, (b) => { b.baseConfig.campaignDayBudget = 100000000; }), 'a budget above 999999'],
        [mut(base, (b) => { b.baseConfig.campaignDayBudget = 30000.5; }), 'a fraction of 分'],
        [mut(bodyOf({ budget: 'unlimited' }), (b) => { b.baseConfig.campaignDayBudget = 30000; }), 'an unlimited budget with an amount'],
        [mut(base, (b) => { b.baseConfig.pacingMode = 3; }), 'an unknown pacing'],
        [mut(bodyOf({ budget: 'unlimited' }), (b) => { b.baseConfig.pacingMode = 1; }), '匀速投放 with 不限预算: the page sets 加速投放 there and hides the control'],
        [mut(base, (b) => { b.baseConfig.timeType = 2; }), 'an unknown time type'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.timeType = 2; }), 'an unknown time type with a valid end'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.startTime = '2026-10-20x'; }), 'a start that is not a calendar day'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.startTime = '2026/10/20'; }), 'a start in another form, on a 自定义 range'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.expireTime = '2026/12/31'; }), 'an end in another form'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.expireTime = 20261231; }), 'an end that is not a text'],
        [mut(base, (b) => { b.baseConfig.startTime = '2026/10/08'; }), 'a date in another form'],
        [mut(base, (b) => { b.baseConfig.expireTime = '2026-12-31'; }), '长期投放 with an end'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.expireTime = ''; }), '自定义 with no end'],
        [mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.expireTime = '2026-10-01'; }), 'an end before the start'],
        // the rest of the body
        [mut(base, (b) => { b.targetConfig.targetType = 3; }), 'a targeting that is not the default'],
        [mut(base, (b) => { b.targetConfig.customizeCrowdConfig = {}; }), 'no custom crowd'],
        [mut(base, (b) => { b.targetConfig.targetAge = '18-24'; }), 'an age'],
        [mut(base, (b) => { b.creativityConfig.optimizeTools = { enable: true, optimizeType: [1, 2] }; }), 'AI 优化 on'],
        [mut(base, (b) => { b.creativityConfig.aigcMaterialList = [{ x: 1 }]; }), 'AIGC materials'],
        [mut(base, (b) => { b.creativityConfig.substitutedUserId4LiveRoom = 'u'; }), 'a live key'],
        [mut(base, (b) => { b.creativityConfig.creativityList = []; }), 'no notes'],
        [mut(base, (b) => { b.creativityConfig.creativityList = Array.from({ length: 11 }, (_, i) => ({ ...clone(base.creativityConfig.creativityList[0]), noteId: `note-test-9${i}` })); }), 'eleven notes'],
        [mut(base, (b) => { b.creativityConfig.creativityList[1].noteId = NOTE_A; }), 'a note twice'],
        [mut(base, (b) => { b.pageEnterTime = 'now'; }), 'a text timestamp'],
        [mut(base, (b) => { b.pageSubmitTime = 12; }), 'a tiny timestamp'],
    ];
    for (const [b, why] of cases) assert.throws(() => accepted(b), guard, why);

    // the note entries
    const entryCases = [
        [(e) => { e.clickUrls = []; }, 'clickUrls'], [(e) => { e.creativityId = 5; }, 'creativityId'], [(e) => { e.noteRecType = 20; }, 'noteRecType'], [(e) => { e.multiSpuList = []; }, 'no product'],
        [(e) => { e.multiSpuList.push({ spuId: OTHER_SPU }); }, 'two products'], [(e) => { e.multiSpuList[0].spuId = ''; }, 'an empty product id'],
        [(e) => { e.multiSpuList[0].spuId = 5; }, 'a product id that is not a text'], [(e) => { e.multiSpuList[0].spuId = null; }, 'a null product id'], [(e) => { e.multiSpuList[0] = null; }, 'a null product'], [(e) => { e.creativityName = ''; }, 'no creative name'],
        [(e) => { e.creativityName = 'x'.repeat(51); }, 'a long creative name'], [(e) => { e.conversionType = 8; }, '搜索组件 for 日常销售'], [(e) => { e.conversionType = 0; }, '不使用组件 for 日常销售'],
        [(e) => { e.conversionType = 4; }, 'a live component'], [(e) => { e.conversionComponentTypes = [0]; }, 'positions [0] for 商品组件'], [(e) => { delete e.conversionComponentTypes; }, 'no positions'],
        [(e) => { delete e.comment; }, 'no comment'], [(e) => { e.comment = '  '; }, 'a blank comment'], [(e) => { e.comment = 'x'.repeat(101); }, 'a 101-character comment'],
        [(e) => { delete e.userDefineComment; }, 'no userDefineComment'], [(e) => { e.userDefineComment = 'yes'; }, 'a text userDefineComment'], [(e) => { e.barContent = '别的文案'; }, 'another bar content'],
        [(e) => { e.noteSourceType = 0; }, 'no source type'], [(e) => { e.noteType = 3; }, 'an unknown note type'], [(e) => { e.liveUserId = 'u1'; }, 'a live user'],
        [(e) => { e.photoFillInfo = [{ fileKey: 'k' }]; }, 'a cover'], [(e) => { e.titleFillInfo = [{ title: 't' }]; }, 'a title'], [(e) => { e.noteId = ''; }, 'an empty note id'],
    ];
    for (const [fn, why] of entryCases) assert.throws(() => accepted(mut(base, (b) => fn(b.creativityConfig.creativityList[0]))), guard, `entry: ${why}`);
    const searchBody = build(boostSpec({ component: 'search', 'search-word': '同款', comment: TYPED_TEXT }));
    const searchCases = [
        [(e) => { delete e.barContent; }, 'no search word'], [(e) => { e.barContent = 'x'.repeat(21); }, 'a long search word'], [(e) => { e.conversionComponentTypes = [1]; }, 'positions [1]'],
        [(e) => { delete e.comment; }, 'a 置顶评论区 position with no comment'], [(e) => { e.userDefineComment = true; }, 'userDefineComment for a search component'],
        [(e) => { e.conversionComponentTypes = [0]; }, 'a comment without its position'], [(e) => { e.conversionType = 4; }, 'a component that is none of the three'],
    ];
    for (const [fn, why] of searchCases) assert.throws(() => accepted(mut(searchBody, (b) => fn(b.creativityConfig.creativityList[0]))), guard, `search: ${why}`);
    assert.throws(() => accepted(mut(boost, (b) => { b.creativityConfig.creativityList[0].comment = 'x'; })), guard, 'a comment on 不使用组件');
    assert.throws(() => accepted(mut(boost, (b) => { b.creativityConfig.creativityList[0].conversionComponentTypes = [0]; })), guard, 'positions on 不使用组件');
    // a body that is not an object, and the body's own text
    assert.throws(() => assertWriteRequest({ ...post('ad:/ad/create', base), body: '[1]' }, 'ad.standard.create'), guard);
    assert.throws(() => assertWriteRequest({ ...post('ad:/ad/create', base), body: 'not json' }, 'ad.standard.create'), guard);
    assert.throws(() => assertWriteRequest(post('ad:/r2/ad/create', base), 'ad.standard.create'), guard, 'the r2 create path is not this write');
    assert.throws(() => assertWriteRequest(post('ad:/ad/create', base), 'ad.r2.create'), guard, 'and this body is not the r2 write\'s');
    assert.throws(() => assertWriteRequest(post('ad:/ad/create', base), 'ad.campaign.status'), guard);
});

// ════════ the reads, parsed strictly ════════

test('the flags: every name asked must be answered with a boolean; the gates are the page\'s lists', () => {
    const all = Object.fromEntries(FLAG_NAMES.map((n) => [n, false]));
    assert.deepEqual(readFlags(all), all);
    assert.deepEqual(readFlags({ ...all, extra: 'x' }), all);
    for (const bad of [null, [], 'x', {}, { ...all, [FLAGS.mcnAgent]: 'false' }, { ...all, [FLAGS.noteDisable]: null }, { ...all, [FLAGS.saleFsVfBlack]: 0 }]) assert.throws(() => readFlags(bad), mismatch, JSON.stringify(bad));
    const daily = parsed();
    const boostS = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' }, { today: TODAY });
    assert.deepEqual(gateProblems(daily, all), []);
    assert.match(gateProblems(daily, { ...all, [FLAGS.mcnAgent]: true })[0], /does not offer 商品推广/);
    assert.match(gateProblems(daily, { ...all, [FLAGS.saleFsVfBlack]: true })[0], /通投 ad position for 商品推广 × 日常销售/);
    assert.deepEqual(gateProblems(daily, { ...all, [FLAGS.banFeedSearch]: true }), [], 'ban_feed_search_flag is a 笔记加热 gate');
    assert.match(gateProblems(boostS, { ...all, [FLAGS.banFeedSearch]: true })[0], /笔记加热/);
    assert.deepEqual(gateProblems(boostS, { ...all, [FLAGS.saleFsVfBlack]: true }), [], 'sale_fs_vf_black is a 日常销售 gate');
    // standard_create_workflow_optimization: the new-plan page has no 投放速率, so only a plan left at 加速投放 can be made there
    const even = parsed({ pacing: 'even' });
    assert.match(gateProblems(even, { ...all, [FLAGS.workflowOptimization]: true })[0], /standard_create_workflow_optimization is on: the page does not show 投放速率/);
    assert.deepEqual(gateProblems(even, all), [], 'without the flag 匀速投放 is the page\'s choice');
    assert.deepEqual(gateProblems(daily, { ...all, [FLAGS.workflowOptimization]: true }), [], '加速投放 is what that page gives');
    assert.equal(FLAG_NAMES.includes('standard_create_workflow_optimization'), true, 'the name is asked with the others');
    // 智能优惠券 待开启: the switch is there with chengfeng_qcpx and usable by a friendly seller; 已开启 is the page's default and needs neither
    const off = parsed({ qcpx: 'off' });
    assert.match(gateProblems(off, all)[0], /chengfeng_qcpx is off: the page has no 智能优惠券 switch for this account and sends 已开启/);
    assert.match(gateProblems(off, { ...all, [FLAGS.qcpxSwitch]: true })[0], /user\/info isFriendlySeller is not true/, 'not asked yet is not a yes');
    assert.match(gateProblems(off, { ...all, [FLAGS.qcpxSwitch]: true }, { friendly: false })[0], /isFriendlySeller is not true/);
    assert.deepEqual(gateProblems(off, { ...all, [FLAGS.qcpxSwitch]: true }, { friendly: true }), []);
    assert.deepEqual(gateProblems(daily, all), [], '已开启 needs no switch');
    assert.deepEqual(gateProblems(boostS, all), [], '笔记加热 sends 0 and has no switch');
});

test('the account gate: the page\'s userAccountAbnormalArr, kind by kind, with the roles each kind applies to; what it lists but lets pass is a note, not a block', () => {
    const acct = (u = {}, a = {}, r = {}) => readAccountState({ user: userOf(u), apply: applyOf(a), resource: resourceOf(r) });
    const status = (o) => ({ userAccountStatus: { ...userOf().userAccountStatus, ...o } });
    const names = (x) => x.blocked.map((b) => b.name);
    assert.deepEqual(acct(), { blocked: [], notes: [], boostBlocked: false }, 'a normal account (the shapes seen live)');
    // 广告资质异常 / 审核冻结 (with the platform\'s own words) / 专业号被打成0级
    assert.deepEqual(names(acct({}, { subjectStatus: 2 })), ['广告资质异常']);
    assert.deepEqual(acct(status({ accountAdFreeze: '{"accountAdStatus":2,"tips":"冻结原因"}' })).blocked, [{ type: 5, name: '审核冻结', tips: '冻结原因' }]);
    assert.deepEqual(names(acct(status({ accountAdFreeze: '{"accountAdStatus":1}' }))), []);
    assert.deepEqual(acct(status({ level0: '{"isLevel0":true,"tips":"被打成0级"}' })).blocked, [{ type: 4, name: '专业号被打成0级', tips: '被打成0级' }]);
    assert.deepEqual(names(acct({ roleType: 5 }, { roleType: 5 }, {})), [], 'the 0 level is not an MCN account\'s');
    assert.deepEqual(names(acct({ roleType: 5, ...status({ level0: '{"isLevel0":true}' }) }, { roleType: 5 })), []);
    // 代子冻结: a shadow account\'s frozen sub-account, one item per reason; a frozen one with no reason is still frozen; another role is not asked
    const shadow = (agent) => acct({ roleType: 602, shadowType: 0, ...status({ agentSubAccountState: agent }) }, { roleType: 602 });
    assert.deepEqual(shadow('{"isFreeze":true,"freezeReasonList":["甲","乙"]}').blocked, [{ type: 6, name: '代子冻结', tips: '甲' }, { type: 6, name: '代子冻结', tips: '乙' }]);
    assert.deepEqual(names(shadow('{"isFreeze":true}')), ['代子冻结']);
    assert.deepEqual(names(shadow('{"isFreeze":false,"freezeReasonList":["甲"]}')), []);
    assert.deepEqual(names(acct(status({ agentSubAccountState: '{"isFreeze":true,"freezeReasonList":["甲"]}' }))), [], 'only a shadow account has one');
    // a shadow account of a KOL is read as a KOL (no 品牌封禁 for it)
    assert.deepEqual(names(acct({ roleType: 602, shadowType: 1, ...status({ isBrandPunishAccount: '{"isPunish":true}' }) }, { roleType: 602 })), []);
    assert.deepEqual(names(acct({ roleType: 602, shadowType: 0, ...status({ isBrandPunishAccount: '{"isPunish":true}' }) }, { roleType: 602 })), ['品牌封禁']);
    // 品牌封禁: not for an MCN or a KOL account; the application state's role wins
    assert.deepEqual(names(acct({ roleType: 4, ...status({ isBrandPunishAccount: '{"isPunish":true}' }) }, { roleType: 4 })), ['品牌封禁']);
    assert.deepEqual(names(acct(status({ isBrandPunishAccount: '{"isPunish":true}' }))), [], 'a KOL account (role 6)');
    assert.deepEqual(names(acct({ roleType: 6, ...status({ isBrandPunishAccount: '{"isPunish":true}' }) }, { roleType: 4 })), ['品牌封禁'], 'the application state says 品牌账号');
    assert.deepEqual(names(acct({ roleType: 5, ...status({ isBrandPunishAccount: '{"isPunish":false}' }) }, { roleType: 5 })), []);
    // 保证金异常: reason code 1; not for an MCN / KOL / agent account; not when the account is a paid-industry second-hand-luxury one
    const fund = { accountAbnormalStatus: '{"accountAbnormalReason":[{"reasonCode":3},{"reasonCode":1}]}' };
    assert.deepEqual(names(acct({ roleType: 4, ...status(fund) }, { roleType: 4 })), ['保证金异常']);
    assert.deepEqual(names(acct({ roleType: 4, ...status({ accountAbnormalStatus: '{"accountAbnormalReason":[{"reasonCode":3}]}' }) }, { roleType: 4 })), []);
    for (const role of [6, 5, 601]) assert.deepEqual(names(acct({ roleType: role, ...status(fund) }, { roleType: role })), [], `role ${role}`);
    const luxury = acct({ roleType: 4, ...status(fund) }, { roleType: 4 }, { paidIndustryOnlySecondHandLuxury: true });
    assert.deepEqual([names(luxury), luxury.boostBlocked], [[], true], 'the fund reason is then not an abnormality of the account, but it does close 笔记加热');
    // 境外个人账号
    assert.deepEqual(names(acct({ overseasKol: true })), ['境外个人账号']);
    assert.deepEqual(names(acct({ roleType: 4, overseasKol: true }, { roleType: 4 })), [], 'a KOL flag on another role');
    // 专业号过期 / MCN清退中 by role; 推广资质过期 is listed and lets the click pass
    assert.deepEqual(names(acct({ roleType: 4 }, { roleType: 4, professionalStatus: 1 })), ['专业号过期']);
    assert.deepEqual(names(acct({}, { professionalStatus: 1 })), [], 'not a KOL account\'s');
    assert.deepEqual(names(acct({ roleType: 5, ...status({ mcnCommercialCertificationStatus: '{"commercialCertificationStatus":2}' }) }, { roleType: 5 })), ['MCN清退中']);
    assert.deepEqual(names(acct({ roleType: 5, ...status({ mcnCommercialCertificationStatus: '{"commercialCertificationStatus":1}' }) }, { roleType: 5, professionalStatus: 1 })), []);
    const cert = acct({ roleType: 4 }, { roleType: 4, certStatus: 3 });
    assert.deepEqual([cert.blocked, cert.notes], [[], ['推广资质过期']]);
    assert.deepEqual(acct({ roleType: 4 }, { roleType: 4 }).notes, [], 'a passed certification (1) lists nothing');
    // a role of 0 in the application state is no role: the user\'s own stands (a KOL account, so no 品牌封禁)
    assert.deepEqual(names(acct({ roleType: 6, ...status({ isBrandPunishAccount: '{"isPunish":true}' }) }, { roleType: 0 })), []);
    assert.deepEqual(acct({}, { certStatus: 3 }).notes, [], 'a KOL account is not asked');
    // 笔记加热: the card and the click close for secondHandLuxuryLimit
    assert.equal(acct({}, {}, { secondHandLuxuryLimit: true }).boostBlocked, true);
    assert.equal(luxury.boostBlocked, true);
    assert.equal(acct({ roleType: 4 }, { roleType: 4 }, { paidIndustryOnlySecondHandLuxury: true }).boostBlocked, false, 'the paid-industry flag alone closes nothing');
    assert.equal(acct({ roleType: 4, ...status(fund) }, { roleType: 4 }).boostBlocked, false, 'nor does the fund reason alone');
    assert.deepEqual(names(acct({}, {}, { secondHandLuxuryLimit: true })), [], '立即投放 itself stays open');
    // the names are the page\'s
    assert.deepEqual(Object.values(ABNORMAL_TYPES), ['专业号过期', 'MCN清退中', '推广资质过期', '品牌封禁', '专业号被打成0级', '审核冻结', '代子冻结', '保证金异常', '广告资质异常', '境外个人账号']);

    // what the command says
    const daily = parsed();
    const boostS = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' }, { today: TODAY });
    assert.deepEqual(accountProblems(daily, acct()), []);
    assert.match(accountProblems(daily, acct({}, { subjectStatus: 2 }))[0], /^账号异常，暂不支持发布推广: 广告资质异常 \(the page disables 立即投放/);
    assert.match(accountProblems(daily, acct(status({ accountAdFreeze: '{"accountAdStatus":2,"tips":"原因"}' })))[0], /审核冻结（原因）/);
    assert.deepEqual(accountProblems(daily, acct({}, {}, { secondHandLuxuryLimit: true })), [], '日常销售 is not 笔记加热');
    assert.match(accountProblems(boostS, acct({}, {}, { secondHandLuxuryLimit: true }))[0], /^当前账号类型\/状态不支持投放笔记加热/);
    assert.equal(accountProblems(boostS, acct({}, { subjectStatus: 2 }, { secondHandLuxuryLimit: true })).length, 2);
});

test('the account gate reads strictly: a shape nobody has seen is a mismatch, and a text the page would read as {} is not "nothing" here', () => {
    const run = (u, a, r) => readAccountState({ user: u === undefined ? userOf() : u, apply: a === undefined ? applyOf() : a, resource: r === undefined ? resourceOf() : r });
    const status = (o) => userOf({ userAccountStatus: { ...userOf().userAccountStatus, ...o } });
    for (const [u, a, r, re] of [
        [{}, undefined, undefined, /user\/info answered without a user object/], [null, undefined, undefined, /user\/info answered without a user object/], [[], undefined, undefined, /user object/],
        [undefined, null, undefined, /user\/apply\/status_v2 answered without an object/], [undefined, 'x', undefined, /user\/apply\/status_v2/],
        [undefined, undefined, null, /resource\/info answered without an object/], [undefined, undefined, [], /resource\/info/],
        [undefined, undefined, resourceOf({ secondHandLuxuryLimit: undefined }), /secondHandLuxuryLimit with true or false/],
        [undefined, undefined, resourceOf({ paidIndustryOnlySecondHandLuxury: 0 }), /paidIndustryOnlySecondHandLuxury with true or false/],
        [userOf({ roleType: undefined }), undefined, undefined, /answered no roleType/], [userOf({ roleType: '6' }), undefined, undefined, /answered no roleType/],
        [userOf({ userAccountStatus: undefined }), undefined, undefined, /no userAccountStatus object/], [userOf({ userAccountStatus: 'x' }), undefined, undefined, /no userAccountStatus object/],
        [status({ level0: 'not json' }), undefined, undefined, /userAccountStatus\.level0 is not JSON/], [status({ level0: '[1]' }), undefined, undefined, /level0 is JSON that is not an object/],
        [status({ level0: { isLevel0: true } }), undefined, undefined, /level0 is not a text/], [status({ accountAdFreeze: '{' }), undefined, undefined, /accountAdFreeze is not JSON/],
        [status({ isBrandPunishAccount: 'null' }), undefined, undefined, /isBrandPunishAccount is JSON that is not an object/],
        [status({ accountAbnormalStatus: '{"accountAbnormalReason":"x"}' }), undefined, undefined, /accountAbnormalReason is not a list/],
        [status({ accountAbnormalStatus: 'oops' }), undefined, undefined, /accountAbnormalStatus is not JSON/],
        [userOf({ roleType: 602, shadowType: 0, userAccountStatus: { ...userOf().userAccountStatus, agentSubAccountState: '{' } }), applyOf({ roleType: 602 }), undefined, /agentSubAccountState is not JSON/],
        [userOf({ roleType: 5, userAccountStatus: { ...userOf().userAccountStatus, mcnCommercialCertificationStatus: '7' } }), applyOf({ roleType: 5 }), undefined, /mcnCommercialCertificationStatus is JSON that is not an object/],
    ]) assert.throws(() => run(u, a, r), (e) => mismatch(e) && re.test(e.message), re.source);
    // the texts the page leaves alone are left alone: absent, empty
    assert.deepEqual(run(status({ level0: '', accountAdFreeze: undefined, isBrandPunishAccount: '' })).blocked, []);
    // a role whose reasons are unusable rows does not break the scan
    assert.deepEqual(run(userOf({ roleType: 4, userAccountStatus: { ...userOf().userAccountStatus, accountAbnormalStatus: '{"accountAbnormalReason":[null,"x",{"reasonCode":"1"}]}' } }), applyOf({ roleType: 4 })).blocked.map((b) => b.name), ['保证金异常'], 'reasonCode is compared as a number, as the page does');
});

test('batch_note: strict on the ids and the two fields the profile sends, optional on the filters\' fields; the empty answer seen live is "none of them"', () => {
    const seen = readNoteRows({ notes: [], total: 0 }, [NOTE_A], {});
    assert.deepEqual([seen.rows.size, seen.missing], [0, [NOTE_A]]);
    const r = readNoteRows({ notes: [noteRow(NOTE_A), noteRow(NOTE_B, { noteType: 2, noteSourceType: 7, status: 10, disable: 1, invalidItem: true, cooperateState: 1, cooperateComponentType: 2 })] }, [NOTE_A, NOTE_B], {});
    assert.deepEqual(r.missing, []);
    assert.deepEqual(r.rows.get(NOTE_B), { noteId: NOTE_B, noteType: 2, noteSourceType: 7, status: 10, disable: 1, invalidItem: true, cooperateState: true, cooperateComponentType: 2 });
    assert.deepEqual(r.rows.get(NOTE_A), { noteId: NOTE_A, noteType: 1, noteSourceType: 1, status: 1, disable: null, invalidItem: false, cooperateState: false, cooperateComponentType: null });
    assert.equal(JSON.stringify([...r.rows.values()]).includes('SECRET'), false, 'a title, an image or an author is never taken');
    // the option's value wins; a row without the field is fine then, and a mismatch otherwise
    const bare = { notes: [{ noteId: NOTE_A }] };
    assert.deepEqual(readNoteRows(bare, [NOTE_A], { noteTypes: [2], noteSourceTypes: [1] }).rows.get(NOTE_A).noteType, 2);
    assert.throws(() => readNoteRows(bare, [NOTE_A], {}), (e) => mismatch(e) && /noteType is not in the answer/.test(e.message));
    assert.throws(() => readNoteRows(bare, [NOTE_A], { noteTypes: [1] }), (e) => mismatch(e) && /noteSourceType is not in the answer/.test(e.message));
    for (const bad of [undefined, null, {}, { notes: 'x' }, { notes: [{ noteType: 1 }] }, { notes: [noteRow(NOTE_A), noteRow(NOTE_A)] }, { notes: [noteRow(NOTE_A, { noteType: 5 })] }, { notes: [noteRow(NOTE_A, { noteType: '1' })] },
        { notes: [noteRow(NOTE_A, { status: 'x' })] }, { notes: [noteRow(NOTE_A, { invalidItem: 'yes' })] }, { notes: [noteRow(NOTE_A, { noteSourceType: 0 })] }, { notes: [5] }]) {
        assert.throws(() => readNoteRows(bad, [NOTE_A], {}), mismatch, JSON.stringify(bad));
    }
});

test('the page\'s note filter (Nw): the unusable statuses, the disable flag only for an account on note_disable_white_list, a 买手笔记 with an invalid product, a 店铺组件 合作笔记', () => {
    const row = (o = {}) => ({ status: null, disable: null, invalidItem: false, cooperateState: false, cooperateComponentType: null, noteSourceType: 1, ...o });
    const f = (o, extra = {}) => noteUnusable(row(o), { marketingTarget: 3, useApiNoteDisable: false, ...extra });
    assert.equal(f({}), null);
    assert.equal(f({ status: 1 }), null, 'status 1 (不属于该客户) is not in the page\'s table');
    for (const status of Object.keys(NOTE_UNUSABLE_STATUS)) assert.match(f({ status: Number(status) }), new RegExp(`status ${status}`));
    assert.deepEqual(Object.keys(NOTE_UNUSABLE_STATUS).map(Number), [2, 3, 7, 8, 9, 10, 11, 12, 13, 21, 22]);
    assert.equal(f({ disable: 1 }), null, 'without the flag the disable field is not read');
    assert.match(f({ disable: 1 }, { useApiNoteDisable: true }), /disable 1/);
    assert.match(f({ invalidItem: true, noteSourceType: 7 }), /买手笔记/);
    assert.equal(f({ invalidItem: true, noteSourceType: 1 }), null);
    assert.match(f({ cooperateState: true, cooperateComponentType: 2 }), /店铺组件/);
    assert.equal(f({ cooperateState: true, cooperateComponentType: 1 }), null);
    assert.equal(f({ invalidItem: true, noteSourceType: 7 }, { marketingTarget: 8 }), null, 'the product targets only');
    // the product targets are 日常销售 (3), 笔记加热 (4) and 新客转化 (15); the live ones (8, 14, 22) are not
    for (const mt of [3, 4, 15]) {
        assert.match(f({ invalidItem: true, noteSourceType: 7 }, { marketingTarget: mt }), /买手笔记/, `target ${mt}`);
        assert.match(f({ cooperateState: true, cooperateComponentType: 2 }, { marketingTarget: mt }), /店铺组件/, `target ${mt}`);
    }
    for (const mt of [5, 8, 14, 16, 22]) assert.equal(f({ invalidItem: true, noteSourceType: 7, cooperateState: true, cooperateComponentType: 2 }, { marketingTarget: mt }), null, `target ${mt}`);
});

test('note_relate_spu keeps the rows with a valid SKU; note_relate_comment is a map; campaign/base/list\'s empty page has totalPage 0 (seen live)', () => {
    assert.deepEqual(readRelateSpu({ relateSpuInfos: [] }), [], 'seen live');
    const rows = readRelateSpu({ relateSpuInfos: [relateRow(NOTE_A), relateRow(NOTE_B, SPU, { hasValidSku: false }), { noteId: NOTE_B, spuId: OTHER_SPU, hasValidSku: true }] });
    assert.deepEqual(rows.map((r) => [r.noteId, r.spuId, r.spuType, r.spuOwnerSellerId]), [[NOTE_A, SPU, 1, OWNER], [NOTE_B, OTHER_SPU, undefined, undefined]]);
    assert.equal(JSON.stringify(rows).includes('SECRET'), false);
    for (const bad of [undefined, {}, { relateSpuInfos: {} }, { relateSpuInfos: [{ spuId: SPU, hasValidSku: true }] }, { relateSpuInfos: [{ noteId: NOTE_A, hasValidSku: true }] },
        { relateSpuInfos: [{ noteId: NOTE_A, spuId: SPU }] }, { relateSpuInfos: [7] }]) assert.throws(() => readRelateSpu(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual([...readRelateComments({ relateCommentMap: {} })], [], 'seen live');
    assert.deepEqual([...readRelateComments({ relateCommentMap: { [NOTE_A]: OWN_TEXT, [NOTE_B]: '' } })], [[NOTE_A, OWN_TEXT]]);
    for (const bad of [undefined, {}, { relateCommentMap: [] }, { relateCommentMap: 'x' }, { relateCommentMap: { [NOTE_A]: 5 } }]) assert.throws(() => readRelateComments(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readNamePage({ totalCount: 0, totalPage: 0, dataList: [], pageNum: 1, pageSize: 100 }, NAME), { taken: false, totalPage: 0, rows: 0 });
    assert.deepEqual(readNamePage({ dataList: [{ campaignName: 'other', campaignId: 1 }, { campaignName: NAME, campaignId: 2 }], totalPage: 3 }, NAME), { taken: true, totalPage: 3, rows: 2 });
    assert.equal(readNamePage({ dataList: [{ campaignName: `${NAME} copy` }] }, NAME).taken, false, 'an exact name, as the page compares');
    assert.equal(readNamePage({ dataList: [] }, NAME).totalPage, 1, 'no totalPage reads as one page, as the page does');
    for (const bad of [undefined, {}, { dataList: 'x' }, { dataList: [7] }, { dataList: [], totalPage: 'x' }, { dataList: [], totalPage: -1 }]) assert.throws(() => readNamePage(bad, NAME), mismatch, JSON.stringify(bad));
    assert.deepEqual(nameListBody(NAME, 2), { name: NAME, marketingTargetList: [3, 4, 15, 8, 14, 22], page: { pageIndex: 2, pageSize: 100 } });
});

test('resolveNotes: every reason the page would not let a note through, said once per note; nothing is guessed', () => {
    const spec = parsed();
    const missing = resolved(spec, { rows: new Map(), missing: [NOTE_A, NOTE_B] });
    assert.equal(missing.conflicts.length, 1);
    assert.match(missing.conflicts[0], /did not answer notes note-test-000001, note-test-000002/);
    const unusable = resolved(spec, { rows: new Map([[NOTE_A, { noteId: NOTE_A, noteType: 1, noteSourceType: 1, status: 3 }], [NOTE_B, { noteId: NOTE_B, noteType: 1, noteSourceType: 1, status: null, invalidItem: false }]]), comments: new Map([[NOTE_A, OWN_TEXT]]) });
    assert.deepEqual(unusable.notes.map((n) => n.noteId), [NOTE_B]);
    assert.match(unusable.conflicts[0], /note note-test-000001 is one the page drops.*status 3/);
    const unbound = resolved(spec, { relate: [{ noteId: NOTE_A, spuId: OTHER_SPU, hasValidSku: true }] });
    assert.equal(unbound.conflicts.length, 2);
    assert.match(unbound.conflicts[0], /note note-test-000001 is not bound to product spu-test-0001 \(it is bound to spu-test-0002\)/);
    assert.match(unbound.conflicts[1], /bound to no product with a valid SKU/);
    // a note with no text of its own and no --comment
    const noText = resolveNotes(parsed({ comment: undefined }), {
        rows: resolved(spec).notes.length ? new Map(spec.noteIds.map((id) => [id, { noteId: id, noteType: 1, noteSourceType: 1, status: null }])) : new Map(), missing: [],
        relate: spec.noteIds.map((id) => ({ noteId: id, spuId: SPU, hasValidSku: true })), comments: new Map([[NOTE_A, OWN_TEXT]]), flags: {},
    });
    assert.deepEqual(noText.notes.map((n) => n.noteId), [NOTE_A]);
    assert.match(noText.conflicts[0], /note note-test-000002 has no 置顶评论区 text on its product: give --comment/);
    // the same pair twice is one pair (the page's multi mode keeps one row per note and product)
    const twice = resolved(spec, { relate: [...spec.noteIds, ...spec.noteIds].map((id) => ({ noteId: id, spuId: SPU, spuType: 1, hasValidSku: true })) });
    assert.equal(twice.notes.length, 2);
    // 搜索组件 and 不使用组件 do not need the note's own text
    const boost = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' }, { today: TODAY });
    assert.equal(resolved(boost).conflicts.length, 0);
});

// ════════ the read-back ════════

/** What the platform would store and answer for a created body (faithful: the same values, a far date for 长期投放). */
function detailOf(body, over = {}) {
    const base = { ...body.baseConfig, campaignId: ID, state: 1 };
    if (base.timeType === 0) base.expireTime = '2919-01-01';
    const d = {
        baseConfig: { ...base, ...(over.base ?? {}) },
        targetConfig: { ...body.targetConfig, ...(over.target ?? {}) },
        ...(body.keywordInfo ? { keywordInfo: body.keywordInfo } : {}),
        creativityConfig: {
            creativityList: body.creativityConfig.creativityList.map((e, i) => ({ ...e, creativityId: 7000 + i })),
            optimizeTools: body.creativityConfig.optimizeTools, aigcMaterialList: [], ...(over.creativity ?? {}),
        },
    };
    return d;
}

test('the read-back plan names every key of the body: compared, or listed as not verifiable with a reason; a faithful detail matches all of it', () => {
    const body = bodyOf();
    const plan = readBackPlan(body);
    // every baseConfig key is compared, except the schedule placeholder (listed)
    for (const k of Object.keys(body.baseConfig)) {
        if (k === 'timePeriod') { assert.ok(plan.unverifiable.some((u) => u.field === 'baseConfig.timePeriod')); continue; }
        assert.ok(`baseConfig.${k}` in plan.requested, `baseConfig.${k} has a read-back rule`);
    }
    for (const k of Object.keys(body.targetConfig)) assert.ok(`targetConfig.${k}` in plan.requested, k);
    assert.ok(plan.unverifiable.some((u) => u.field === 'keywordInfo'));
    assert.ok(plan.unverifiable.some((u) => /photoFillInfo \/ titleFillInfo/.test(u.field) && u.field.includes(NOTE_A)));
    assert.ok(plan.unverifiable.some((u) => /pageEnterTime/.test(u.field)));
    assert.ok(plan.unverifiable.every((u) => typeof u.reason === 'string' && u.reason.length > 20));
    assert.equal(plan.requested['baseConfig.campaignName'], nameDigest(NAME));
    assert.equal(JSON.stringify(plan.requested).includes(NAME), false, 'the name, and the creative names made of it, are compared by a digest, never printed');
    assert.equal(plan.requested['baseConfig.expireTime'], 'long-term');
    assert.equal(plan.requested['baseConfig.timeType'], 0);
    // a faithful answer matches everything requested
    const observed = observedFromDetail(detailOf(body), plan.requested);
    const cmp = compareFields(plan.requested, observed);
    assert.deepEqual([cmp.mismatched, cmp.unverified], [[], []]);
    assert.ok(cmp.matched.length > 40);
    // a 自定义 end date and an unlimited budget
    const custom = bodyOf({ end: '2026-12-31', budget: 'unlimited' });
    const p2 = readBackPlan(custom);
    assert.equal('baseConfig.campaignDayBudget' in p2.requested, false);
    assert.equal(p2.requested['baseConfig.expireTime'], '2026-12-31');
    const c2 = compareFields(p2.requested, observedFromDetail(detailOf(custom), p2.requested));
    assert.deepEqual([c2.mismatched, c2.unverified], [[], []]);
});

test('the read-back finds what moved and what is not there: a changed value is a mismatch, a missing field is unverified, never a match', () => {
    const body = bodyOf();
    const plan = readBackPlan(body);
    const check = (over, pick) => {
        const c = compareFields(plan.requested, observedFromDetail(detailOf(body, over), plan.requested));
        return pick(c);
    };
    assert.deepEqual(check({ base: { campaignDayBudget: 50000 } }, (c) => c.mismatched.map((m) => [m.field, m.requested, m.observed])), [['baseConfig.campaignDayBudget', 30000, 50000]]);
    assert.deepEqual(check({ base: { startTime: '2026-10-09' } }, (c) => c.mismatched.map((m) => m.field)), ['baseConfig.startTime'], 'a future start the platform moved is reported as it is');
    assert.deepEqual(check({ base: { expireTime: '2026-12-31' } }, (c) => c.mismatched.map((m) => m.field).sort()), ['baseConfig.expireTime', 'baseConfig.timeType'], '长期投放 read back with a finite end');
    assert.deepEqual(check({ base: { campaignName: 'another' } }, (c) => c.mismatched.map((m) => m.field)), ['baseConfig.campaignName']);
    assert.deepEqual(check({ target: { targetGender: '1' } }, (c) => c.mismatched.map((m) => m.field)), ['targetConfig.targetGender']);
    assert.deepEqual(check({ creativity: { optimizeTools: { enable: true, optimizeType: [1] } } }, (c) => c.mismatched.map((m) => m.field)), ['creativityConfig.optimizeTools']);
    assert.deepEqual(check({ base: { qcpxFlag: undefined, windSearchSwitch: undefined } }, (c) => c.unverified.sort()), ['baseConfig.qcpxFlag', 'baseConfig.windSearchSwitch']);
    assert.deepEqual(check({ creativity: { creativityList: [] } }, (c) => c.mismatched.map((m) => m.field)), ['creativityConfig.noteIds']);
    // a note the platform stored differently
    const moved = detailOf(body);
    moved.creativityConfig.creativityList[1].conversionType = 0;
    moved.creativityConfig.creativityList[0].comment = 'another text';
    const c = compareFields(plan.requested, observedFromDetail(moved, plan.requested));
    assert.deepEqual(c.mismatched.map((m) => m.field).sort(), [`creativityConfig.note.${NOTE_A}.comment`, `creativityConfig.note.${NOTE_B}.conversionType`]);
    // the detail without a baseConfig object is not an answer
    for (const bad of [undefined, null, {}, { baseConfig: [] }, { baseConfig: 'x' }]) assert.throws(() => observedFromDetail(bad, plan.requested), mismatch, JSON.stringify(bad));
    assert.equal(pauseHint(ID), `xhs campaign-status --campaign-id ${ID} --action pause --kind standard --execute`);
});

// ════════ edges: each bound on its own (found by mutation) ════════

test('the page\'s constants and the edges of every bound: the value at the limit passes, one past it is refused', () => {
    assert.deepEqual([LIMITS.pageMaxNotes, LIMITS.maxNotes, LIMITS.nameMax, LIMITS.commentMax, LIMITS.searchWordMax, LIMITS.ownCommentSanityMax, LIMITS.bidMinYuan, LIMITS.roiMax, LIMITS.otherBidMax, LIMITS.orderBidMax,
        LIMITS.budgetMinYuan, LIMITS.budgetMaxYuan], [100, 10, 50, 30, 20, 100, 0.1, 100, 499.99, 90000, 300, 999999]);
    assert.equal(parsed({ name: 'x'.repeat(50) }).name.length, 50);
    assert.equal(parsed({ name: `  ${'x'.repeat(50)}  ` }).name.length, 50, 'the input trims: 50 characters after the trim are fine');
    const ten = Array.from({ length: 10 }, (_, i) => `note-test-${String(i).padStart(6, '0')}`);
    assert.equal(parsed({ 'note-id': ten }).noteIds.length, 10);
    assert.equal(parsed({ comment: 'x'.repeat(30) }).comment.length, 30);
    const boost = { 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' };
    assert.equal(readCreateOptions({ ...boost, component: 'search', 'search-word': 'x'.repeat(20) }, { today: TODAY }).searchWord.length, 20);
    for (const t of ['0', '1', '2']) assert.deepEqual(parsed({ 'note-type': [t] }).noteTypes, [Number(t), Number(t)]);
    assert.deepEqual(parsed({ 'note-source-type': ['1', '7'] }).noteSourceTypes, [1, 7]);
    // the messages name the option that was wrong
    assert.throws(() => readCreateOptions({ ...boost, bid: '1.234' }, { today: TODAY }), (e) => usage(e) && /^\[USAGE\] --bid must be a positive number/.test(e.message));
    assert.throws(() => parsed({ roi: '3.123' }), (e) => usage(e) && /^\[USAGE\] --roi must be a positive number/.test(e.message));
    // the page's RK: an ROI target caps the bid at 100, an order target at 90000, any other at 499.99, each at most the budget
    for (const t of ROI_TARGETS) assert.equal(bidMaxYuan({ optimizeTarget: t, budget: { unlimited: false, fen: 30000 } }), 100, `ROI target ${t}`);
    for (const t of ORDER_TARGETS) {
        assert.equal(bidMaxYuan({ optimizeTarget: t, budget: { unlimited: true } }), 90000, `order target ${t}`);
        assert.equal(bidMaxYuan({ optimizeTarget: t, budget: { unlimited: false, fen: 5000000 } }), 50000, `order target ${t} under a 50000 元 budget`);
    }
    for (const t of [0, 1, 11, 14, 42, 46]) assert.equal(bidMaxYuan({ optimizeTarget: t, budget: { unlimited: true } }), 499.99, `other target ${t}`);
    assert.deepEqual([...ROI_TARGETS], [17, 25, 86, 88, 95, 96, 83, 84]);
    assert.deepEqual([...ORDER_TARGETS], [4, 24, 87, 89, 94]);
    assert.deepEqual(nameListBody(NAME), nameListBody(NAME, 1), 'the first page by default');
});

test('the registry\'s edges: a 50-character name, a one-day campaign, ten notes, a 100-character own comment and a 499.99 bid pass; one past each is refused', () => {
    const base = bodyOf();
    const mut = (src, fn) => { const b = clone(src); fn(b); return b; };
    assert.equal(accepted(bodyOf({ name: 'x'.repeat(50) })).id, 'ad.standard.create');
    assert.equal(accepted(bodyOf({ start: '2026-10-09', end: '2026-10-09' })).id, 'ad.standard.create', 'the end may be the start');
    const ten = Array.from({ length: 10 }, (_, i) => `note-test-${String(i).padStart(6, '0')}`);
    assert.equal(accepted(bodyOf({ 'note-id': ten })).id, 'ad.standard.create');
    const hundred = mut(base, (b) => { b.creativityConfig.creativityList[0].comment = 'x'.repeat(100); b.creativityConfig.creativityList[0].userDefineComment = false; });
    assert.equal(accepted(hundred).id, 'ad.standard.create', 'a note\'s own text may be longer than the typed limit');
    const boost = (extra) => {
        const s = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: 'unlimited', bid: '499.99', ...extra }, { today: TODAY });
        return buildCreateBody(s, resolved(s).notes, { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    };
    assert.equal(accepted(boost({})).id, 'ad.standard.create');
    assert.throws(() => accepted(mut(boost({}), (b) => { b.baseConfig.constraintValue = 50000; })), guard, 'a bid above 499.99 under an unlimited budget: only the bid\'s own bound refuses it');
    assert.throws(() => accepted(mut(base, (b) => { b.baseConfig.campaignName = 'x'.repeat(51); })), (e) => guard(e) && /51 characters/.test(e.message));
    // a missing or wrong-typed object is a refusal, never a crash
    for (const fn of [(b) => { delete b.creativityConfig; }, (b) => { b.creativityConfig = 5; }, (b) => { delete b.baseConfig; }, (b) => { b.baseConfig = []; }, (b) => { b.targetConfig = null; },
        (b) => { b.creativityConfig.creativityList = [null]; }, (b) => { b.creativityConfig.creativityList = [5]; }, (b) => { b.creativityConfig.creativityList = 'x'; },
        (b) => { b.baseConfig.campaignDayBudget = null; }, (b) => { b.baseConfig.timePeriod = null; }]) {
        assert.throws(() => accepted(mut(base, fn)), guard, fn.toString());
    }
    // a continue flag is named, at any depth the scan reaches (not only refused by another rule)
    const named = (fn) => standardCreateProblem(mut(base, fn));
    assert.match(named((b) => { b.confirmDelivery = true; }), /confirmDelivery/);
    assert.match(named((b) => { b.creativityConfig.creativityList[0].multiSpuList[0].extra = { confirmDeep: 1 }; }), /confirmDeep/, 'six levels down');
    assert.match(named((b) => { b.baseConfig.timePeriod.ignoreNotice = 1; }), /ignoreNotice/);
    assert.match(named((b) => { b.baseConfig.bypassExpressNoVerification = 1; }), /bypassExpressNoVerification/);
    // 不使用组件 carries nothing of a component, each key on its own
    const none = (extra) => mut(boost({ budget: '300', bid: '1.5' }), (b) => Object.assign(b.creativityConfig.creativityList[0], extra));
    for (const extra of [{ barContent: 'x' }, { userDefineComment: true }, { comment: 'x' }, { conversionComponentTypes: [0] }]) assert.throws(() => accepted(none(extra)), guard, JSON.stringify(extra));
});

test('the registry\'s edges for the 搜索组件, the note type and the page\'s timestamps: the value at the limit passes, one past it (or an empty one) is refused', () => {
    const boostBody = (extra) => {
        const s = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5', component: 'search', 'search-word': '同款', ...extra }, { today: TODAY });
        return buildCreateBody(s, resolved(s).notes, { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    };
    const mut = (src, fn) => { const b = clone(src); fn(b); return b; };
    const entry = (b) => b.creativityConfig.creativityList[0];
    const said = (re) => (e) => guard(e) && re.test(e.message);

    // the search word: 1 to 20 characters, a text
    assert.equal(accepted(boostBody({ 'search-word': 'x'.repeat(20) })).id, 'ad.standard.create');
    assert.throws(() => accepted(mut(boostBody({}), (b) => { entry(b).barContent = 'x'.repeat(21); })), said(/search word/));
    for (const bad of ['', '   ', undefined, 5, null]) assert.throws(() => accepted(mut(boostBody({}), (b) => { entry(b).barContent = bad; })), said(/search word/), `barContent ${JSON.stringify(bad)}`);

    // the 置顶评论区 text of a 搜索组件: there exactly when its position is, a text of 1 to 30 characters
    assert.equal(accepted(boostBody({ comment: 'y'.repeat(30) })).id, 'ad.standard.create');
    const withComment = boostBody({ comment: TYPED_TEXT });
    for (const bad of ['y'.repeat(31), '', '   ', 5, null]) assert.throws(() => accepted(mut(withComment, (b) => { entry(b).comment = bad; })), said(/comment is a text of 1 to 30/), `comment ${JSON.stringify(bad)}`);
    assert.throws(() => accepted(mut(withComment, (b) => { delete entry(b).comment; })), said(/comment is a text of 1 to 30/), 'the position without a text');
    assert.throws(() => accepted(mut(boostBody({}), (b) => { entry(b).comment = 'x'; })), said(/comment is a text of 1 to 30/), 'a text without the position');

    // the note type: 0, 1 and 2 are the page's; anything else is not
    for (const t of [0, 1, 2]) assert.equal(accepted(mut(boostBody({}), (b) => { entry(b).noteType = t; })).id, 'ad.standard.create', `noteType ${t}`);
    for (const t of [3, -1, null, '1']) assert.throws(() => accepted(mut(boostBody({}), (b) => { entry(b).noteType = t; })), said(/noteType/), `noteType ${JSON.stringify(t)}`);

    // the page's timestamps are epoch milliseconds: the edge, 1e12, passes; one below it, a fraction and a text do not
    const edge = mut(boostBody({ end: '2026-10-20' }), (b) => { b.pageEnterTime = 1e12; b.pageSubmitTime = 1e12; });     // a 自定义 range, so the start may be a day after the click
    assert.equal(accepted(edge).id, 'ad.standard.create');
    for (const [k, v] of [['pageEnterTime', 1e12 - 1], ['pageSubmitTime', 1e12 - 1], ['pageEnterTime', 1.5e12 + 0.5], ['pageSubmitTime', '1700000000000']]) {
        assert.throws(() => accepted(mut(edge, (b) => { b[k] = v; })), said(/timestamps/), `${k} ${v}`);
    }
});

test('the days of a start: a 长期投放 starts today (the day it was chosen), a 自定义 range may start on any day from the day the page was entered', () => {
    const DAY = 86400000;
    const mut = (src, fn) => { const b = clone(src); fn(b); return b; };
    // as built: the page entered and the click on the same day
    assert.equal(accepted(bodyOf()).id, 'ad.standard.create');
    assert.equal(accepted(bodyOf({ start: TODAY, end: '2026-12-31' })).id, 'ad.standard.create');
    assert.equal(accepted(bodyOf({ start: '2026-10-09', end: '2026-12-31' })).id, 'ad.standard.create', 'a later start of a 自定义 range');
    // a run that crosses midnight: the page was entered yesterday, so yesterday's start is the page's
    assert.equal(accepted(bodyOf({}, { enter: NOW_MS, submit: NOW_MS + DAY })).id, 'ad.standard.create', 'a 长期投放 chosen before the click');
    // a 长期投放 cannot start later than the day of the click
    assert.throws(() => accepted(mut(bodyOf(), (b) => { b.baseConfig.startTime = '2026-10-09'; })), (e) => guard(e) && /长期投放 starts today.*startTime is 2026-10-09/.test(e.message));
    // and no start is before the day the page was entered
    assert.throws(() => accepted(mut(bodyOf({ end: '2026-12-31' }), (b) => { b.baseConfig.startTime = '2026-10-07'; })), (e) => guard(e) && /startTime 2026-10-07 is before 2026-10-08, the day the page was entered/.test(e.message));
    assert.throws(() => accepted(mut(bodyOf(), (b) => { b.baseConfig.startTime = '2026-10-07'; })), guard);
    // the options say the same: a later start is a 自定义 range's
    assert.throws(() => parsed({ start: '2026-10-09' }), (e) => usage(e) && /--start 2026-10-09 needs --end/.test(e.message));
    assert.equal(parsed({ start: TODAY }).timeType, E.timeLongTerm, 'today is what a 长期投放 starts on');
});

test('a continue / bypass flag is found however deep it sits; a very deep body does not overflow the scan and a body that refers to itself ends it', () => {
    const base = bodyOf();
    const nest = (levels, leaf) => { let o = leaf; for (let i = 0; i < levels; i += 1) o = i % 2 === 0 ? { nest: o } : [o]; return o; };
    for (const levels of [1, 6, 7, 12, 40]) {
        const b = clone(base);
        b.baseConfig.timePeriod = nest(levels, { ignoreWarning: true });
        assert.match(standardCreateProblem(b), /ignoreWarning/, `${levels} levels down`);
    }
    // 5000 levels: a recursive scan would overflow the stack
    let deepest = { confirmDelivery: 1 };
    for (let i = 0; i < 5000; i += 1) deepest = { n: deepest };
    assert.match(standardCreateProblem({ ...clone(base), extra: deepest }), /confirmDelivery/);
    // the same object reached twice is read once, so a cycle ends (and is not a flag)
    const loop = clone(base);
    loop.self = loop;
    loop.baseConfig.again = loop.baseConfig;
    assert.doesNotThrow(() => standardCreateProblem(loop));
    assert.match(standardCreateProblem(loop), /baseConfig carries again/);
});

test('the parsers hold their edges: a null row, an empty note id, the same pair twice, a null field is not present, an absent optimizeTools is unverified, positions compare as numbers', () => {
    assert.throws(() => readRelateSpu({ relateSpuInfos: [null] }), mismatch);
    assert.throws(() => readRelateSpu({ relateSpuInfos: [{ noteId: '', spuId: SPU, hasValidSku: true }] }), (e) => mismatch(e) && /no noteId/.test(e.message));
    assert.throws(() => readRelateSpu({ relateSpuInfos: [{ noteId: NOTE_A, spuId: '', hasValidSku: true }] }), (e) => mismatch(e) && /no spuId/.test(e.message));
    assert.deepEqual(readRelateSpu({ relateSpuInfos: [{ noteId: NOTE_A, spuId: SPU, hasValidSku: 1 }, { noteId: NOTE_B, spuId: SPU, hasValidSku: 0 }] }).map((r) => r.noteId), [NOTE_A], 'a 0 / 1 flag is read as the page reads it');
    assert.throws(() => readRelateSpu({ relateSpuInfos: [{ noteId: NOTE_A, spuId: SPU, hasValidSku: 'yes' }] }), mismatch);
    const spec = parsed();
    const twice = resolved(spec, { relate: [{ noteId: NOTE_A, spuId: OTHER_SPU, hasValidSku: true }, { noteId: NOTE_A, spuId: OTHER_SPU, hasValidSku: true }, { noteId: NOTE_B, spuId: SPU, hasValidSku: true }] });
    assert.match(twice.conflicts[0], /\(it is bound to spu-test-0002\):/, 'one row per pair');
    assert.equal(readNoteRows({ notes: [noteRow(NOTE_A, { cooperateState: undefined })] }, [NOTE_A], {}).rows.get(NOTE_A).cooperateState, false);
    assert.equal(readNoteRows({ notes: [noteRow(NOTE_A, { cooperateState: 0 })] }, [NOTE_A], {}).rows.get(NOTE_A).cooperateState, false);
    // a row with a null note id is a row with none; the note types are the page's 0 / 1 / 2
    assert.throws(() => readNoteRows({ notes: [noteRow(NOTE_A, { noteId: null })] }, [NOTE_A], {}), (e) => mismatch(e) && /no noteId/.test(e.message));
    assert.throws(() => readNoteRows({ notes: [noteRow(NOTE_A, { noteId: '' })] }, [NOTE_A], {}), (e) => mismatch(e) && /no noteId/.test(e.message));
    assert.equal(readNoteRows({ notes: [noteRow(NOTE_A, { noteType: 0 })] }, [NOTE_A], {}).rows.get(NOTE_A).noteType, 0);
    assert.throws(() => readNoteRows({ notes: [noteRow(NOTE_A, { noteType: 3 })] }, [NOTE_A], {}), mismatch);
    // note_relate_comment: a note with a null or empty text has none; a text is kept; anything else is a shape nobody has seen
    assert.deepEqual([...readRelateComments({ relateCommentMap: { [NOTE_A]: null, [NOTE_B]: '' } })], []);
    assert.deepEqual([...readRelateComments({ relateCommentMap: { [NOTE_A]: OWN_TEXT, [NOTE_B]: null } })], [[NOTE_A, OWN_TEXT]]);
    assert.throws(() => readRelateComments({ relateCommentMap: { [NOTE_A]: 5 } }), mismatch);
    // a blank text a note "has" is no text: the typed --comment is used, and without one the note is refused
    const typedOver = resolved(parsed(), { comments: new Map([[NOTE_A, '   ']]) });
    assert.deepEqual(typedOver.notes.map((n) => [n.relateComment, n.commentSource]), [[null, 'option'], [null, 'option']]);
    const blank = resolved(parsed({ comment: undefined }), { comments: new Map([[NOTE_A, '   '], [NOTE_B, OWN_TEXT]]) });
    assert.match(blank.conflicts[0], new RegExp(`note ${NOTE_A} has no 置顶评论区 text`));
    assert.deepEqual(blank.notes.map((n) => n.noteId), [NOTE_B], 'only the note with a text of its own goes on');
    // a field the platform answers null is not there: unverified, never a mismatch against null
    const body = bodyOf();
    const plan = readBackPlan(body);
    const c = compareFields(plan.requested, observedFromDetail(detailOf(body, { base: { qcpxFlag: null, windSearchSwitch: null, exploreState: null } }), plan.requested));
    assert.deepEqual(c.unverified.sort(), ['baseConfig.exploreState', 'baseConfig.qcpxFlag', 'baseConfig.windSearchSwitch']);
    assert.deepEqual(c.mismatched, []);
    const noTools = compareFields(plan.requested, observedFromDetail(detailOf(body, { creativity: { optimizeTools: undefined } }), plan.requested));
    assert.deepEqual([noTools.unverified, noTools.mismatched], [['creativityConfig.optimizeTools'], []]);
    const halfTools = compareFields(plan.requested, observedFromDetail(detailOf(body, { creativity: { optimizeTools: { enable: false } } }), plan.requested));
    assert.deepEqual(halfTools.unverified, ['creativityConfig.optimizeTools']);
    const unsorted = detailOf(body);
    unsorted.creativityConfig.creativityList[0].conversionComponentTypes = [1, 0];
    unsorted.creativityConfig.creativityList[1].conversionComponentTypes = [1, 0];
    const u = compareFields(plan.requested, observedFromDetail(unsorted, plan.requested));
    assert.deepEqual(u.mismatched, [], 'the positions are compared sorted, as numbers');
    // the not-verifiable group of userDefineComment exists exactly when a note carries it
    assert.ok(readBackPlan(body).unverifiable.some((x) => /userDefineComment/.test(x.field)));
    const boostS = readCreateOptions({ 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' }, { today: TODAY });
    const boostBody = buildCreateBody(boostS, resolved(boostS).notes, { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    assert.equal(readBackPlan(boostBody).unverifiable.some((x) => /userDefineComment/.test(x.field)), false);
    assert.equal(readBackPlan(boostBody).unverifiable.some((x) => x.field === 'keywordInfo'), false);
    // the digest is the first 12 hex characters of the SHA-256 of the text (a known vector)
    assert.equal(nameDigest('abc'), 'ba7816bf8f01');
    // rows of the detail's list that are no note are not notes
    const junk = detailOf(body);
    junk.creativityConfig.creativityList = [null, 5, { noteId: null }, { noteId: undefined }, ...junk.creativityConfig.creativityList];
    const seenIds = observedFromDetail(junk, plan.requested)['creativityConfig.noteIds'];
    assert.deepEqual(seenIds, [NOTE_A, NOTE_B].sort());
    // the positions of the body are compared sorted, whatever order a body lists them in
    const unsortedBody = clone(body);
    unsortedBody.creativityConfig.creativityList[0].conversionComponentTypes = [1, 0];
    assert.deepEqual(readBackPlan(unsortedBody).requested[`creativityConfig.note.${NOTE_A}.conversionComponentTypes`], [0, 1]);
    // an own text of a note that says nothing is no own text: the typed one is used, and the note is the typed text's
    const blankOwn = buildCreateBody(parsed(), [{ noteId: NOTE_A, noteType: 1, noteSourceType: 1, spu: { spuId: SPU, spuType: 1, spuOwnerSellerId: OWNER }, relateComment: '' }], { creativityName: 'n', enterTime: NOW_MS, submitTime: NOW_MS });
    assert.deepEqual([blankOwn.creativityConfig.creativityList[0].comment, blankOwn.creativityConfig.creativityList[0].userDefineComment], [TYPED_TEXT, true]);
});

// ════════ the command, against a simulated platform ════════

/**
 * The simulated platform. cfg: flags (name → boolean), existing (names already taken), notes / relate / comments (the reads), createAnswer (replaces the create's), detail ('faithful' |
 * a function body → detail), lagReads (the detail answers 100163 this many times first), pause ('apply' | 'ignore' | 'refuse'), pauseListOther (the pause's 简单投 list read finds the plan or not).
 */
function platform(cfg = {}) {
    const c = {
        flags: {}, existing: [], notes: [noteRow(NOTE_A), noteRow(NOTE_B)], relate: [relateRow(NOTE_A), relateRow(NOTE_B)], comments: { [NOTE_A]: OWN_TEXT }, createAnswer: null, detail: 'faithful',
        lagReads: 0, pause: 'apply', names: null, detailAnswer: null, listAnswer: null, friendly: true, user: null, apply: null, resource: null, ...cfg,
    };
    const st = { creates: [], statuses: [], created: null, enabled: 1, detailReads: 0, listBodies: [], nameReads: 0 };
    const handler = (r) => {
        const path = r.pathname;
        if (path === URL_OF.whitelist) return ok(Object.fromEntries(r.body.checkNameList.map((n) => [n, c.flags[n] === true])));
        if (path === URL_OF.user) return ok(c.user ?? userOf({ isFriendlySeller: c.friendly }));
        if (path === URL_OF.apply) return ok(c.apply ?? applyOf());
        if (path === URL_OF.resource) return ok(c.resource ?? resourceOf());
        if (path === URL_OF.names) {
            st.nameReads += 1;
            if (c.names) return c.names(r);
            const rows = c.existing.map((name, i) => ({ campaignName: name, campaignId: 100 + i }));
            return ok({ totalCount: rows.length, totalPage: rows.length ? 1 : 0, dataList: rows, pageNum: r.body.page.pageIndex, pageSize: 100 });
        }
        if (path === URL_OF.notes) return ok({ notes: c.notes.filter((n) => r.body.noteIdList.includes(n.noteId)), total: c.notes.length });
        if (path === URL_OF.relate) return ok({ relateSpuInfos: c.relate.filter((x) => r.body.noteIdList.includes(x.noteId)) });
        if (path === URL_OF.comment) return ok({ relateCommentMap: Object.fromEntries(Object.entries(c.comments).filter(([k]) => r.body.noteIdList.includes(k))) });
        if (path === URL_OF.create) {
            st.creates.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            st.created = r.body;
            return c.createAnswer ?? ok({ campaignId: ID });
        }
        if (path === URL_OF.detail) {
            st.detailReads += 1;
            if (c.detailAnswer) return c.detailAnswer;
            // the answer for an id the platform does not know, seen live 2026-10-14 (HTTP 200, code 100163, success false, data null): what a just-created plan may answer before it is readable
            if (!st.created || st.detailReads <= c.lagReads) return { code: 100163, success: false, msg: '不支持该计划查询', data: null };
            const d = detailOf(st.created);
            return ok(typeof c.detail === 'function' ? c.detail(d, st.created) : d);
        }
        if (path === URL_OF.status) {
            st.statuses.push(r.body);
            if (c.pause === 'refuse') return { code: 100100, success: false, msg: '计划状态不允许操作', data: null };
            if (c.pause === 'apply') st.enabled = 0;
            return ok({});
        }
        if (path === URL_OF.list) {
            st.listBodies.push(r.body);
            const isR2 = r.body.creationType === 3;
            if (c.listAnswer && !isR2) return c.listAnswer;
            const here = st.created && !isR2 && r.body.id === ID;
            return ok({ dataList: here ? [{ campaignId: ID, campaignEnable: st.enabled, campaignFilterState: st.enabled === 1 ? 1 : 2 }] : [], totalCount: here ? 1 : 0, totalPage: here ? 1 : 0, pageNum: 1, pageSize: 20 });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

const run = async (opts, cfg, { now } = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    if (now) h.ctx.now = () => now;
    const out = await cmd.run({ ...BASE, execute: true, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(P, '')}`);

test('preview: nothing is read, nothing is sent, no browser; the page\'s body with the fields that need a read marked; the cannotVerify list; the pause only described', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    const out = await cmd.run({ ...BASE, 'pause-after-create': true }, h.ctx);
    assert.equal(h.seen.length, 0);
    assert.deepEqual([out.exitCode, out.result.executed, out.result.summary.overall, out.result.write.id, out.result.write.risk, out.result.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'ad.standard.create', 'money', true]);
    const it = out.result.items[0];
    assert.equal(it.outcome, 'PREVIEW');
    assert.deepEqual([it.request.method, it.request.url], ['POST', 'https://ark.xiaohongshu.com/api/edith/ad/ad/create']);
    assert.deepEqual(Object.keys(it.request.headers).slice(0, 3), ['uploader-bizname', 'uploader-scene', 'uploader-keys']);
    const e = it.request.body.creativityConfig.creativityList[0];
    assert.match(e.noteType, /read at --execute: note\/batch_note/);
    assert.match(e.multiSpuList[0].spuOwnerSellerId, /read at --execute/);
    assert.equal(e.comment, TYPED_TEXT, 'a typed comment is shown as it is');
    assert.equal(it.request.body.baseConfig.campaignDayBudget, 30000);
    assert.ok(it.cannotVerify.some((u) => u.field === 'keywordInfo'));
    assert.deepEqual(out.result.reads, ['common/whitelist/userid', 'user/info (the account gate; isFriendlySeller for --qcpx off)', 'user/apply/status_v2 (the account gate)', 'resource/info (the account gate)',
        'campaign/base/list (name)', 'note/batch_note', 'spu/note_relate_spu', 'note_relate_comment']);
    assert.match(out.result.pauseAfterCreate.note, /ONE pause/);
    assert.deepEqual(out.result.units.wire.includes('30000'), true);
    assert.equal(out.result.notReproduced.length, 4);
    assert.match(out.result.money, /delivers as soon as it exists/);
    assert.equal(out.result.undo, 'xhs campaign-status --campaign-id <the campaignId the create answers with> --action pause --kind standard --execute', 'the way back is on the preview, as a command to fill in');
    assert.equal(out.result.items[0].undo, undefined, 'the row itself has no plan to put back yet');
    assert.match(out.result.note, /Not yet run on a real account/);
    // typed notes give the preview their values
    const typed = await cmd.run({ ...BASE, 'note-type': ['2'], 'note-source-type': ['1', '7'] }, h.ctx);
    const [a, b] = typed.result.items[0].request.body.creativityConfig.creativityList;
    assert.deepEqual([a.noteType, a.noteSourceType, b.noteSourceType], [2, 1, 7]);
});

test('execute: the reads in the page\'s order, ONE create with the page\'s headers and bytes, the detail read back; the best this create can end is ACCEPTED_UNVERIFIED, and it says what it could not verify', async () => {
    const { out, r, it, h, st } = await run({});
    assert.deepEqual(seq(h), [...ACCOUNT_READS, 'POST campaign/base/list', 'POST note/batch_note', 'POST spu/note_relate_spu', 'POST note_relate_comment', 'POST ad/create', 'GET ad/detail']);
    assert.deepEqual(h.seen[0].body, { checkNameList: [...FLAG_NAMES], type: 0 });
    assert.deepEqual([h.seen[2].method, h.seen[2].body, h.seen[3].method, h.seen[3].body], ['POST', null, 'POST', null], 'the page asks the two account states with POST and no body');
    assert.deepEqual(h.seen[4].body, nameListBody(NAME, 1));
    for (const i of [5, 6, 7]) assert.deepEqual(h.seen[i].body, { noteIdList: [NOTE_A, NOTE_B] });
    assert.equal(st.creates.length, 1);
    const create = h.seen[8];
    const sent = Object.fromEntries(Object.entries(create.headers).map(([k, v]) => [k.toLowerCase(), v]));
    assert.deepEqual(Object.fromEntries(STANDARD_CREATE_HEADERS.map(([k]) => [k, sent[k]])), Object.fromEntries(STANDARD_CREATE_HEADERS));
    assert.deepEqual(h.seen[9].query, { campaignId: String(ID) });
    // the body the platform got
    const b = st.creates[0].body;
    assert.deepEqual([b.baseConfig.campaignName, b.baseConfig.constraintValue, b.baseConfig.campaignDayBudget, b.pageEnterTime, b.pageSubmitTime], [NAME, 350, 30000, NOW_MS, NOW_MS]);
    const [a, bb] = b.creativityConfig.creativityList;
    assert.deepEqual([a.comment, a.userDefineComment, bb.comment, bb.userDefineComment], [OWN_TEXT, false, TYPED_TEXT, true], 'a note\'s own text is kept; --comment goes to the note without one');
    assert.deepEqual([a.multiSpuList, a.noteType, a.noteSourceType, a.creativityName], [[{ spuId: SPU, spuType: 1, spuOwnerSellerId: OWNER }], 1, 1, `${NAME}_${STAMP}`]);
    // the outcome
    assert.deepEqual([it.outcome, out.exitCode, it.targetId, r.stopped], ['ACCEPTED_UNVERIFIED', 1, String(ID), null]);
    assert.deepEqual(it.readBack.mismatched, []);
    assert.deepEqual(it.readBack.unverified, []);
    assert.ok(it.readBack.matched.includes('baseConfig.campaignDayBudget') && it.readBack.matched.includes(`creativityConfig.note.${NOTE_A}.comment`));
    assert.ok(it.readBack.cannotVerify.length >= 5);
    assert.match(it.detail, /sent but not verifiable/);
    assert.equal(it.undo, pauseHint(ID));
    assert.match(it.recheck, new RegExp(`xhs campaigns --kind standard --search ${ID} --search-type id`));
    assert.deepEqual(it.state.standardCreate, { campaignId: String(ID), marketingTarget: 3, notes: 2, commentFrom: { note: 1, option: 1 } });
    assert.ok(h.notes.some((n) => /^\[WRITE\] reads first .*STARTS DELIVERING and spends money/.test(n)));
    // no personal or third-party content in the result: a note's title, image, author or a product's name
    for (const secret of ['SECRET-NOTE-TITLE', 'SECRET-IMAGE-URL', 'SECRET-AUTHOR', 'SECRET-SPU-NAME']) assert.equal(JSON.stringify(r).includes(secret), false, secret);
    // every read the command made is a registered read, and the app is the 乘风 one
    for (const s of h.seen) if (s.pathname !== URL_OF.create) assert.equal(isReadRequest(s.method, s.pathname, s.rawBody, s.search), true, `${s.method} ${s.pathname}`);
});

test('execute for 笔记加热 without a 商品组件: no comment read; the bid is 元 × 100; the body has none of the 日常销售 keys', async () => {
    const boost = { 'marketing-target': '4', 'note-id': [NOTE_A], bid: '1.5', roi: undefined, qcpx: undefined, comment: undefined };
    const { it, h, st } = await run(boost, { comments: {} });
    assert.deepEqual(seq(h), [...ACCOUNT_READS, 'POST campaign/base/list', 'POST note/batch_note', 'POST spu/note_relate_spu', 'POST ad/create', 'GET ad/detail']);
    const b = st.creates[0].body;
    assert.deepEqual([b.baseConfig.marketingTarget, b.baseConfig.optimizeTarget, b.baseConfig.constraintType, b.baseConfig.constraintValue, 'windSearchSwitch' in b.baseConfig, 'keywordInfo' in b],
        [4, 1, 1, 150, false, false]);
    assert.equal(b.creativityConfig.creativityList[0].conversionType, 0);
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, []);
});

test('execute with --qcpx off: the page\'s switch is checked first (the flag, then user/info), the body says 待开启 and the read-back compares it; --qcpx on asks neither', async () => {
    const { it, r, h, st } = await run({ qcpx: 'off' }, { flags: { [FLAGS.qcpxSwitch]: true }, friendly: true });
    assert.deepEqual(seq(h).slice(0, 4), ACCOUNT_READS, 'user/info is read once for the switch and the account gate');
    assert.equal(st.creates[0].body.baseConfig.qcpxFlag, 2);
    assert.equal(seq(h).filter((x) => x === 'GET user/info').length, 1);
    assert.ok(it.readBack.matched.includes('baseConfig.qcpxFlag'));
    assert.deepEqual(it.readBack.mismatched, []);
    // on is the page's default: the account gate reads user/info anyway, and the switch is not asked about, whatever the flag and the account say
    const on = await run({ qcpx: 'on' }, { flags: { [FLAGS.qcpxSwitch]: true }, friendly: false });
    assert.equal(on.st.creates[0].body.baseConfig.qcpxFlag, 1);
    assert.equal(on.it.outcome, 'ACCEPTED_UNVERIFIED');
});

/** Run `fn` with the registry's http record of `id` taken away and put back afterwards: the gate tests are about "no record yet" and the real records are a person's edits. */
async function withoutHttpRecord(id, fn) {
    const entry = writeEntry(id);
    const saved = entry.http;
    delete entry.http;
    try { return await fn(); } finally { if (saved) entry.http = saved; }
}

test('direct HTTP is closed for the create while the registry has no http record for it: from the flag, from XHS_TRANSPORT, with an unknown transport, or with the acceptance flag on the page — refused before anything is announced, read or sent', () => withoutHttpRecord('ad.standard.create', async () => {
    for (const [extra, env] of [[{ transport: 'http' }, {}], [{ transport: 'http', 'session-file': '/nonexistent/session.json' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ transport: 'bogus' }, {}], [{ 'http-acceptance': true }, {}], [{ transport: 'page', 'http-acceptance': true }, {}]]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        h.ctx.env = env;
        let made = 0;
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => { made += 1; return make(...a); };
        await assert.rejects(() => cmd.run({ ...BASE, ...extra, execute: true }, h.ctx), usage, JSON.stringify([extra, env]));
        assert.deepEqual([made, h.seen.length, h.notes], [0, 0, []], JSON.stringify([extra, env]));
    }
    // a preview names no transport and sends nothing, whatever it is given
    const h = harness(() => { throw new Error('nothing should be sent'); });
    for (const extra of [{ transport: 'http' }, { transport: 'http', 'http-acceptance': true }, { 'http-acceptance': true }]) {
        const out = await cmd.run({ ...BASE, ...extra }, h.ctx);
        assert.deepEqual([out.result.executed, out.exitCode, h.seen.length], [false, 0, 0], JSON.stringify(extra));
    }
    assert.equal(typeof cmd.options['http-acceptance'], 'object', 'the command takes the acceptance flag');
}));

test('the ACCEPTANCE run of the create (--transport http --http-acceptance): the whole read chain, ONE create with the page\'s headers and bytes, signed here, over HTTP; the result and the note say so', () => withoutHttpRecord('ad.standard.create', async () => {
    const { out, r, it, h, st } = await run({ transport: 'http', 'http-acceptance': true, 'session-file': '/unused' });
    assert.deepEqual([r.transport, r.httpAcceptanceRun, it.outcome, st.creates.length], ['http', true, 'ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(seq(h), [...ACCOUNT_READS, 'POST campaign/base/list', 'POST note/batch_note', 'POST spu/note_relate_spu', 'POST note_relate_comment', 'POST ad/create', 'GET ad/detail']);
    const create = h.seen.find((s) => s.pathname === URL_OF.create);
    const sent = Object.fromEntries(Object.entries(create.headers).map(([k, v]) => [k.toLowerCase(), v]));
    assert.ok(sent['x-s'] && sent['x-t'] && sent['x-s-common'], 'signed as 乘风 here');
    assert.deepEqual(Object.fromEntries(STANDARD_CREATE_HEADERS.map(([k]) => [k, sent[k]])), Object.fromEntries(STANDARD_CREATE_HEADERS), 'the page\'s own headers go too');
    assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] the ACCEPTANCE run of ad\.standard\.create over direct HTTP: one send/.test(n)));
    assert.equal(out.exitCode, 1, 'ACCEPTED_UNVERIFIED is the best this create can end');
}));

test('over HTTP, --pause-after-create sends the pause too — as the registered ad.campaign.status over the same transport, once — and is refused before anything is read when that write is not recorded as accepted over HTTP', async () => {
    assert.ok(writeEntry('ad.campaign.status').http, 'the pause write has been accepted over HTTP (VALIDATION F51)');
    await withoutHttpRecord('ad.standard.create', async () => {
        const { r, it, h, st } = await run({ 'pause-after-create': true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' });
        assert.deepEqual([r.transport, r.httpAcceptanceRun, st.creates.length, st.statuses.length, r.pauseAfterCreate.confirmed, r.pauseAfterCreate.sent], ['http', true, 1, 1, true, true]);
        assert.deepEqual(st.statuses, [{ actionType: 2, campaignIds: [ID] }]);
        assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
        const pause = h.seen.find((s) => s.pathname === URL_OF.status);
        assert.ok(pause.headers['x-s'], 'the pause is signed here too');
    });
    // the pause is not recorded: a run that could not pause is refused before anything is announced, read or sent
    await withoutHttpRecord('ad.campaign.status', () => withoutHttpRecord('ad.standard.create', async () => {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...BASE, 'pause-after-create': true, transport: 'http', 'http-acceptance': true, execute: true }, h.ctx), (e) => usage(e) && /ad\.campaign\.status to be recorded as accepted over HTTP/.test(e.message));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
        // without --pause-after-create the same run goes on (the create alone is the acceptance run)
        const p = platform({});
        const h2 = harness(p.handler);
        const out = await cmd.run({ ...BASE, transport: 'http', 'http-acceptance': true, 'session-file': '/unused', execute: true }, h2.ctx);
        assert.deepEqual([out.result.transport, out.result.items[0].outcome, p.st.creates.length, p.st.statuses.length], ['http', 'ACCEPTED_UNVERIFIED', 1, 0]);
    }));
});

test('the page transport is unchanged: no transport named, no HTTP note, the same reads and one create', async () => {
    const { r, it, h, st } = await run({});
    assert.equal('transport' in r, false);
    assert.deepEqual([it.outcome, st.creates.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.equal(h.notes.some((n) => /HTTP-WRITE/.test(n)), false);
});

test('a rule the page applies fails → STATE_CONFLICT with the reason, and no create is sent: flags, a taken name, a missing note, an unusable note, a note bound to another product, a note without a text', async () => {
    const cases = [
        [{ flags: { [FLAGS.mcnAgent]: true } }, {}, /mcn_agent_white_list_new is on/, ['whitelist']],
        [{ flags: { [FLAGS.saleFsVfBlack]: true } }, {}, /sale_fs_vf_black is on/, ['whitelist']],
        [{ flags: { [FLAGS.workflowOptimization]: true } }, { pacing: 'even' }, /standard_create_workflow_optimization is on/, ['whitelist']],
        [{}, { qcpx: 'off' }, /chengfeng_qcpx is off: the page has no 智能优惠券 switch/, ['whitelist']],
        [{ apply: applyOf({ subjectStatus: 2 }) }, {}, /账号异常，暂不支持发布推广: 广告资质异常/, ['whitelist', 'user', 'apply', 'resource']],
        [{ user: userOf({ userAccountStatus: { ...userOf().userAccountStatus, accountAdFreeze: '{"accountAdStatus":2,"tips":"已冻结"}' } }) }, {}, /审核冻结（已冻结）/, ['whitelist', 'user', 'apply', 'resource']],
        [{ resource: resourceOf({ secondHandLuxuryLimit: true }) }, { 'marketing-target': '4', roi: undefined, qcpx: undefined, bid: '1.5', comment: undefined },
            /当前账号类型\/状态不支持投放笔记加热/, ['whitelist', 'user', 'apply', 'resource']],
        [{ flags: { [FLAGS.qcpxSwitch]: true }, friendly: false }, { qcpx: 'off' }, /user\/info isFriendlySeller is not true/, ['whitelist', 'user']],
        [{ existing: ['another', NAME] }, {}, /already named "xhs-test-标准投".*计划名称已存在/, ['whitelist', 'user', 'apply', 'resource', 'names']],
        [{ notes: [noteRow(NOTE_A)] }, {}, /did not answer note note-test-000002/, ['whitelist', 'user', 'apply', 'resource', 'names', 'notes']],      // no product read for notes that are not there
        [{ notes: [noteRow(NOTE_A, { status: 10 }), noteRow(NOTE_B)] }, {}, /note note-test-000001 is one the page drops from a selection: status 10 \(仅自己可见\)/, ['whitelist', 'user', 'apply', 'resource', 'names', 'notes', 'relate', 'comment']],
        [{ relate: [relateRow(NOTE_A, OTHER_SPU), relateRow(NOTE_B)] }, {}, /note note-test-000001 is not bound to product spu-test-0001/, ['whitelist', 'user', 'apply', 'resource', 'names', 'notes', 'relate', 'comment']],
        [{ comments: {} }, { comment: undefined }, /note note-test-000001 has no 置顶评论区 text on its product: give --comment/, ['whitelist', 'user', 'apply', 'resource', 'names', 'notes', 'relate', 'comment']],
        [{ flags: { [FLAGS.noteDisable]: true }, notes: [noteRow(NOTE_A, { disable: 1 }), noteRow(NOTE_B)] }, {}, /disable 1/, ['whitelist', 'user', 'apply', 'resource', 'names', 'notes', 'relate', 'comment']],
    ];
    for (const [cfg, opts, re, reads] of cases) {
        const { out, it, h, st } = await run(opts, cfg);
        assert.deepEqual([it.outcome, out.exitCode, st.creates.length], ['STATE_CONFLICT', 1, 0], JSON.stringify(cfg));
        assert.match(it.detail, re);
        assert.equal(seq(h).length, reads.length, `${JSON.stringify(cfg)}: ${seq(h).join(', ')}`);
        assert.equal(it.request.method, 'POST', 'the row still shows what would have gone');
    }
});

test('a shape nobody has seen is SCHEMA_MISMATCH and nothing is sent: every read, strictly', async () => {
    const cases = [
        [{ names: () => ok({}) }, /campaign\/base\/list answered without a dataList/],
        [{ names: () => ok({ dataList: [], totalPage: 'x' }) }, /totalPage/],
        [{ notes: undefined, override: { [URL_OF.notes]: () => ok({}) } }, /note\/batch_note answered without a notes list/],
        [{ override: { [URL_OF.relate]: () => ok({ relateSpuInfos: [{ noteId: NOTE_A, spuId: SPU }] }) } }, /hasValidSku/],
        [{ override: { [URL_OF.comment]: () => ok({}) } }, /relateCommentMap/],
        [{ override: { [URL_OF.whitelist]: () => ok({ [FLAGS.mcnAgent]: false }) } }, /did not answer/],
        [{ override: { [URL_OF.notes]: () => ok({ notes: [{ noteId: NOTE_A }, { noteId: NOTE_B }] }) } }, /noteType is not in the answer/],
        [{ opts: { qcpx: 'off' }, flags: { [FLAGS.qcpxSwitch]: true }, override: { [URL_OF.user]: () => ok({ roleType: 6 }) } }, /user\/info did not answer isFriendlySeller/],
        [{ override: { [URL_OF.user]: () => ok({}) } }, /user\/info answered without a user object/],
        [{ override: { [URL_OF.user]: () => ok(userOf({ userAccountStatus: { level0: 'not json' } })) } }, /userAccountStatus\.level0 is not JSON/],
        [{ override: { [URL_OF.apply]: () => ok(null) } }, /user\/apply\/status_v2 answered without an object/],
        [{ override: { [URL_OF.resource]: () => ok({}) } }, /resource\/info did not answer secondHandLuxuryLimit with true or false/],
    ];
    for (const [cfg, re] of cases) {
        const p = platform(cfg);
        const h = harness((r) => (cfg.override?.[r.pathname] ? cfg.override[r.pathname](r) : p.handler(r)));
        const out = await cmd.run({ ...BASE, execute: true, ...(cfg.opts ?? {}) }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, out.exitCode, p.st.creates.length], ['FAILED', true, 1, 0], String(re));
        assert.match(it.detail, /not sent: the current state could not be read/);
        assert.match(it.detail, re);
    }
});

test('the platform says no: FAILED with its words, nothing read back, no second send, the prohibited notes shown; a platform that asks to continue (402 / 403 / -22) is the same', async () => {
    const no = await run({}, { createAnswer: { code: 1300003, success: false, msg: '计划名称重复', data: null } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.st.creates.length, no.st.detailReads], ['FAILED', 1, 1, 0]);
    assert.match(no.it.detail, /the platform said no: 计划名称重复/);
    assert.equal(seq(no.h).filter((s) => /GET ad\/detail/.test(s)).length, 0);
    const banned = await run({}, { createAnswer: { code: 500, success: false, msg: '存在禁投笔记', data: { notesProhibited: [{ noteId: NOTE_A, spuIds: [SPU] }] } } });
    assert.deepEqual(banned.it.notesProhibited, [{ noteId: NOTE_A, spuIds: [SPU] }]);
    assert.match(banned.it.detail, /refuses 1 note.*this tool does not/);
    assert.equal(banned.st.creates.length, 1, 'the notes are not dropped and sent again');
    for (const code of [402, 403, -22]) {
        const asks = await run({}, { createAnswer: { code, success: false, msg: '请确认后继续', data: { reject_dialog: { title: '继续?' } } } });
        assert.deepEqual([asks.it.outcome, asks.st.creates.length], ['FAILED', 1], String(code));
        for (const [k] of Object.entries(asks.st.created.baseConfig)) assert.equal(/^(confirm|ignore|bypass|force|skip)/i.test(k), false, k);
    }
});

test('an answer without a campaign id: ACCEPTED_UNVERIFIED, nothing to read back, the plan is found by its name; a lost answer is INDETERMINATE and never re-sent', async () => {
    const noId = await run({}, { createAnswer: ok({}) });
    assert.deepEqual([noId.it.outcome, noId.st.creates.length, noId.st.detailReads], ['ACCEPTED_UNVERIFIED', 1, 0]);
    assert.match(noId.it.detail, /no data\.campaignId/);
    assert.match(noId.it.recheck, /campaigns --kind standard --search <the name you gave> --search-type name/);

    const p = platform({});
    const h = harness(p.handler);
    const make = h.ctx.transportFactory;
    let creates = 0;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = async (r, o) => {
            if (new URL(r.url).pathname === URL_OF.create) { creates += 1; return { sent: true, status: 0, networkError: true, text: '', responseURL: r.url }; }
            return request(r, o);
        };
        return t;
    };
    const out = await cmd.run({ ...BASE, execute: true, 'pause-after-create': true }, h.ctx);
    const it = out.result.items[0];
    assert.deepEqual([it.outcome, out.exitCode, creates, out.result.stopped.code], ['INDETERMINATE', 1, 1, 'OUTCOME_UNKNOWN']);
    assert.match(it.detail, /do not re-send on this answer/);
    assert.match(it.recheck, /find the plan by its name/);
    assert.equal(h.seen.filter((s) => s.pathname === URL_OF.detail).length, 0, 'no read-back of an answer that never came');
    assert.equal(h.seen.filter((s) => s.pathname === URL_OF.status).length, 0, 'no pause without a campaign id');
    assert.match(out.result.pauseAfterCreate.message, /no answer, so there is no campaign id to pause/);
    assert.deepEqual([out.result.pauseAfterCreate.requested, out.result.pauseAfterCreate.sent, out.result.pauseAfterCreate.confirmed], [true, false, false]);
    assert.ok(h.notes.some((n) => /PLAN_MAY_BE_ON.*find the plan by its name/.test(n)));
});

test('a login answer on the create stops the run (exit 77) and nothing else is sent', async () => {
    const { out, st, h } = await run({}, { createAnswer: { code: -101, success: false, msg: '店铺登录状态已过期', data: null } });
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.deepEqual([st.creates.length, st.detailReads], [1, 0]);
    assert.equal(seq(h).at(-1), 'POST ad/create');
});

test('the detail may not be readable at once: a platform error is read again (reads only), a login or risk stop is not; the create is never repeated', async () => {
    const lag = await run({}, { lagReads: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.creates.length, lag.st.detailReads], ['ACCEPTED_UNVERIFIED', 1, 3]);
    assert.equal(lag.h.sleeps.filter((ms) => ms === 2000).length, 2);
    const never = await run({}, { lagReads: 99 });
    assert.deepEqual([never.it.outcome, never.st.creates.length, never.st.detailReads], ['ACCEPTED_UNVERIFIED', 1, 3]);
    assert.match(never.it.detail, /the read-back failed.*100163/);
    assert.match(never.it.recheck, /xhs campaigns --kind standard/);
});

test('a detail that differs is reported field by field and the row is not clean: the platform ignored a future start, or stored another budget', async () => {
    const { it, out } = await run({ start: '2026-10-09', end: '2026-10-20' }, { detail: (d) => ({ ...d, baseConfig: { ...d.baseConfig, startTime: '2026-10-08', campaignDayBudget: 50000 } }) });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['baseConfig.campaignDayBudget', 30000, 50000], ['baseConfig.startTime', '2026-10-09', '2026-10-08']]);
    assert.match(it.detail, /read back differently: baseConfig\.campaignDayBudget, baseConfig\.startTime/);
    assert.equal(out.exitCode, 1);
    // the platform stored a name it changed: only a digest is shown
    const renamed = await run({}, { detail: (d) => ({ ...d, baseConfig: { ...d.baseConfig, campaignName: 'SECRET-RENAMED-PLAN' } }) });
    assert.deepEqual(renamed.it.readBack.mismatched.map((m) => m.field), ['baseConfig.campaignName']);
    assert.equal(JSON.stringify(renamed.r).includes('SECRET-RENAMED-PLAN'), false);
    assert.equal(JSON.stringify(renamed.it.readBack).includes(NAME), false);
});

test('--pause-after-create: ONE pause between the create answer and the read-back, then the 标准投 list says the switch; confirmed only when it reads 0', async () => {
    const { r, it, h, st, out } = await run({ 'pause-after-create': true });
    assert.deepEqual(seq(h).slice(8), ['POST ad/create', 'POST campaign/update/status', 'POST campaign/list', 'GET ad/detail']);
    assert.deepEqual(st.statuses, [{ actionType: 2, campaignIds: [ID] }]);
    assert.equal(st.creates.length, 1);
    assert.deepEqual([r.pauseAfterCreate.confirmed, r.pauseAfterCreate.campaignEnable, r.pauseAfterCreate.answeredOk, r.pauseAfterCreate.readError], [true, 0, true, undefined]);
    // the one list read is the 标准投 list (no creationType): pauseCreated is asked for kind 'standard'
    assert.equal(st.listBodies.length, 1);
    assert.deepEqual([st.listBodies[0].creationType, st.listBodies[0].id, st.listBodies[0].marketingTargetList], [undefined, ID, [3, 4, 15, 8, 22, 14]]);
    assert.ok(it.readBack.notes.some((n) => /paused right after the create: confirmed \(campaignEnable 0\)/.test(n)));
    assert.equal(out.exitCode, 1, 'ACCEPTED_UNVERIFIED is not clean either way');
    assert.equal(h.notes.some((n) => /PLAN_MAY_BE_ON/.test(n)), false);
    // a settle read-back never pauses twice
    const lag = await run({ 'pause-after-create': true }, { lagReads: 1 });
    assert.equal(lag.st.statuses.length, 1);

    const refused = await run({ 'pause-after-create': true }, { pause: 'refuse' });
    assert.deepEqual([refused.r.pauseAfterCreate.confirmed, refused.r.pauseAfterCreate.answeredOk, refused.r.pauseAfterCreate.campaignEnable, refused.out.exitCode], [false, false, 1, 1]);
    assert.match(refused.r.pauseAfterCreate.message, /计划状态不允许操作/);
    assert.ok(refused.h.notes.some((n) => new RegExp(`PLAN_MAY_BE_ON.*xhs campaigns --kind standard --search ${ID}.*campaign-status --campaign-id ${ID} --action pause --kind standard`).test(n)));
    const ignored = await run({ 'pause-after-create': true }, { pause: 'ignore' });
    assert.deepEqual([ignored.r.pauseAfterCreate.answeredOk, ignored.r.pauseAfterCreate.confirmed, ignored.r.pauseAfterCreate.campaignEnable], [true, false, 1], 'an ok answer that changed nothing is not "paused"');
});

test('--pause-after-create when nothing was created: it says so, sends no pause, and does not claim a plan may be on', async () => {
    const conflict = await run({ 'pause-after-create': true }, { existing: [NAME] });
    assert.equal(conflict.st.statuses.length, 0);
    assert.deepEqual([conflict.r.pauseAfterCreate.sent, conflict.r.pauseAfterCreate.confirmed, conflict.r.pauseAfterCreate.message], [false, false, 'no campaign was created, so there was nothing to pause']);
    assert.equal(conflict.h.notes.some((n) => /PLAN_MAY_BE_ON/.test(n)), false);
    const no = await run({ 'pause-after-create': true }, { createAnswer: { code: 1, success: false, msg: 'no', data: null } });
    assert.equal(no.st.statuses.length, 0);
    assert.equal(no.h.notes.some((n) => /PLAN_MAY_BE_ON/.test(n)), false);
    const noId = await run({ 'pause-after-create': true }, { createAnswer: ok({}) });
    assert.match(noId.r.pauseAfterCreate.message, /named no campaign/);
    assert.ok(noId.h.notes.some((n) => /PLAN_MAY_BE_ON/.test(n)));
});


// ════════ the command's own edges (found by mutation) ════════

test('the preview says what each choice leaves to the reads, for each component; the delivery line follows the dates; the pause is described as requested, not sent', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    const noText = await cmd.run({ ...BASE, comment: undefined, 'pause-after-create': true }, h.ctx);
    const e = noText.result.items[0].request.body.creativityConfig.creativityList[0];
    assert.match(e.comment, /read at --execute: note_relate_comment, or --comment/);
    assert.match(e.userDefineComment, /read at --execute: false when the note has its own text/);
    assert.deepEqual([noText.result.pauseAfterCreate.requested, noText.result.pauseAfterCreate.sent], [true, false]);
    assert.equal(noText.result.delivery, `from ${TODAY}, 长期投放`);
    const dated = await cmd.run({ ...BASE, start: '2026-10-09', end: '2026-12-31' }, h.ctx);
    assert.equal(dated.result.delivery, '2026-10-09 to 2026-12-31');
    assert.equal('pauseAfterCreate' in dated.result, false, 'only asked for');
    // 笔记加热 with the other components: no 商品组件 reads, no userDefineComment placeholder
    const boost = { 'marketing-target': '4', 'spu-id': [SPU], 'note-id': [NOTE_A], name: NAME, budget: '300', bid: '1.5' };
    const none = (await cmd.run(boost, h.ctx)).result;
    assert.equal('userDefineComment' in none.items[0].request.body.creativityConfig.creativityList[0], false);
    assert.equal(none.reads.includes('note_relate_comment'), false);
    const search = (await cmd.run({ ...boost, component: 'search', 'search-word': '同款' }, h.ctx)).result;
    const se = search.items[0].request.body.creativityConfig.creativityList[0];
    assert.deepEqual([se.conversionType, se.conversionComponentTypes, 'comment' in se, 'userDefineComment' in se], [8, [0], false, false]);
    const product = (await cmd.run({ ...boost, component: 'product', comment: TYPED_TEXT }, h.ctx)).result.items[0].request.body.creativityConfig.creativityList[0];
    assert.deepEqual([product.conversionType, product.comment, product.barContent], [1, TYPED_TEXT, PRODUCT_BAR_CONTENT]);
    // the acceptance flag asks for HTTP: without --transport http an execute is a mistake, not a no-op
    await assert.rejects(() => cmd.run({ ...BASE, 'http-acceptance': true, execute: true }, h.ctx), (e2) => usage(e2) && /needs --transport http/.test(e2.message));
    await assert.rejects(() => cmd.run({ ...BASE, site: '' }, h.ctx), usage);
});

test('the name search reads page after page up to the platform\'s totalPage, stops at the first hit, and a listing of more than 30 pages is not a complete check', async () => {
    const pagesOf = (found, totalPage) => {
        const pages = [];
        const names = (r) => {
            pages.push(r.body.page.pageIndex);
            const i = r.body.page.pageIndex;
            return ok({ dataList: [{ campaignName: i === found ? NAME : `other-${i}`, campaignId: i }], totalPage, totalCount: totalPage, pageNum: i, pageSize: 100 });
        };
        return { pages, names };
    };
    const hit = pagesOf(3, 5);
    const a = await run({}, { names: hit.names });
    assert.deepEqual([hit.pages, a.it.outcome], [[1, 2, 3], 'STATE_CONFLICT']);
    const last = pagesOf(99, 2);
    const b = await run({}, { names: last.names });
    assert.deepEqual([last.pages, b.it.outcome, b.st.creates.length], [[1, 2], 'ACCEPTED_UNVERIFIED', 1], 'the last page is read; nothing past it');
    const one = pagesOf(99, 1);
    await run({}, { names: one.names });
    assert.deepEqual(one.pages, [1]);
    const endless = pagesOf(999, 99);
    const c = await run({}, { names: endless.names });
    assert.equal(endless.pages.length, 30);
    assert.deepEqual([c.it.outcome, c.it.notSent, c.st.creates.length], ['FAILED', true, 0]);
    assert.match(c.it.detail, /more than 30 pages for one name/);
});

test('the read-back of a plan that differs is read again three more times, with the page\'s 2 s wait, and only reads: the create is sent once; a login stop on the detail is not read again', async () => {
    const stubborn = await run({}, { detail: (d) => ({ ...d, baseConfig: { ...d.baseConfig, campaignDayBudget: 50000 } }) });
    assert.deepEqual([stubborn.it.outcome, stubborn.st.creates.length, stubborn.st.detailReads, stubborn.it.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 4, 4]);
    assert.deepEqual(stubborn.h.sleeps, [2000, 2000, 2000]);
    const never = await run({}, { lagReads: 99 });
    assert.deepEqual(never.h.sleeps, [2000, 2000], 'three reads, two waits between them');
    const login = await run({}, { detailAnswer: { code: -101, success: false, msg: '店铺登录状态已过期', data: null } });
    assert.deepEqual([login.out.exitCode, login.out.result.stopped.code, login.st.detailReads, login.st.creates.length], [77, 'SESSION_EXPIRED', 1, 1]);
});

test('the pieces of the result that depend on what was read: the page\'s pre-audit flag is said, the own-text counts are per note, an answer with an empty or null campaign id has nothing to read', async () => {
    const pre = await run({}, { flags: { [FLAGS.approvalPre]: true } });
    assert.ok(pre.it.readBack.notes.some((n) => /arkad_note_approval_pre/.test(n)));
    const plain = await run({});
    assert.equal((plain.it.readBack.notes ?? []).some((n) => /arkad_note_approval_pre/.test(n)), false);
    assert.equal((plain.it.readBack.notes ?? []).some((n) => /video note/.test(n)), false);
    // a video note is said before the send and in the result: the page makes its cover frames first, this tool sends none
    const video = await run({}, { notes: [noteRow(NOTE_A, { noteType: 2 }), noteRow(NOTE_B)] });
    assert.ok(video.h.notes.some((n) => /^\[NOTE\] note note-test-000001 is a video note.*photoFillInfo \[\]/.test(n)));
    assert.ok(video.it.readBack.notes.some((n) => /video note note-test-000001 sent with no cover frames/.test(n)));
    assert.equal(video.st.creates[0].body.creativityConfig.creativityList[0].noteType, 2);
    // three notes: A has its own text, B and C are typed
    const three = await run({ 'note-id': [NOTE_A, NOTE_B, 'note-test-000003'] }, { notes: [noteRow(NOTE_A), noteRow(NOTE_B), noteRow('note-test-000003')], relate: [relateRow(NOTE_A), relateRow(NOTE_B), relateRow('note-test-000003')] });
    assert.deepEqual(three.it.state.standardCreate.commentFrom, { note: 1, option: 2 });
    assert.equal(three.it.state.standardCreate.notes, 3);
    // 笔记加热 without a 商品组件 has no comment counts
    const boost = await run({ 'marketing-target': '4', 'note-id': [NOTE_A], bid: '1.5', roi: undefined, qcpx: undefined, comment: undefined });
    assert.equal('commentFrom' in boost.it.state.standardCreate, false);
    for (const id of ['', null]) {
        const r = await run({}, { createAnswer: ok({ campaignId: id }) });
        assert.deepEqual([r.it.outcome, r.st.detailReads], ['ACCEPTED_UNVERIFIED', 0], String(id));
        assert.match(r.it.detail, /no data\.campaignId/);
    }
    // a refused-note list may carry rubbish entries: only objects are shown
    const odd = await run({}, { createAnswer: { code: 500, success: false, msg: 'refused', data: { notesProhibited: [null, 7, { noteId: NOTE_A }] } } });
    assert.deepEqual(odd.it.notesProhibited, [{ noteId: NOTE_A, spuIds: [] }]);
    // a body the registry would refuse is never sent: an own comment longer than the page's sanity bound
    const long = await run({}, { comments: { [NOTE_A]: 'x'.repeat(101) } });
    assert.deepEqual([long.it.outcome, long.it.notSent, long.st.creates.length], ['FAILED', true, 0]);
    assert.match(long.it.detail, /the body this command built is not the page's/);
});

test('--pause-after-create: a standard list that has no dataList is said, not read as "no campaign"; the not-created and lost-answer branches say what they are', async () => {
    const broken = await run({ 'pause-after-create': true }, { listAnswer: ok({ totalCount: 0 }) });
    assert.deepEqual([broken.r.pauseAfterCreate.confirmed, broken.r.pauseAfterCreate.campaignEnable], [false, null]);
    assert.match(broken.r.pauseAfterCreate.readError, /campaign list|dataList/);
    assert.equal(broken.st.statuses.length, 1, 'the pause itself was sent once');
    assert.equal(broken.out.exitCode, 1);
    const conflict = await run({ 'pause-after-create': true }, { existing: [NAME] });
    assert.deepEqual([conflict.r.pauseAfterCreate.requested, conflict.r.pauseAfterCreate.sent, conflict.r.pauseAfterCreate.confirmed], [true, false, false]);
    const noId = await run({ 'pause-after-create': true }, { createAnswer: ok({}) });
    assert.deepEqual([noId.r.pauseAfterCreate.requested, noId.r.pauseAfterCreate.sent, noId.r.pauseAfterCreate.confirmed], [true, false, false]);
    assert.equal(noId.out.exitCode, 1);
});

test('usage is checked before anything is read or sent', async () => {
    for (const o of [{ name: '' }, { budget: '299' }, { roi: '0' }, { 'note-id': [] }, { qcpx: undefined }, { start: '2026-10-07' }, { component: 'search' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        const opts = Object.fromEntries(Object.entries({ ...BASE, ...o, execute: true }).filter(([, v]) => v !== undefined));
        await assert.rejects(() => cmd.run(opts, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...BASE, site: 'nowhere' }, h.ctx), usage);
});

test('through the CLI: bad options exit 2 without touching the browser; a preview needs no browser; a transport that is not page or http, and the acceptance flag without HTTP, are refused before the browser; the command and its units are listed', async () => {
    const chrome = await fakeChrome();
    try {
        const env = { XHS_CDP_ENDPOINT: chrome.endpoint };
        const base = ['standard-create', '--spu-id', SPU, '--note-id', NOTE_A, '--name', NAME, '--budget', '300', '--roi', '3.5', '--qcpx', 'on', '--comment', TYPED_TEXT];
        for (const argv of [['standard-create'], [...base, '--budget', '299'], [...base, '--nope'], [...base, '--marketing-target', '9'], [...base, '--execute', '--http-acceptance']]) {
            assert.equal((await cli(argv, env)).code, 2, argv.join(' '));
        }
        const pre = await cli(base, env);
        assert.equal(pre.code, 0);
        const shown = JSON.parse(pre.stdout);
        assert.equal(shown.items[0].request.body.baseConfig.constraintValue, 350);
        assert.equal(shown.write.id, 'ad.standard.create');
        // the create is recorded as accepted over HTTP (VALIDATION F52), so --transport http is not refused at the gate any more: what the CLI refuses before the browser is a transport that
        // is neither, and the acceptance flag without HTTP (a mistake, not a no-op)
        const bogus = await cli([...base, '--execute', '--transport', 'bogus'], env);
        assert.equal(bogus.code, 2);
        assert.match(bogus.stderr, /--transport must be page or http/);
        const flag = await cli([...base, '--execute', '--http-acceptance'], env);
        assert.equal(flag.code, 2);
        assert.match(flag.stderr, /needs --transport http/);
        assert.equal(chrome.count(), 0, 'no browser connection for any of these');
        assert.match((await cli(['--help'], {})).stdout, /\n  standard-create /);
        const help = (await cli(['standard-create', '--help'], {})).stdout;
        assert.match(help, /THIS SPENDS MONEY/);
        assert.match(help, /--budget <元\|unlimited>/);
        assert.match(help, /30000/);
        assert.match(help, /Not reproduced|Not reproduced \(the result lists them\)/);
    } finally { await chrome.close(); }
});

test('static: the command is a write command that the dry-execute tool can run end to end, takes its transport from the context, declares the one write, and the pure module never sends', () => {
    assert.equal(transportProblem('standard-create'), null);
    assert.equal(cmd.WRITE_ID, 'ad.standard.create');
    assert.equal(cmd.PAUSE_WRITE_ID, 'ad.campaign.status');
    const src = fs.readFileSync(new URL('../src/commands/standard-create.mjs', import.meta.url), 'utf8');
    assert.equal(/\bcallPlatform\(|\bwritePlatform\(|new\s+(PageTransport|HttpTransport)\s*\(/.test(src), false);
    const pure = fs.readFileSync(new URL('../src/ad/standard-create.mjs', import.meta.url), 'utf8');
    assert.equal(/\bwritePlatform\(|\bcallPlatform\(|\.request\(|\bprobeRead\(/.test(pure), false);
    assert.equal(targetSpec(3).bid, 'roi');
    assert.equal(targetSpec(4).bid, 'cost');
    assert.equal(STANDARD_PATHS.create, 'ad:/ad/create');
    assert.deepEqual(TIME_PERIOD_PLACEHOLDER.mon, Z24);
});

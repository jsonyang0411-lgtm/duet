// 店铺 (`shop-health`): 店铺体检, 举报用户 and 发货负反馈, the three pages of the frontend `themisark`, against a simulated platform that answers in the shapes the real one did (checked
// 2026-10-13, the values here are invented). What is asserted: what the command sends (method, path, query, the page's own body text and key order, signing), what it refuses before
// sending, what it holds the answers to, and what it never shows by default (the violated object, its ids and texts; the rows of the lists no row of which was ever seen).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { SIGN_PROFILES, decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as S from '../src/ark/shop-health.mjs';
import * as shopHealth from '../src/commands/shop-health.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

const ok = (data, code = 200) => ({ code, success: true, msg: 'ok', data });
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const NOW = new Date('2026-10-13T10:00:00+08:00');      // a Tuesday: the last natural week is 2026-10-05 .. 2026-10-11

// ── fixtures: the shapes seen on the account, the values invented ──

const MARK = {
    objectName: 'OBJECT-NAME-ZZZ', shopId: 'SHOP-ID-ZZZ', accountId: 'ACCOUNT-ID-ZZZ', desc: 'DESC-TEXT-ZZZ', advice: 'ADVICE-TEXT-ZZZ', link: 'https://example.invalid/ZZZ', rich: 'RICH-ID-ZZZ',
    itemId: 'ITEM-ID-001',
};
const ACTION = (code, name) => ({ actionCode: code, displayName: name, mainActionCode: '' });
function violation(over = {}) {
    return {
        violationId: '9000000000000000001', violationTime: Date.parse('2026-08-15T10:20:30+08:00'), violationLevel: { name: '一般违规', violationLevel: 1 },
        violationStatusInfo: { displayName: '已取消', violationStatus: -1 }, canAppeal: false, canPunished: false, richProcessId: MARK.rich, correctableFlag: false,
        appealStatusInfo: { appealStatus: 100, displayName: '不可申诉' }, violationEntityId: MARK.accountId,
        displayEntity: { displayName: MARK.objectName, icon: 'https://example.invalid/icon', ext: { 店铺ID: MARK.shopId, 账号ID: MARK.accountId } },
        tenant: 'SNS', isTrade: false, modifyAdviceLink: MARK.link, severePunishmentFlag: false, warnFlag: 0, tagId: '70000001',
        violationEntityType: { type: 2, displayName: '账号' }, modifyAdvice: MARK.advice, readMark: 0, violationReason: '示例违规原因',
        violationActions: [{ entityType: { type: 2, displayName: '账号' }, actions: [ACTION('FREEZE_ACCOUNT', '账号被冻结'), ACTION('BAN_CREATE_LIVE_ROOM', '禁止开启直播')] }],
        violationDesc: MARK.desc, examStatus: 'EXAM_DISABLED', ...over,
    };
}
const ENTITIES = [{ type: 999, displayName: '全部' }, { displayName: '店铺', type: 0 }, { type: 1, displayName: '商品' }, { displayName: '账号', type: 2 }, { type: 3, displayName: '笔记' }, { displayName: '直播间', type: 4 }];
const STATUSES = [{ violationStatus: 0, displayName: '待处罚' }, { violationStatus: 2, displayName: '处罚中' }, { displayName: '已处罚', violationStatus: 1 }, { violationStatus: -1, displayName: '已取消' }];
const TAGS = [{ tagIds: ['70000001'], tagName: '示例违规原因' }, { tagIds: ['100', '101'], tagName: '商品违规' }];
const HEALTH_OK = { healthStatus: 0, highRiskViolationCnt: 0, hasHighRiskViolation: false, highRiskWarningCnt: 0, hasHighRiskWarning: false };
const SCENES = [
    { complaintTag: ['reason-a', 'reason-b'], scene: '异常下单', isLimit: false },
    { scene: '异常售后', isLimit: true, complaintTag: ['reason-c'] },
    { complaintTag: ['reason-d'], scene: '异常会话', isLimit: false },
];
const overall = (start, end, over = {}) => ({
    result: { success: true, code: 200 },
    overallData: {
        shipRateIndustryAverage: 0.0042, shipRateIndustryAverageMultiple: 0, payPackageCount: 23, shipPackageCount: 0, periodStartDate: start, periodEndDate: end, shipRate: 0, shipRatePercentageChange: 0, ...over,
    },
});
const IMPROVE = {
    payPkgGoodsCnt: 0, improvedItemCnt: 7, timeWindowCode: 0, improveType: 0, suggestItemCnt: 0, shipNegativePkgGoodsCnt: 0, shipNegativeFeedbackRate: 0, forecastServiceNegativeFeedbackRate: 0,
    forecastShipNegativeFeedbackRate: 0, minSuggestItemCnt: 0, suggestImprovedItemCnt: 0, mustImprovedItemCnt: 0, mustItemCount: 0, improvedPercentage: 0, dtm: 0,
};
const WEEKS = { 1: ['2026-10-05', '2026-10-11'], 2: ['2026-09-28', '2026-10-04'] };

/** cfg: the platform's state. Filters are applied the way the real platform was seen to apply them unless cfg.ignoreFilters. */
function platform(cfg = {}) {
    const rows = cfg.violations ?? [];
    let listCalls = 0;
    return (r) => {
        const key = `${r.method} ${r.path}`;
        const b = r.rawBody ? JSON.parse(r.rawBody) : {};
        const q = Object.fromEntries(new URLSearchParams(r.search));
        switch (key) {
            case 'POST ark/violation/check_grey_status': return ok({ result: { success: true, code: 200 }, greyStatus: { showRiskviolation: cfg.risk ?? true } });
            case 'POST governance/memt/health/check_detail': return ok({ result: { success: true, code: 200 }, healthDetail: cfg.health ?? HEALTH_OK });
            case 'GET violation/entity_enum': return ok({ violationEntity: cfg.entities ?? ENTITIES });
            case 'GET violation/status_enum': return ok({ violationStatus: cfg.statuses ?? STATUSES });
            case 'POST ark/violation/user_tag': return ok({ tags: cfg.tags ?? TAGS });
            case 'POST ark/violation/list': {
                let list = rows;
                if (!cfg.ignoreFilters) {
                    if (b.readMark === 0) list = list.filter((x) => x.readMark === 0);
                    if (b.filterStatus === 'COMPOSITE') list = list.filter((x) => x.violationStatusInfo.violationStatus === 0);
                    if (b.violationStatus) list = list.filter((x) => b.violationStatus.includes(x.violationStatusInfo.violationStatus));
                    if (b.violationEntityTypes) list = list.filter((x) => b.violationEntityTypes.includes(x.violationEntityType.type));
                    if (b.severePunishmentFlag) list = list.filter((x) => x.severePunishmentFlag === true);
                    if (b.correctableFlag) list = list.filter((x) => x.correctableFlag === true);
                    if (b.violationStartTime !== undefined) list = list.filter((x) => x.violationTime >= b.violationStartTime);
                    if (b.violationEndTime !== undefined) list = list.filter((x) => x.violationTime <= b.violationEndTime);
                }
                const data = { counts: cfg.listCountSeq?.[listCalls] ?? list.length, dtos: list.slice((b.pageNo - 1) * b.pageSize, b.pageNo * b.pageSize) };
                listCalls += 1;
                if (cfg.noDtos) delete data.dtos;
                if (cfg.noCounts) delete data.counts;
                return ok(data);
            }
            case 'POST ark/violation/risk/list': return { code: 0, success: true, msg: '成功', data: { counts: (cfg.risk_rows ?? []).length, dtos: cfg.risk_rows ?? [] } };
            case 'POST shop/score/item/quality/negative/badcase/list': return ok({ result: { success: true, code: 200 }, count: cfg.badcaseCount ?? (cfg.itemBadcases?.[b.controlFlowSearch] ?? []).length, badCaseList: cfg.itemBadcases?.[b.controlFlowSearch] ?? [] });
            case 'POST shop/score/logistics/negative/badcase/list': return ok({ result: { success: true, code: 200 }, count: (cfg.logisticsBadcases?.[b.controlFlowSearch] ?? []).length, badCaseList: cfg.logisticsBadcases?.[b.controlFlowSearch] ?? [] });
            case 'POST product/query_seller_high_price_info': return ok({ sellerHighPriceInfo: { tagDesc: 'exposure-normal', highPriceItemNum: cfg.highPrice ?? 0, yesHighPriceItemNum: 0, highPriceItemDiffNum: 0, highPriceEffectRate: 0, tag: 1 } });
            case 'POST violation/risk/advice': return { code: 0, success: true, msg: '成功', data: { result: { success: true, code: 200 }, stats: cfg.advice ?? [] } };
            case 'POST gov/complaint/scene': return { code: 0, success: true, msg: '成功', data: { scenes: cfg.scenes ?? SCENES } };
            case 'POST gov/complaint/query_list': {
                const list = cfg.reports ?? [];
                const data = { total: list.length, dtos: list.slice((b.pageNo - 1) * b.pageSize, b.pageNo * b.pageSize) };
                if (cfg.noReportList) delete data.dtos;
                return { code: 0, success: true, msg: '成功', data };
            }
            case 'GET solution/block_user/query_list': {
                const list = cfg.blocked ?? [];
                return ok({ total: list.length, blacklistedUsers: list.slice((Number(q.pageNo) - 1) * Number(q.pageSize), Number(q.pageNo) * Number(q.pageSize)) });
            }
            case 'POST get/shop/score/version': return { code: 0, success: true, msg: '成功', data: { result: { success: true, code: 200 }, sellerVersion: cfg.sellerVersion ?? 3 } };
            case 'POST governance/memt/ship_overall_data': {
                const [s, e] = cfg.weeks?.[b.timeWindowCode] ?? WEEKS[b.timeWindowCode];
                return { code: 0, success: true, msg: '成功', data: overall(s, e, cfg.overall?.[b.timeWindowCode]) };
            }
            case 'POST governance/memt/ship_improve_overall': return { code: 0, success: true, msg: '成功', data: { result: { success: true, code: 200 }, overallData: { ...IMPROVE, ...(cfg.improve?.[b.timeWindowCode] ?? {}) } } };
            case 'POST governance/memt/ship_item_list': {
                const list = cfg.shipItems?.[`${b.timeWindowCode}|${b.suggestType}`] ?? [];
                const data = { result: { success: true, code: 200 }, total: list.length, itemList: list.slice((b.pageNo - 1) * b.pageSize, b.pageNo * b.pageSize) };
                if (cfg.noItemList) delete data.itemList;
                return { code: 0, success: true, msg: '成功', data };
            }
            case 'POST fulfilllment/encourage/listitem': {
                const list = cfg.reward ?? [];
                return { code: 0, success: true, msg: '成功', data: { item_infos: list.slice(b.page_index * b.page_size, (b.page_index + 1) * b.page_size), all_item_total: 500, total: list.length } };
            }
            default: throw new Error(`unexpected request ${key}`);
        }
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {}, now: () => NOW, note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, rawBody: r.body ?? null, headers: r.headers, pathname: u.pathname };
                seen.push(entry);
                return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = async (opts, cfg) => { const h = harness(platform(cfg)); return { out: await shopHealth.run(opts, h.ctx), h }; };
const failsWith = async (opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => shopHealth.run(opts, h.ctx), check); return h; };
const wire = (h) => h.seen.map((r) => `${r.method} ${r.path}${r.search}${r.rawBody ? ` ${r.rawBody}` : ''}`);
const paths = (h) => h.seen.map((r) => `${r.method} ${r.path}`);

// ════════ the requests are the pages' own ════════

test('the bodies are the pages\' bodies, key order included (the signature covers the text)', () => {
    assert.equal(JSON.stringify(S.greyBody()), '{"scene":["showRiskviolation"]}');
    assert.equal(JSON.stringify(S.userTagBody()), '{"violationEntityType":999}');
    assert.equal(JSON.stringify(S.unreadCountBody()), '{"dataFlag":true,"readMark":0,"warnFlag":0,"pageNo":1,"pageSize":10}');
    assert.equal(JSON.stringify(S.pendingCountBody()), '{"dataFlag":true,"filterStatus":"COMPOSITE","warnFlag":0,"pageNo":1,"pageSize":10}');
    assert.equal(JSON.stringify(S.violationListBody({ page: 1, pageSize: 10 })), '{"dataFlag":true,"warnFlag":0,"pageNo":1,"pageSize":10}');
    assert.equal(JSON.stringify(S.riskListBody()), '{"dataFlag":true,"warnFlag":0,"pageNo":1,"pageSize":100}');
    assert.equal(JSON.stringify(S.itemBadcaseBody({ controlFlow: false })), '{"controlFlowSearch":0,"negativePayPkgCntAsc":0,"pageNo":1,"pageSize":10,"rectifySearch":1,"timeWindowCode":"30"}');
    assert.equal(JSON.stringify(S.itemBadcaseBody({ controlFlow: true })), '{"controlFlowSearch":1,"negativePayPkgCntAsc":0,"pageNo":1,"pageSize":10,"rectifySearch":0,"timeWindowCode":"30"}');
    assert.equal(JSON.stringify(S.logisticsBadcaseBody({ controlFlow: false })), '{"controlFlowSearch":0,"pageNo":1,"pageSize":10,"rectifySearch":1,"shipLogisticsNegativeCountOrderField":0,"showNeedSolve":0,"timeWindowCode":30}');
    assert.equal(JSON.stringify(S.logisticsBadcaseBody({ controlFlow: true })), '{"controlFlowSearch":1,"pageNo":1,"pageSize":10,"rectifySearch":0,"shipLogisticsNegativeCountOrderField":0,"showNeedSolve":0,"timeWindowCode":30}');
    assert.equal(JSON.stringify(S.complaintListBody({ page: 2, pageSize: 5 })), '{"status":-1,"complaintTag":" ","pageSize":5,"pageNo":2}');
    assert.deepEqual(S.blockUsersQuery({ page: 3, pageSize: 7 }), { userId: '', pageNo: 3, pageSize: 7 });
    assert.equal(JSON.stringify(S.shipOverallBody(2)), '{"timeWindowCode":2}');
    assert.equal(JSON.stringify(S.shipImproveBody(1)), '{"timeWindowCode":1}');
    assert.equal(JSON.stringify(S.shipItemsBody({ window: 2, suggestType: 1, page: 3, pageSize: 20 })), '{"timeWindowCode":2,"suggestType":1,"pageNo":3,"pageSize":20,"sort":1}');
    assert.equal(JSON.stringify(S.encourageBody({ index: 0, pageSize: 10 })), '{"page_index":0,"page_size":10,"selected_date":"SEVEN_DAYS"}', 'snake_case on the wire, the index counts from 0');
});

test('the list body carries each filter under the page\'s key, in the order of its fetchList, and nothing that was not asked', () => {
    const all = S.violationListBody({
        page: 2, pageSize: 20, filters: { entityTypes: [1, 3], statuses: [0, 2], unread: true, severe: true, correctable: true, start: 1000, end: 2000 },
    });
    assert.equal(JSON.stringify(all), '{"dataFlag":true,"warnFlag":0,"violationEntityTypes":[1,3],"violationStartTime":1000,"violationEndTime":2000,"violationStatus":[0,2],"correctableFlag":true,'
        + '"severePunishmentFlag":true,"readMark":0,"pageNo":2,"pageSize":20}');
    assert.equal(JSON.stringify(S.violationListBody({ page: 1, pageSize: 10, filters: { pending: true } })), '{"dataFlag":true,"warnFlag":0,"pageNo":1,"pageSize":10,"filterStatus":"COMPOSITE"}');
    // false and empty are "not asked"
    assert.equal(JSON.stringify(S.violationListBody({ page: 1, pageSize: 10, filters: { unread: false, severe: false, correctable: false, pending: false, entityTypes: [], statuses: [] } })),
        '{"dataFlag":true,"warnFlag":0,"pageNo":1,"pageSize":10}');
    // a start of 0 is a start
    assert.equal(JSON.stringify(S.violationListBody({ page: 1, pageSize: 10, filters: { start: 0, end: 0 } })),
        '{"dataFlag":true,"warnFlag":0,"violationStartTime":0,"violationEndTime":0,"pageNo":1,"pageSize":10}');
    // the arrays are copies
    const types = [1];
    S.violationListBody({ page: 1, pageSize: 10, filters: { entityTypes: types } }).violationEntityTypes.push(9);
    assert.deepEqual(types, [1]);
});

test('each path is registered as a read, and the writes named like them are not', () => {
    const gets = [S.PATHS.entityEnum, S.PATHS.statusEnum, S.PATHS.blockUsers];
    for (const p of Object.values(S.PATHS)) {
        if (gets.includes(p)) assert.equal(isReadRequest('GET', p), true, `GET ${p}`);
        else assert.equal(isReadRequest('POST', p), true, `POST ${p}`);
    }
    for (const p of gets) assert.equal(isReadRequest('POST', p), false, `POST ${p}: these three are GETs, and a POST to them is not the page's read`);
    for (const p of [
        '/api/edith/ark/violation/read_mark', '/api/edith/violation/appeal', '/api/edith/violation/punish', '/api/edith/governance/traction/batch_appeal', '/api/edith/add/violation/record/advice',
        '/api/edith/gov/complaint/submit', '/api/edith/solution/block_user/cancel', '/api/edith/long_task/task/submit', '/api/edith/violation/order/appeal', '/api/edith/violation/risk/advice/detail',
    ]) assert.equal(isReadRequest('POST', p), false, `POST ${p}`);
    // PAGE_PATHS names only paths the registry knows
    for (const list of Object.values(S.PAGE_PATHS)) for (const p of list) assert.ok(Object.values(S.PATHS).includes(p), p);
});

test('the signing profile: md5, X-S-Common x3 themisark, chosen by path for every endpoint of these pages', () => {
    for (const p of Object.values(S.PATHS)) {
        if (p === S.PATHS.blockUsers) continue;      // solution/block_user is not under a themisark prefix: the command names the app
        assert.deepEqual(profileForPath(p), { appId: 'themisark', guessed: false }, p);
    }
    assert.equal(profileForPath(S.PATHS.blockUsers).guessed, true, 'the prefix is not in the path table, so the command must name the app (it does)');
});

// ════════ the answers ════════

test('readGrey: every scene asked is a boolean; an inner result that says no is the platform\'s no', () => {
    const g = S.readGrey({ result: { success: true, code: 200 }, greyStatus: { showRiskviolation: true, other: false } }, ['showRiskviolation']);
    assert.deepEqual(g, { flags: { showRiskviolation: true }, other: ['other'] });
    assert.equal(S.readGrey({ greyStatus: { showRiskviolation: false } }, ['showRiskviolation']).flags.showRiskviolation, false);
    for (const bad of [undefined, null, [], {}, { greyStatus: null }, { greyStatus: {} }, { greyStatus: { showRiskviolation: 'true' } }, { greyStatus: { showRiskviolation: 1 } }, { greyStatus: [] }]) {
        assert.throws(() => S.readGrey(bad, ['showRiskviolation']), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => S.readGrey({ result: { success: false, code: 500 }, greyStatus: { showRiskviolation: true } }, ['showRiskviolation']), (e) => e.code === 'PLATFORM_ERROR' && /result\.success false/.test(e.message));
    assert.throws(() => S.readGrey({ result: { code: 200 }, greyStatus: { showRiskviolation: true } }, ['showRiskviolation']), mismatch);
});

test('readHealthDetail: the status code with the page\'s tag, the counts the page shows only when the flag is true, and what it does not know is a problem, not a refusal', () => {
    const a = S.readHealthDetail({ result: { success: true, code: 200 }, healthDetail: HEALTH_OK });
    assert.deepEqual([a.status.code, a.status.key, a.status.label, a.status.rule], [0, 'normal', '正常', null]);
    assert.deepEqual(a.severeViolation, { has: false, count: 0, reported: 0 });
    const b = S.readHealthDetail({ healthDetail: { healthStatus: 2, hasHighRiskViolation: true, highRiskViolationCnt: 3, hasHighRiskWarning: true, highRiskWarningCnt: 4 } });
    assert.deepEqual([b.status.key, b.status.label, b.severeViolation, b.highRiskWarning], ['severe', '有严重违规', { has: true, count: 3, reported: 3 }, { has: true, count: 4, reported: 4 }]);
    assert.match(b.status.rule, /严重违规/);
    const c = S.readHealthDetail({ healthDetail: { ...HEALTH_OK, healthStatus: 1 } });
    assert.deepEqual([c.status.key, c.status.label], ['violation', '有违规']);
    assert.match(c.status.rule, /近七日/);
    // a count with its flag off: the page shows 0, the result says so and reports what the platform said
    const d = S.readHealthDetail({ healthDetail: { ...HEALTH_OK, highRiskViolationCnt: 2, highRiskWarningCnt: 5 } });
    assert.deepEqual([d.severeViolation, d.highRiskWarning], [{ has: false, count: 0, reported: 2 }, { has: false, count: 0, reported: 5 }]);
    assert.equal(d.problems.length, 2);
    const e = S.readHealthDetail({ healthDetail: { ...HEALTH_OK, healthStatus: 7, extraField: 1 } });
    assert.deepEqual([e.status.key, e.status.label, e.other], [null, null, ['extraField']]);
    assert.match(e.problems[0], /healthStatus 7/);
    for (const bad of [undefined, {}, { healthDetail: null }, { healthDetail: { ...HEALTH_OK, healthStatus: '0' } }, { healthDetail: { ...HEALTH_OK, healthStatus: 0.5 } },
        { healthDetail: { ...HEALTH_OK, hasHighRiskViolation: 0 } }, { healthDetail: { ...HEALTH_OK, hasHighRiskWarning: 'no' } },
        { healthDetail: { ...HEALTH_OK, highRiskViolationCnt: -1 } }, { healthDetail: { ...HEALTH_OK, highRiskWarningCnt: null } }, { healthDetail: { ...HEALTH_OK, highRiskWarningCnt: 1.5 } }]) {
        assert.throws(() => S.readHealthDetail(bad), mismatch, JSON.stringify(bad));
    }
});

test('the dictionaries: a list that is there, each entry coded and named, no code twice', () => {
    assert.deepEqual(S.readEntityEnum({ violationEntity: ENTITIES }).map((e) => e.code), [999, 0, 1, 2, 3, 4]);
    assert.deepEqual(S.readStatusEnum({ violationStatus: STATUSES }), [{ code: 0, name: '待处罚' }, { code: 2, name: '处罚中' }, { code: 1, name: '已处罚' }, { code: -1, name: '已取消' }]);
    assert.deepEqual(S.readEntityEnum({ violationEntity: [] }), [], 'present-empty is a real answer');
    for (const bad of [undefined, {}, { violationEntity: null }, { violationEntity: {} }, { violationEntity: [null] }, { violationEntity: [{ type: 1 }] }, { violationEntity: [{ type: '1', displayName: 'x' }] },
        { violationEntity: [{ type: 1, displayName: '' }] }, { violationEntity: [{ type: 1, displayName: 'a' }, { type: 1, displayName: 'b' }] }, { violationEntity: [{ type: 1.5, displayName: 'a' }] }]) {
        assert.throws(() => S.readEntityEnum(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => S.readStatusEnum({ violationStatus: [{ displayName: 'x' }] }), mismatch);
    assert.throws(() => S.readStatusEnum({ violationEntity: ENTITIES }), mismatch);
    assert.deepEqual(S.readUserTags({ tags: TAGS }), [{ name: '示例违规原因', ids: ['70000001'] }, { name: '商品违规', ids: ['100', '101'] }]);
    assert.deepEqual(S.readUserTags({ tags: [] }), []);
    for (const bad of [undefined, {}, { tags: null }, { tags: [{ tagName: 'a' }] }, { tags: [{ tagIds: ['1'] }] }, { tags: [{ tagName: '', tagIds: [] }] }, { tags: [{ tagName: 'a', tagIds: [1] }] }, { tags: [{ tagName: 'a', tagIds: 'x' }] }]) {
        assert.throws(() => S.readUserTags(bad), mismatch, JSON.stringify(bad));
    }
});

test('readViolationList: the whitelist of a row, the total and the list required, what is withheld is named', () => {
    const r = S.readViolationList(ok({ counts: 1, dtos: [violation()] }).data, 'list');
    assert.deepEqual([r.total, r.read, r.withheld], [1, 1, ['displayEntity', 'modifyAdvice', 'modifyAdviceLink', 'richProcessId', 'violationDesc', 'violationEntityId']]);
    const row = r.rows[0];
    assert.deepEqual(row.time, { ms: Date.parse('2026-08-15T10:20:30+08:00'), beijing: '2026-08-15 10:20:30' });
    assert.deepEqual([row.violationId, row.entityType, row.status, row.level, row.appeal], ['9000000000000000001', { code: 2, name: '账号' }, { code: -1, name: '已取消' }, { code: 1, name: '一般违规' },
        { code: 100, name: '不可申诉', canAppeal: false }]);
    assert.deepEqual([row.reason, row.tagId, row.correctable, row.examStatus, row.severe, row.warnFlag, row.readMark, row.unread, row.canPunished, row.isTrade, row.tenant],
        ['示例违规原因', '70000001', false, 'EXAM_DISABLED', false, 0, 0, true, false, false, 'SNS']);
    assert.deepEqual(row.actions, [{ entityType: { code: 2, name: '账号' }, actions: [{ code: 'FREEZE_ACCOUNT', name: '账号被冻结' }, { code: 'BAN_CREATE_LIVE_ROOM', name: '禁止开启直播' }] }]);
    assert.equal('entityId' in row, false, 'an account\'s entity id is the account id');
    assert.equal('deadlines' in row, false);
    const text = JSON.stringify(r);
    for (const secret of Object.values(MARK).filter((v) => v !== MARK.itemId)) assert.equal(text.includes(secret), false, secret);
    assert.deepEqual(r.keys.slice(0, 3), ['appealStatusInfo', 'canAppeal', 'canPunished'], 'the field names of the rows are reported, sorted');
    // an empty answer is a real empty answer; a missing list or total is a changed one
    assert.deepEqual([S.readViolationList({ counts: 0, dtos: [] }, 'x').rows, S.readViolationList({ counts: 0, dtos: [] }, 'x').total], [[], 0]);
    for (const bad of [undefined, null, [], { dtos: [] }, { counts: 0 }, { counts: null, dtos: [] }, { counts: -1, dtos: [] }, { counts: '1', dtos: [] }, { counts: 1.5, dtos: [] }, { counts: 0, dtos: null }, { counts: 0, dtos: {} }]) {
        assert.throws(() => S.readViolationList(bad, 'x'), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => S.readViolationList({ result: { success: false }, counts: 0, dtos: [] }, 'x'), (e) => e.code === 'PLATFORM_ERROR');
});

test('a violation row: the entity id is shown for item, note, live, order and live-info objects and for none else; deadlines are read as milliseconds; the rest named', () => {
    for (const [type, shown] of [[0, false], [1, true], [2, false], [3, true], [4, true], [8, true], [9, true], [5, false], [999, false]]) {
        const r = S.readViolationList({ counts: 1, dtos: [violation({ violationEntityType: { type, displayName: 'T' }, violationEntityId: MARK.itemId })] }, 'x');
        assert.equal(r.rows[0].entityId, shown ? MARK.itemId : undefined, `type ${type}`);
        assert.equal(r.withheld.includes('violationEntityId'), !shown, `type ${type}`);
    }
    // no id at all, or an empty one: nothing to show, and nothing withheld under that name beyond what the row carries
    const noId = S.readViolationList({ counts: 1, dtos: [violation({ violationEntityType: { type: 1, displayName: 'T' }, violationEntityId: '' })] }, 'x');
    assert.equal('entityId' in noId.rows[0], false);
    const t = Date.parse('2026-10-20T08:00:00+08:00');
    const d = S.readViolationList({ counts: 1, dtos: [violation({ appealDeadline: t, examDeadline: t + 1000, periodEndTime: S.NO_END_MS })] }, 'x').rows[0];
    assert.deepEqual(d.deadlines.appeal, { ms: t, beijing: '2026-10-20 08:00:00' });
    assert.deepEqual(d.deadlines.exam, { ms: t + 1000, beijing: '2026-10-20 08:00:01' });
    assert.deepEqual([d.deadlines.periodEnd.noEnd, d.deadlines.periodEnd.ms], [true, S.NO_END_MS]);
    const e = S.readViolationList({ counts: 1, dtos: [violation({ periodEndTime: t })] }, 'x').rows[0];
    assert.equal('noEnd' in e.deadlines.periodEnd, false);
    // a field the whitelist does not know is named, not shown
    const w = S.readViolationList({ counts: 1, dtos: [violation({ somethingNew: 'NEW-VALUE-ZZZ' })] }, 'x');
    assert.ok(w.withheld.includes('somethingNew'));
    assert.equal(JSON.stringify(w.rows).includes('NEW-VALUE-ZZZ'), false);
    // unread is readMark 0 and nothing else
    for (const [mark, unread] of [[0, true], [1, false], [2, false]]) assert.equal(S.readViolationList({ counts: 1, dtos: [violation({ readMark: mark })] }, 'x').rows[0].unread, unread);
    const noMark = violation();
    delete noMark.readMark;
    const nm = S.readViolationList({ counts: 1, dtos: [noMark] }, 'x').rows[0];
    assert.deepEqual([nm.unread, nm.readMark], [null, null]);
});

test('a violation row the command cannot read is refused, a field of the wrong type is a problem', () => {
    const missing = (field) => { const r = violation(); delete r[field]; return r; };
    for (const f of ['violationId', 'violationTime', 'violationEntityType', 'violationStatusInfo']) {
        assert.throws(() => S.readViolationList({ counts: 1, dtos: [missing(f)] }, 'x'), mismatch, f);
    }
    for (const bad of [null, 'x', [], violation({ violationId: '' }), violation({ violationId: 5 }), violation({ violationTime: '2026' }), violation({ violationTime: NaN }),
        violation({ violationEntityType: { type: '2', displayName: 'a' } }), violation({ violationEntityType: { type: 2 } }), violation({ violationStatusInfo: { violationStatus: 'x', displayName: 'a' } })]) {
        assert.throws(() => S.readViolationList({ counts: 1, dtos: [bad] }, 'x'), mismatch, JSON.stringify(bad));
    }
    const p = S.readViolationList({
        counts: 1,
        dtos: [violation({ canAppeal: 'no', warnFlag: 'x', readMark: 'y', correctableFlag: 1, severePunishmentFlag: 'z', canPunished: 'q', isTrade: 'w', appealDeadline: 'tomorrow', violationActions: 'none',
            violationLevel: { name: 5 }, appealStatusInfo: [] })],
    }, 'x');
    assert.ok(p.problems.length >= 9, p.problems.join('\n'));
    for (const re of [/canAppeal/, /warnFlag/, /readMark/, /correctableFlag/, /severePunishmentFlag/, /canPunished/, /isTrade/, /appealDeadline/, /violationActions/, /violationLevel/, /appealStatusInfo/]) {
        assert.ok(p.problems.some((x) => re.test(x)), String(re));
    }
    const r = p.rows[0];
    assert.deepEqual([r.warnFlag, r.readMark, r.correctable, r.severe, r.level], [null, null, null, null, null]);
    // an actions group without an actions list is a problem, and the others are still read
    const g = S.readViolationList({ counts: 1, dtos: [violation({ violationActions: [{ entityType: { type: 2, displayName: 'a' } }, null, { entityType: { type: 2, displayName: 'a' }, actions: [ACTION('A', 'x'), { actionCode: 'B' }, null] }] })] }, 'x');
    assert.equal(g.problems.length, 2);
    assert.deepEqual(g.rows[0].actions, [{ entityType: { code: 2, name: 'a' }, actions: [{ code: 'A', name: 'x' }] }]);
});

test('readCountOnly: the count of a count-only call, a changed answer when it is not one', () => {
    assert.equal(S.readCountOnly({ counts: 4, dtos: [] }, 'unread'), 4);
    assert.equal(S.readCountOnly({ counts: 0 }, 'unread'), 0);
    for (const bad of [undefined, {}, { counts: null }, { counts: -1 }, { counts: '2' }]) assert.throws(() => S.readCountOnly(bad, 'unread'), mismatch);
});

test('the risk diagnosis readings: lists present and counted, the high-price count a count, the advice entries held to the page\'s rule', () => {
    assert.deepEqual(S.readBadcaseList({ result: { success: true, code: 200 }, count: 0, badCaseList: [] }, 'b'), { count: 0, read: 0, rowKeys: [], rows: null });
    const some = S.readBadcaseList({ count: 7, badCaseList: [{ itemImage: 'x', b: 1 }, { a: 2 }] }, 'b', { raw: true });
    assert.deepEqual([some.count, some.read, some.rowKeys, some.rows.length], [7, 2, ['a', 'b', 'itemImage'], 2]);
    for (const bad of [undefined, {}, { count: 0 }, { badCaseList: [] }, { count: '0', badCaseList: [] }, { count: 0, badCaseList: {} }]) assert.throws(() => S.readBadcaseList(bad, 'b'), mismatch);
    const hp = S.readHighPrice({ sellerHighPriceInfo: { tagDesc: 'exposure-normal', highPriceItemNum: 3, tag: 1, nested: { a: 1 } } });
    assert.deepEqual([hp.highPriceItemNum, hp.fields], [3, { tagDesc: 'exposure-normal', highPriceItemNum: 3, tag: 1 }]);
    for (const bad of [undefined, {}, { sellerHighPriceInfo: null }, { sellerHighPriceInfo: {} }, { sellerHighPriceInfo: { highPriceItemNum: '0' } }, { sellerHighPriceInfo: { highPriceItemNum: -1 } }]) assert.throws(() => S.readHighPrice(bad), mismatch);
    const adv = S.readRiskAdvice({ result: { success: true, code: 200 }, stats: [{ tagCode: 'a', count: 2 }, { tagCode: 'b', count: 0 }, { tagCode: 'c' }, null, { tagCode: 'd', count: 5 }] });
    assert.deepEqual([adv.entries, adv.shown, adv.problems.length, adv.rows], [5, 2, 2, null]);
    assert.deepEqual(S.readRiskAdvice({ stats: [{ tagCode: 'a', count: 1 }] }, { raw: true }).rows, [{ tagCode: 'a', count: 1 }]);
    for (const bad of [undefined, {}, { stats: null }, { stats: {} }]) assert.throws(() => S.readRiskAdvice(bad), mismatch);
});

test('riskSummary is the page\'s own derivation: a violation row each, a non-empty negative-feedback list one row (not its count), the banner by the page\'s rules', () => {
    const row = (over = {}) => ({ warnFlag: 0, status: { code: 1 }, ...over });
    const none = S.riskSummary({ rows: [], badcases: [{ count: 0, controlFlow: false }, { count: 0, controlFlow: true }], highPrice: 0, advice: 0 });
    assert.deepEqual([none.banner, none.tabs], ['NO_RISK', { all: 0, violation: 0, negativeFeedback: 0, highPriceAndAdvice: 0 }]);
    assert.match(none.bannerText, /良好/);
    // a violation that took effect (not a warning, not 待处罚): DANGER
    assert.equal(S.riskSummary({ rows: [row()], badcases: [], highPrice: 0, advice: 0 }).banner, 'DANGER_RISK');
    assert.equal(S.riskSummary({ rows: [row({ status: { code: 2 } })], badcases: [], highPrice: 0, advice: 0 }).banner, 'DANGER_RISK');
    // a warning, or one still 待处罚: WARNING
    assert.equal(S.riskSummary({ rows: [row({ warnFlag: 1 })], badcases: [], highPrice: 0, advice: 0 }).banner, 'WARNING_RISK');
    assert.equal(S.riskSummary({ rows: [row({ status: { code: 0 } })], badcases: [], highPrice: 0, advice: 0 }).banner, 'WARNING_RISK');
    // the danger of one row wins over the warning of another
    assert.equal(S.riskSummary({ rows: [row({ warnFlag: 1 }), row()], badcases: [], highPrice: 0, advice: 0 }).banner, 'DANGER_RISK');
    // negative feedback: controlled flow is DANGER, rectify-only WARNING; an empty list is nothing
    assert.equal(S.riskSummary({ rows: [], badcases: [{ count: 3, controlFlow: true }], highPrice: 0, advice: 0 }).banner, 'DANGER_RISK');
    assert.equal(S.riskSummary({ rows: [], badcases: [{ count: 3, controlFlow: false }], highPrice: 0, advice: 0 }).banner, 'WARNING_RISK');
    assert.equal(S.riskSummary({ rows: [], badcases: [{ count: 0, controlFlow: true }], highPrice: 0, advice: 0 }).banner, 'NO_RISK');
    // high price and advice are DANGER rows
    assert.equal(S.riskSummary({ rows: [], badcases: [], highPrice: 1, advice: 0 }).banner, 'DANGER_RISK');
    assert.equal(S.riskSummary({ rows: [], badcases: [], highPrice: 0, advice: 2 }).banner, 'DANGER_RISK');
    // the tab counts
    const t = S.riskSummary({ rows: [row(), row({ warnFlag: 1 })], badcases: [{ count: 9, controlFlow: false }, { count: 0, controlFlow: true }, { count: 1, controlFlow: true }, { count: 4, controlFlow: false }], highPrice: 5, advice: 2 });
    assert.deepEqual(t.tabs, { all: 2 + 3 + 3, violation: 2, negativeFeedback: 3, highPriceAndAdvice: 3 });
});

test('the report readings: scenes and reasons, the lists counted, the rows named only', () => {
    const scenes = S.readComplaintScenes({ scenes: SCENES });
    assert.deepEqual(scenes[0], { scene: '异常下单', pageCard: 'order', dailyLimitReached: false, reasons: ['reason-a', 'reason-b'] });
    assert.deepEqual([scenes[1].pageCard, scenes[1].dailyLimitReached, scenes[2].pageCard], ['after-sales', true, 'session']);
    assert.equal(S.readComplaintScenes({ scenes: [{ scene: '别的', isLimit: false, complaintTag: [] }] })[0].pageCard, null);
    assert.deepEqual(S.readComplaintScenes({ scenes: [] }), []);
    for (const bad of [undefined, {}, { scenes: null }, { scenes: [{ scene: 'a', complaintTag: [] }] }, { scenes: [{ scene: 'a', isLimit: 'no', complaintTag: [] }] }, { scenes: [{ scene: '', isLimit: false, complaintTag: [] }] },
        { scenes: [{ scene: 'a', isLimit: false, complaintTag: [1] }] }, { scenes: [{ scene: 'a', isLimit: false }] }, { scenes: [null] }]) {
        assert.throws(() => S.readComplaintScenes(bad), mismatch, JSON.stringify(bad));
    }
    const l = S.readComplaintList({ dtos: [{ complaintId: 1, targetIds: ['U'], z: 1 }], total: 5 });
    assert.deepEqual([l.total, l.read, l.rowKeys, l.rows, l.list.length], [5, 1, ['complaintId', 'targetIds', 'z'], null, 1]);
    assert.equal(S.readComplaintList({ dtos: [{ a: 1 }], total: 1 }, { raw: true }).rows.length, 1);
    for (const bad of [undefined, {}, { total: 0 }, { dtos: [] }, { dtos: [], total: null }, { dtos: [], total: -2 }]) assert.throws(() => S.readComplaintList(bad), mismatch);
    const b = S.readBlockUsers({ blacklistedUsers: [{ nickname: 'N', userId: 'U', blockTime: 1 }], total: 1 });
    assert.deepEqual([b.total, b.rowKeys, b.rows], [1, ['blockTime', 'nickname', 'userId'], null]);
    for (const bad of [undefined, {}, { total: 0 }, { blacklistedUsers: [] }, { blacklistedUsers: [], total: 'x' }]) assert.throws(() => S.readBlockUsers(bad), mismatch);
});

test('the natural weeks: window 1 is the last week that ended before today, window 2 the one before; every weekday of today', () => {
    // 2026-10-05 is a Monday
    const cases = { '2026-10-12': '2026-10-05', '2026-10-13': '2026-10-05', '2026-10-14': '2026-10-05', '2026-10-15': '2026-10-05', '2026-10-16': '2026-10-05', '2026-10-17': '2026-10-05', '2026-10-18': '2026-10-05', '2026-10-19': '2026-10-12' };
    for (const [today, start] of Object.entries(cases)) {
        const w = S.lastNaturalWeek(today);
        assert.equal(w.start, start, today);
        assert.equal(new Date(`${w.start}T00:00:00Z`).getUTCDay(), 1, `${today}: starts on a Monday`);
        assert.equal(new Date(`${w.end}T00:00:00Z`).getUTCDay(), 0, `${today}: ends on a Sunday`);
        assert.equal((Date.parse(w.end) - Date.parse(w.start)) / 86400000, 6);
        assert.ok(w.end < today, `${today}: the week is over`);
    }
    assert.deepEqual(S.expectedWindow(1, '2026-10-13'), { start: '2026-10-05', end: '2026-10-11' });
    assert.deepEqual(S.expectedWindow(2, '2026-10-13'), { start: '2026-09-28', end: '2026-10-04' });
    assert.deepEqual(S.expectedWindow(1, '2027-01-04'), { start: '2026-12-28', end: '2027-01-03' }, 'across a year');
});

test('readShipOverall and checkWindow: the period the platform names, held to a natural week and to the week asked; the rate held to the orders once there is one to hold it to', () => {
    const r1 = S.readShipOverall({ result: { success: true, code: 200 }, ...overall(...WEEKS[1]) }, 1);
    assert.deepEqual([r1.window, r1.label, r1.period, r1.shipRate, r1.negativeFeedbackOrders, r1.paidOrders, r1.diagnosis, r1.other],
        [1, '上一个自然周', { start: '2026-10-05', end: '2026-10-11' }, 0, 0, 23, null, []]);
    const c1 = S.checkWindow(r1, '2026-10-13');
    assert.deepEqual([c1.problems, c1.checks], [[], { sevenDays: true, startsOnMonday: true, isTheWeekAsked: true, rateIsOrdersRatio: null }]);
    assert.equal(S.checkWindow(S.readShipOverall(overall(...WEEKS[2]), 2), '2026-10-13').problems.length, 0);
    // the wrong week for the window, a span that is not a week, a start that is not a Monday
    assert.match(S.checkWindow(S.readShipOverall(overall(...WEEKS[2]), 1), '2026-10-13').problems[0], /window 1 is 2026-09-28\.\.2026-10-04, not 2026-10-05\.\.2026-10-11/);
    const short = S.checkWindow(S.readShipOverall(overall('2026-10-05', '2026-10-10'), 1), '2026-10-13');
    assert.equal(short.checks.sevenDays, false);
    assert.match(short.problems[0], /6 days, not a natural week of 7/);
    const long = S.checkWindow(S.readShipOverall(overall('2026-10-05', '2026-10-12'), 1), '2026-10-13');
    assert.match(long.problems[0], /8 days/);
    const tue = S.checkWindow(S.readShipOverall(overall('2026-10-06', '2026-10-12'), 1), '2026-10-13');
    assert.deepEqual([tue.checks.sevenDays, tue.checks.startsOnMonday], [true, false]);
    assert.ok(tue.problems.some((p) => /not a Monday/.test(p)));
    // the rate is the orders' ratio — checked only when there is something to check it on
    const good = S.readShipOverall(overall(...WEEKS[1], { shipPackageCount: 2, payPackageCount: 40, shipRate: 0.05 }), 1);
    assert.deepEqual([S.checkWindow(good, '2026-10-13').checks.rateIsOrdersRatio, S.checkWindow(good, '2026-10-13').problems], [true, []]);
    const bad = S.readShipOverall(overall(...WEEKS[1], { shipPackageCount: 2, payPackageCount: 40, shipRate: 0.5 }), 1);
    const cb = S.checkWindow(bad, '2026-10-13');
    assert.equal(cb.checks.rateIsOrdersRatio, false);
    assert.match(cb.problems[0], /0\.5 is not 2 \/ 40/);
    const near = S.readShipOverall(overall(...WEEKS[1], { shipPackageCount: 1, payPackageCount: 3, shipRate: 0.3333 }), 1);
    assert.equal(S.checkWindow(near, '2026-10-13').checks.rateIsOrdersRatio, true, 'a rate rounded to four places is the ratio');
    const off = S.readShipOverall(overall(...WEEKS[1], { shipPackageCount: 1, payPackageCount: 4, shipRate: 0.25009 }), 1);
    assert.equal(S.checkWindow(off, '2026-10-13').checks.rateIsOrdersRatio, true, 'within 0.0001');
    const off2 = S.readShipOverall(overall(...WEEKS[1], { shipPackageCount: 1, payPackageCount: 4, shipRate: 0.2502 }), 1);
    assert.equal(S.checkWindow(off2, '2026-10-13').checks.rateIsOrdersRatio, false, 'beyond 0.0001');
    // with the problem distribution
    const dist = S.readShipOverall({ overallData: { ...overall(...WEEKS[1]).overallData, diagnosisList: [{ tagName: '延迟发货', tagPercentage: 0.5, tagValue: 3 }], extra: 1 } }, 1);
    assert.deepEqual([dist.diagnosis, dist.other], [[{ tagName: '延迟发货', share: 0.5, count: 3 }], ['extra']]);
    // strict
    const od = (over) => ({ overallData: { ...overall(...WEEKS[1]).overallData, ...over } });
    for (const bad2 of [undefined, {}, { overallData: null }, od({ periodStartDate: '2026-10-5' }), od({ periodEndDate: 20261011 }), od({ shipRate: '0' }), od({ shipRate: null }), od({ shipRateIndustryAverage: undefined }),
        od({ shipRateIndustryAverageMultiple: NaN }), od({ shipRatePercentageChange: 'x' }), od({ payPackageCount: -1 }), od({ shipPackageCount: 1.5 }), od({ payPackageCount: '23' }),
        od({ diagnosisList: {} }), od({ diagnosisList: [{ tagName: 'a' }] }), od({ diagnosisList: [null] })]) {
        assert.throws(() => S.readShipOverall(bad2, 1), mismatch, JSON.stringify(bad2));
    }
    assert.equal(S.checkWindowPair(r1, S.readShipOverall(overall(...WEEKS[2]), 2)).adjacent, true);
    const gap = S.checkWindowPair(r1, S.readShipOverall(overall('2026-09-21', '2026-09-27'), 2));
    assert.deepEqual([gap.adjacent, gap.problems.length], [false, 1]);
});

test('readShipImprove: the seven numbers the page prints, the others named; the window the answer states is held to the one asked', () => {
    const r = S.readShipImprove({ result: { success: true, code: 200 }, overallData: { ...IMPROVE, timeWindowCode: 1 } }, 1);
    assert.deepEqual(Object.keys(r.shown), ['mustItemCount', 'suggestItemCnt', 'mustImprovedItemCnt', 'minSuggestItemCnt', 'suggestImprovedItemCnt', 'shipNegativeFeedbackRate', 'forecastShipNegativeFeedbackRate']);
    assert.deepEqual([r.statesItsWindow, r.answeredWindowCode, r.notShown.improvedItemCnt, 'mustItemCount' in r.notShown], [true, 1, 7, false]);
    const z = S.readShipImprove({ overallData: IMPROVE }, 1);
    assert.deepEqual([z.statesItsWindow, z.answeredWindowCode], [false, 0]);
    assert.deepEqual(Object.keys(S.IMPROVE_LABELS), Object.keys(r.shown));
    const odd = S.readShipImprove({ overallData: { ...IMPROVE, note: 'text', flag: true, nested: { a: 1 } } }, 2);
    assert.deepEqual([odd.notShown.note, odd.notShown.flag, odd.otherNames], ['text', true, ['nested']]);
    const noWindow = { ...IMPROVE };
    delete noWindow.timeWindowCode;
    assert.deepEqual([S.readShipImprove({ overallData: noWindow }, 1).answeredWindowCode, S.readShipImprove({ overallData: noWindow }, 1).statesItsWindow], [null, false]);
    for (const f of Object.keys(S.IMPROVE_LABELS)) {
        const o = { ...IMPROVE };
        delete o[f];
        assert.throws(() => S.readShipImprove({ overallData: o }, 1), mismatch, f);
        assert.throws(() => S.readShipImprove({ overallData: { ...IMPROVE, [f]: '0' } }, 1), mismatch, f);
    }
    for (const bad of [undefined, {}, { overallData: null }]) assert.throws(() => S.readShipImprove(bad, 1), mismatch);
});

test('the item lists: counted, the rows named only; the reward items are read in the snake_case the platform answers', () => {
    const l = S.readShipItems({ result: { success: true, code: 200 }, total: 3, itemList: [{ newItemId: 'I1', newItemName: 'N' }] }, 'items');
    assert.deepEqual([l.total, l.read, l.rowKeys, l.rows], [3, 1, ['newItemId', 'newItemName'], null]);
    assert.equal(S.readShipItems({ total: 1, itemList: [{ a: 1 }] }, 'items', { raw: true }).rows.length, 1);
    for (const bad of [undefined, {}, { total: 0 }, { itemList: [] }, { total: 'x', itemList: [] }, { total: 0, itemList: null }]) assert.throws(() => S.readShipItems(bad, 'items'), mismatch);
    const e = S.readEncourage({ item_infos: [{ x: 1 }], all_item_total: 100, total: 2 });
    assert.deepEqual([e.total, e.read, e.allItemTotal, e.rowKeys, e.rows], [2, 1, 100, ['x'], null]);
    assert.equal(S.readEncourage({ item_infos: [], total: 0 }).allItemTotal, null, 'the page does not read all_item_total: its absence is not a changed answer');
    assert.equal(S.readEncourage({ item_infos: [], total: 0, all_item_total: null }).allItemTotal, null);
    for (const bad of [undefined, {}, { total: 0 }, { item_infos: [] }, { itemInfos: [], total: 0 }, { item_infos: [], total: 0, all_item_total: 'x' }, { item_infos: [], total: 0, all_item_total: -1 }]) {
        assert.throws(() => S.readEncourage(bad), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(S.readScoreVersion({ result: { success: true, code: 200 }, sellerVersion: 1 }), { sellerVersion: 1, retirementBanner: true });
    assert.equal(S.readScoreVersion({ sellerVersion: 3 }).retirementBanner, false);
    for (const bad of [undefined, {}, { sellerVersion: '1' }, { sellerVersion: null }, { sellerVersion: 1.5 }]) assert.throws(() => S.readScoreVersion(bad), mismatch);
    assert.deepEqual(S.cardAgainstList({ card: 2, listTotal: 2, label: 'x' }), { label: 'x', card: 2, listTotal: 2, agree: true });
    assert.equal(S.cardAgainstList({ card: 2, listTotal: 3, label: 'x' }).agree, false);
});

test('violationChecks: dictionary membership, the counts not above the total, and the unread count against the rows when all were read', () => {
    const statuses = S.readStatusEnum({ violationStatus: STATUSES });
    const entityTypes = S.readEntityEnum({ violationEntity: ENTITIES });
    const reasons = S.readUserTags({ tags: TAGS });
    const rows = S.readViolationList({ counts: 2, dtos: [violation(), violation({ violationId: '9000000000000000002', readMark: 1, tagId: '100' })] }, 'x').rows;
    const base = { rows, statuses, entityTypes, reasons, unread: 1, pending: 0, total: 2, complete: true, filtered: false };
    const good = S.violationChecks(base);
    assert.deepEqual(good.problems, []);
    assert.deepEqual(good.checks, {
        statusesInDictionary: true, entityTypesInDictionary: true, reasonsInDictionary: true, countsNotAboveTotal: true, unreadAgainstRows: { platform: 1, rows: 1, agree: true },
    });
    // a count above the total, an unread count the rows do not show
    assert.match(S.violationChecks({ ...base, unread: 3 }).problems.join('\n'), /above the list total \(2\)/);
    assert.match(S.violationChecks({ ...base, pending: 5 }).problems.join('\n'), /above the list total/);
    assert.equal(S.violationChecks({ ...base, unread: 2 }).checks.unreadAgainstRows.agree, false);
    assert.match(S.violationChecks({ ...base, unread: 2 }).problems.join('\n'), /counts 2 unread but 1 of the 2 rows/);
    assert.equal(S.violationChecks({ ...base, unread: 2, total: 5 }).checks.countsNotAboveTotal, true);
    // an equal count is not above the total
    assert.equal(S.violationChecks({ ...base, unread: 2, pending: 2 }).checks.countsNotAboveTotal, true);
    // not complete: no comparison with the rows; filtered: no comparison at all
    assert.equal(S.violationChecks({ ...base, complete: false, unread: 2 }).checks.unreadAgainstRows, null);
    const f = S.violationChecks({ ...base, filtered: true, unread: 9, pending: 9 });
    assert.deepEqual([f.checks.countsNotAboveTotal, f.checks.unreadAgainstRows, f.problems], [null, null, []]);
    // a status, an object type and a reason the dictionaries do not have
    const strange = S.readViolationList({ counts: 1, dtos: [violation({ violationStatusInfo: { violationStatus: 7, displayName: 'x' }, violationEntityType: { type: 42, displayName: 'y' }, tagId: 'nope' })] }, 'x').rows;
    const s = S.violationChecks({ ...base, rows: strange, unread: 1, total: 1 });
    assert.deepEqual([s.checks.statusesInDictionary, s.checks.entityTypesInDictionary, s.checks.reasonsInDictionary], [false, false, false]);
    assert.equal(s.problems.filter((p) => /not in the platform's/.test(p)).length, 2);
    // no rows: nothing to say about the dictionaries
    const none = S.violationChecks({ ...base, rows: [], unread: 0, total: 0 });
    assert.deepEqual([none.checks.statusesInDictionary, none.checks.entityTypesInDictionary, none.checks.reasonsInDictionary], [null, null, null]);
    assert.deepEqual(none.checks.unreadAgainstRows, { platform: 0, rows: 0, agree: true });
});

// ════════ the command ════════

test('shop-health --view health: the gray check, the shop state, then the seven calls of the diagnosis tab in the page\'s order; every body is the page\'s', async () => {
    const { out, h } = await runWith({ view: 'health' }, {});
    assert.deepEqual(wire(h), [
        'POST ark/violation/check_grey_status {"scene":["showRiskviolation"]}',
        'POST governance/memt/health/check_detail',
        'POST shop/score/item/quality/negative/badcase/list {"controlFlowSearch":0,"negativePayPkgCntAsc":0,"pageNo":1,"pageSize":10,"rectifySearch":1,"timeWindowCode":"30"}',
        'POST shop/score/item/quality/negative/badcase/list {"controlFlowSearch":1,"negativePayPkgCntAsc":0,"pageNo":1,"pageSize":10,"rectifySearch":0,"timeWindowCode":"30"}',
        'POST shop/score/logistics/negative/badcase/list {"controlFlowSearch":0,"pageNo":1,"pageSize":10,"rectifySearch":1,"shipLogisticsNegativeCountOrderField":0,"showNeedSolve":0,"timeWindowCode":30}',
        'POST shop/score/logistics/negative/badcase/list {"controlFlowSearch":1,"pageNo":1,"pageSize":10,"rectifySearch":0,"shipLogisticsNegativeCountOrderField":0,"showNeedSolve":0,"timeWindowCode":30}',
        'POST ark/violation/risk/list {"dataFlag":true,"warnFlag":0,"pageNo":1,"pageSize":100}',
        'POST product/query_seller_high_price_info',
        'POST violation/risk/advice',
    ]);
    const c = decodeXsCommon(h.seen[0].headers['x-s-common']);
    assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'themisark', SIGN_PROFILES.themisark.appVersion, 'lite']);
    for (const r of h.seen) assert.ok(r.headers['x-s'] && r.headers['x-t'] && r.headers.authorization, r.path);
    assert.equal(h.seen[1].rawBody, null, 'check_detail has no body');
    const r = out.result;
    assert.equal(out.sensitive, false);
    assert.equal(r.health.design.showRiskviolation, true);
    assert.deepEqual([r.health.status.code, r.health.status.label], [0, '正常']);
    assert.equal(r.health.risk.summary.banner, 'NO_RISK');
    assert.deepEqual(r.health.risk.negativeFeedback.map((b) => [b.label, b.controlFlow, b.count]), [
        ['品质负反馈 需整改', false, 0], ['品质负反馈 控流', true, 0], ['物流负反馈 需整改', false, 0], ['物流负反馈 控流', true, 0],
    ]);
    assert.deepEqual([r.problems, r.complete], [[], true]);
});

test('--view health when the platform serves the list page alone: only the gray check and the state card are sent, and the result says why there is no diagnosis', async () => {
    const { out, h } = await runWith({ view: 'health' }, { risk: false });
    assert.deepEqual(paths(h), ['POST ark/violation/check_grey_status', 'POST governance/memt/health/check_detail']);
    assert.equal(out.result.health.design.showRiskviolation, false);
    assert.equal(out.result.health.risk.available, false);
    assert.match(out.result.health.risk.reason, /showRiskviolation is false/);
});

test('--view health with risk found: the rows, the one-row-per-list rule, the banner, and the state card with its flags', async () => {
    const { out } = await runWith({ view: 'health' }, {
        health: { healthStatus: 2, hasHighRiskViolation: true, highRiskViolationCnt: 1, hasHighRiskWarning: true, highRiskWarningCnt: 2 },
        risk_rows: [violation({ violationId: '9000000000000000007', violationStatusInfo: { violationStatus: 2, displayName: '处罚中' }, violationEntityType: { type: 1, displayName: '商品' }, violationEntityId: MARK.itemId })],
        itemBadcases: { 1: [{ itemImage: 'x' }, { itemImage: 'y' }] },
        highPrice: 4,
        advice: [{ tagCode: 'a', count: 3 }, { tagCode: 'b', count: 0 }],
    });
    const { risk, status } = out.result.health;
    assert.deepEqual([status.label, status.severeViolation.count, status.highRiskWarning.count], ['有严重违规', 1, 2]);
    assert.deepEqual(risk.summary.tabs, { all: 1 + 1 + 2, violation: 1, negativeFeedback: 1, highPriceAndAdvice: 2 });
    assert.equal(risk.summary.banner, 'DANGER_RISK');
    assert.equal(risk.violationRisk.rows[0].entityId, MARK.itemId, 'an item violation\'s id is a platform id');
    const flow = risk.negativeFeedback.find((b) => b.controlFlow && b.kind === 'item quality');
    assert.deepEqual([flow.count, flow.read, flow.rowKeys], [2, 2, ['itemImage']]);
    assert.equal('rows' in flow, false, 'the rows were never seen: not shown without --raw');
    assert.deepEqual([risk.highPrice.highPriceItemNum, risk.advice.entries, risk.advice.shown], [4, 2, 1]);
    assert.ok(out.result.notes.some((n) => /negative-feedback rows were read/.test(n)));
});

test('--view violations: the three dictionaries, the page\'s two counts, then the list; a row shows its whitelist and the withheld names, never the object', async () => {
    const { out, h } = await runWith({ view: 'violations' }, { violations: [violation(), violation({ violationId: '9000000000000000002', readMark: 1, violationStatusInfo: { violationStatus: 0, displayName: '待处罚' } })] });
    assert.deepEqual(wire(h), [
        'GET violation/status_enum',
        'GET violation/entity_enum',
        'POST ark/violation/user_tag {"violationEntityType":999}',
        'POST ark/violation/list {"dataFlag":true,"readMark":0,"warnFlag":0,"pageNo":1,"pageSize":10}',
        'POST ark/violation/list {"dataFlag":true,"filterStatus":"COMPOSITE","warnFlag":0,"pageNo":1,"pageSize":10}',
        'POST ark/violation/list {"dataFlag":true,"warnFlag":0,"pageNo":1,"pageSize":10}',
    ]);
    const c = decodeXsCommon(h.seen[3].headers['x-s-common']);
    assert.equal(c.x3, 'themisark');
    const v = out.result.violations;
    assert.deepEqual(v.counts, { unread: 1, pending: 1, total: 2 });
    assert.deepEqual([v.total, v.read, v.complete, v.stop], [2, 2, true, 'total-reached']);
    assert.deepEqual(v.dictionaries.statuses.map((s) => s.code), [0, 2, 1, -1]);
    assert.equal(v.dictionaries.reasons[1].ids.length, 2);
    assert.deepEqual(v.checks.unreadAgainstRows, { platform: 1, rows: 1, agree: true });
    assert.deepEqual(v.withheld, ['displayEntity', 'modifyAdvice', 'modifyAdviceLink', 'richProcessId', 'violationDesc', 'violationEntityId']);
    const text = JSON.stringify(out.result);
    for (const secret of Object.values(MARK).filter((x) => x !== MARK.itemId)) assert.equal(text.includes(secret), false, secret);
    assert.equal(out.sensitive, false);
    assert.deepEqual([out.result.problems, out.result.complete], [[], true]);
});

test('--raw returns the rows as the platform sent them, marked sensitive and warned; the whitelist and the problems are still computed', async () => {
    const { out, h } = await runWith({ view: 'violations', raw: true }, { violations: [violation()] });
    assert.equal(out.sensitive, true);
    assert.equal(out.result.violations.rows[0].displayEntity.displayName, MARK.objectName);
    assert.equal(out.result.violations.rows[0].violationDesc, MARK.desc);
    assert.equal('withheld' in out.result.violations, false);
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
    // nothing sensitive when nothing came back
    const empty = await runWith({ view: 'violations', raw: true }, {});
    assert.equal(empty.out.sensitive, false);
    assert.deepEqual(empty.out.result.violations.rows, []);
    assert.equal(empty.h.notes.some((n) => /\[RAW\]/.test(n)), false);
});

test('each filter of the list goes out under the page\'s key and is held to the rows; a row that does not satisfy it means the platform did not apply it', async () => {
    const rows = [
        violation({ violationId: '9000000000000000001' }),
        violation({ violationId: '9000000000000000002', readMark: 1, severePunishmentFlag: true, correctableFlag: true, violationStatusInfo: { violationStatus: 2, displayName: '处罚中' },
            violationEntityType: { type: 1, displayName: '商品' }, violationEntityId: MARK.itemId, violationTime: Date.parse('2026-10-02T12:00:00+08:00') }),
        violation({ violationId: '9000000000000000003', violationTime: Date.parse('2026-10-03T23:59:59.999+08:00'), violationStatusInfo: { violationStatus: 0, displayName: '待处罚' } }),
    ];
    const cases = [
        [{ unread: true }, { readMark: 0 }, ['9000000000000000001', '9000000000000000003'], 'unread'],
        [{ status: ['2'] }, { violationStatus: [2] }, ['9000000000000000002'], 'status'],
        [{ status: ['处罚中', '待处罚'] }, { violationStatus: [2, 0] }, ['9000000000000000002', '9000000000000000003'], 'status'],
        [{ 'entity-type': ['1'] }, { violationEntityTypes: [1] }, ['9000000000000000002'], 'entity-type'],
        [{ 'entity-type': ['商品,账号'] }, { violationEntityTypes: [1, 2] }, ['9000000000000000001', '9000000000000000002', '9000000000000000003'], 'entity-type'],
        [{ severe: true }, { severePunishmentFlag: true }, ['9000000000000000002'], 'severe'],
        [{ correctable: true }, { correctableFlag: true }, ['9000000000000000002'], 'correctable'],
        [{ from: '2026-10-02', to: '2026-10-03' }, { violationStartTime: Date.parse('2026-10-02T00:00:00+08:00'), violationEndTime: Date.parse('2026-10-03T23:59:59.999+08:00') }, ['9000000000000000002', '9000000000000000003'], 'window'],
    ];
    for (const [opts, body, ids, filter] of cases) {
        const { out, h } = await runWith({ view: 'violations', ...opts }, { violations: rows });
        const sent = JSON.parse(h.seen.at(-1).rawBody);
        for (const [k, v] of Object.entries(body)) assert.deepEqual(sent[k], v, `${JSON.stringify(opts)} ${k}`);
        assert.deepEqual(out.result.violations.rows.map((r) => r.violationId), ids, JSON.stringify(opts));
        const e = out.result.violations.filtersChecked.find((x) => x.filter === filter);
        assert.deepEqual([e.verdict, e.rows_checked], ['verified', ids.length], JSON.stringify(opts));
        assert.equal(out.result.violations.counts.total, null, 'the unfiltered total was not read');
    }
    // the platform ignored the filter: a row outside it is a changed answer, not a smaller list
    for (const [opts, re] of [[{ unread: true }, /readMark 0/], [{ status: ['0'] }, /处罚状态 in 0/], [{ 'entity-type': ['1'] }, /违规对象 in 1/], [{ severe: true }, /severePunishmentFlag true/],
        [{ correctable: true }, /correctableFlag true/], [{ from: '2026-10-05' }, /a violation time within/]]) {
        await failsWith({ view: 'violations', ...opts }, { violations: rows, ignoreFilters: true }, (e) => mismatch(e) && re.test(e.hint + e.message));
    }
});

test('--unread and --pending hold the list total to the platform\'s own count for them; --pending has no row field to be held to and says so', async () => {
    const rows = [violation(), violation({ violationId: '9000000000000000002', readMark: 1, violationStatusInfo: { violationStatus: 0, displayName: '待处罚' } })];
    const u = await runWith({ view: 'violations', unread: true }, { violations: rows });
    const eu = u.out.result.violations.filtersChecked[0];
    assert.deepEqual(eu.totalCheck, { platformCount: 1, listTotal: 1, agree: true });
    const p = await runWith({ view: 'violations', pending: true }, { violations: rows });
    assert.deepEqual(JSON.parse(p.h.seen.at(-1).rawBody), { dataFlag: true, warnFlag: 0, pageNo: 1, pageSize: 10, filterStatus: 'COMPOSITE' });
    const ep = p.out.result.violations.filtersChecked[0];
    assert.deepEqual([ep.filter, ep.verdict, ep.rows_checked], ['pending', 'unverified', 0]);
    assert.ok(ep.unverifiable.some((x) => x.reason === 'no_row_check'));
    assert.deepEqual(ep.totalCheck, { platformCount: 1, listTotal: 1, agree: true });
    // a total that is not the platform's own count is a problem
    const bad = await runWith({ view: 'violations', unread: true }, { violations: rows, listCountSeq: [1, 0, 5] });
    assert.ok(bad.out.result.problems.some((x) => /--unread: the list total \(5\) is not the platform's own count \(1\)/.test(x)));
    assert.equal(bad.out.result.complete, false);
    // a filter combined with others has no count of its own to be held to
    const both = await runWith({ view: 'violations', unread: true, severe: true }, { violations: [] });
    assert.equal('totalCheck' in both.out.result.violations.filtersChecked[0], false);
    // and with no rows nothing is verified
    assert.equal(both.out.result.violations.filtersChecked[0].verdict, 'unverified');
});

test('--status and --entity-type are checked against the platform\'s own dictionaries before the list is asked; an unknown value is refused (it would answer ok and empty)', async () => {
    for (const [opts, re] of [[{ status: ['9'] }, /--status "9" is not one the platform lists/], [{ status: ['处罚'] }, /--status "处罚"/], [{ 'entity-type': ['5'] }, /--entity-type "5"/],
        [{ 'entity-type': ['999'] }, /--entity-type "999"/], [{ 'entity-type': ['全部'] }, /--entity-type "全部"/], [{ status: ['0', 'x'] }, /--status "x"/]]) {
        const h = await failsWith({ view: 'violations', ...opts }, {}, (e) => usage(e) && re.test(e.message));
        assert.deepEqual(paths(h), ['GET violation/status_enum', 'GET violation/entity_enum', 'POST ark/violation/user_tag'], 'only the dictionaries were read');
    }
    const ok1 = await runWith({ view: 'violations', status: ['-1', '已取消'] }, {});
    assert.deepEqual(JSON.parse(ok1.h.seen.at(-1).rawBody).violationStatus, [-1], 'a code and the name of the same status are one status');
});

test('usage errors are refused before anything is sent', async () => {
    const cases = [
        { view: 'nope' }, { view: 'health', unread: true }, { view: 'reports', severe: true }, { view: 'feedback', status: ['0'] }, { view: 'violations', pending: true, unread: true },
        { view: 'violations', pending: true, status: ['0'] }, { view: 'violations', pending: true, from: '2026-10-01' }, { view: 'violations', from: '2026-02-30' }, { view: 'violations', to: 'x' },
        { view: 'violations', from: '2026-10-05', to: '2026-10-01' }, { view: 'violations', status: [] }, { view: 'violations', 'entity-type': [] },
        { view: 'health', blocklist: true }, { view: 'violations', blocklist: true }, { view: 'reports', window: '1' }, { view: 'feedback', window: '3' }, { view: 'feedback', window: 'both' },
        { view: 'health', window: 'all' }, { 'page-size': '0' }, { 'page-size': '101' }, { pages: '0' }, { all: true, pages: '2' }, { view: 'health', from: '2026-10-01' }, { view: 'feedback', correctable: true },
    ];
    for (const opts of cases) {
        const h = await failsWith(opts, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
    // and the same view with the same option is fine where it belongs
    for (const [view, opts] of [['all', { unread: true }], ['violations', { from: '2026-10-01', to: '2026-10-01' }], ['all', { blocklist: true }], ['reports', { blocklist: true }], ['all', { window: '2' }], ['feedback', { window: 'all' }]]) {
        const { out } = await runWith({ view, ...opts }, {});
        assert.equal(out.result.view, view);
    }
});

test('--view reports: the scenes, the list as the page loads it (all statuses, all reasons), --blocklist adds the third tab; the rows are never shown, only counted and their keys named', async () => {
    const { out, h } = await runWith({ view: 'reports', blocklist: true }, {
        reports: [{ complaintId: 11, targetIds: ['CONSUMER-ID-ZZZ'], scene: '异常下单', status: 0 }],
        blocked: [{ nickname: 'NICK-ZZZ', userId: 'USER-ID-ZZZ', blockTime: 1 }, { nickname: 'NICK2-ZZZ', userId: 'USER-ID2-ZZZ', blockTime: 2 }],
    });
    assert.deepEqual(wire(h), [
        'POST gov/complaint/scene {}',
        'POST gov/complaint/query_list {"status":-1,"complaintTag":" ","pageSize":10,"pageNo":1}',
        'GET solution/block_user/query_list?userId=&pageNo=1&pageSize=10',
    ]);
    assert.equal(decodeXsCommon(h.seen[2].headers['x-s-common']).x3, 'themisark', 'the block-list GET is signed as themisark although its prefix is not in the path table');
    const r = out.result.reports;
    assert.deepEqual(r.scenes.map((s) => [s.scene, s.dailyLimitReached]), [['异常下单', false], ['异常售后', true], ['异常会话', false]]);
    assert.deepEqual([r.list.total, r.list.read, r.list.complete, r.list.rowKeys], [1, 1, true, ['complaintId', 'scene', 'status', 'targetIds']]);
    assert.deepEqual([r.blocklist.total, r.blocklist.read, r.blocklist.rowKeys], [2, 2, ['blockTime', 'nickname', 'userId']]);
    const text = JSON.stringify(out.result);
    for (const secret of ['CONSUMER-ID-ZZZ', 'NICK-ZZZ', 'USER-ID-ZZZ']) assert.equal(text.includes(secret), false, secret);
    assert.equal('rows' in r.list, false);
    assert.equal(out.sensitive, false);
    assert.ok(out.result.notes.some((n) => /reports were read/.test(n)) && out.result.notes.some((n) => /blocked users were read/.test(n)));
    const raw = await runWith({ view: 'reports', blocklist: true, raw: true }, { reports: [{ complaintId: 11, targetIds: ['CONSUMER-ID-ZZZ'] }], blocked: [{ nickname: 'NICK-ZZZ' }] });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.out.result.reports.list.rows[0].targetIds[0], 'CONSUMER-ID-ZZZ');
    assert.equal(raw.out.result.reports.blocklist.rows[0].nickname, 'NICK-ZZZ');
    // without --blocklist the third request is not sent
    const two = await runWith({ view: 'reports' }, {});
    assert.deepEqual(paths(two.h), ['POST gov/complaint/scene', 'POST gov/complaint/query_list']);
    assert.equal('blocklist' in two.out.result.reports, false);
});

test('--view feedback: the version, then each window\'s overview, improvement overview and the two item lists, then the reward items (page_index from 0)', async () => {
    const { out, h } = await runWith({ view: 'feedback' }, {});
    assert.deepEqual(wire(h), [
        'POST get/shop/score/version {}',
        'POST governance/memt/ship_overall_data {"timeWindowCode":1}',
        'POST governance/memt/ship_improve_overall {"timeWindowCode":1}',
        'POST governance/memt/ship_item_list {"timeWindowCode":1,"suggestType":1,"pageNo":1,"pageSize":10,"sort":1}',
        'POST governance/memt/ship_item_list {"timeWindowCode":1,"suggestType":2,"pageNo":1,"pageSize":10,"sort":1}',
        'POST governance/memt/ship_overall_data {"timeWindowCode":2}',
        'POST governance/memt/ship_improve_overall {"timeWindowCode":2}',
        'POST governance/memt/ship_item_list {"timeWindowCode":2,"suggestType":1,"pageNo":1,"pageSize":10,"sort":1}',
        'POST governance/memt/ship_item_list {"timeWindowCode":2,"suggestType":2,"pageNo":1,"pageSize":10,"sort":1}',
        'POST fulfilllment/encourage/listitem {"page_index":0,"page_size":10,"selected_date":"SEVEN_DAYS"}',
    ]);
    const f = out.result.feedback;
    assert.deepEqual(f.windows.map((w) => [w.window, w.label, w.overview.period]), [[1, '上一个自然周', { start: '2026-10-05', end: '2026-10-11' }], [2, '上上个自然周', { start: '2026-09-28', end: '2026-10-04' }]]);
    assert.equal(f.windowsAdjacent, true);
    assert.deepEqual([f.scoreVersion.sellerVersion, f.windows[0].overview.paidOrders, f.windows[1].overview.paidOrders], [3, 23, 23]);
    assert.deepEqual([f.rewardItems.total, f.rewardItems.allItemTotal, f.rewardItems.complete], [0, 500, true]);
    assert.equal(f.windows[0].improvement.statesItsWindow, false);
    assert.ok(out.result.notes.some((n) => /does not state the window it answers/.test(n)));
    assert.deepEqual([out.result.problems, out.result.complete], [[], true]);
    assert.match(f.units.rates, /fractions/);
    // one window
    const one = await runWith({ view: 'feedback', window: '2' }, {});
    assert.deepEqual(one.h.seen.slice(1, 5).map((r) => JSON.parse(r.rawBody).timeWindowCode), [2, 2, 2, 2]);
    assert.equal(one.out.result.feedback.windows.length, 1);
    assert.equal(one.out.result.feedback.windowsAdjacent, null);
    assert.equal(one.out.result.problems.length, 0, 'window 2 alone is held to its own week');
});

test('feedback: a window that is not the week asked, windows that are not adjacent, a card that is not its list, and a rate that is not the orders\' ratio are problems, not refusals', async () => {
    const wrong = await runWith({ view: 'feedback' }, { weeks: { 1: ['2026-10-12', '2026-10-18'] } });
    assert.ok(wrong.out.result.problems.some((p) => /window 1 is 2026-10-12\.\.2026-10-18/.test(p)));
    assert.ok(wrong.out.result.problems.some((p) => /not the week right before window 1/.test(p)));
    assert.equal(wrong.out.result.feedback.windowsAdjacent, false);
    assert.equal(wrong.out.result.complete, false);
    // a card above its list
    const card = await runWith({ view: 'feedback', window: '1' }, { improve: { 1: { mustItemCount: 3 } } });
    assert.ok(card.out.result.problems.some((p) => /window 1: 重点关注商品.*\(3 against 0\)/.test(p)));
    assert.deepEqual(card.out.result.feedback.windows[0].checks.cards.map((c) => c.agree), [false, true]);
    // the same card matched by the list
    const items = Array.from({ length: 3 }, (_, i) => ({ newItemId: `I${i}` }));
    const match = await runWith({ view: 'feedback', window: '1' }, { improve: { 1: { mustItemCount: 3, suggestItemCnt: 1 } }, shipItems: { '1|1': items, '1|2': [items[0]] } });
    assert.deepEqual(match.out.result.feedback.windows[0].checks.cards.map((c) => c.agree), [true, true]);
    assert.equal(match.out.result.problems.length, 0);
    assert.deepEqual(match.out.result.feedback.windows[0].items.must.rowKeys, ['newItemId']);
    assert.equal('rows' in match.out.result.feedback.windows[0].items.must, false);
    // a rate that is not the ratio
    const rate = await runWith({ view: 'feedback', window: '1' }, { overall: { 1: { shipPackageCount: 2, payPackageCount: 40, shipRate: 0.5 } } });
    assert.ok(rate.out.result.problems.some((p) => /shipRate 0\.5 is not 2 \/ 40/.test(p)));
});

test('feedback with --raw: the rows of the item lists and the reward items come back as sent, marked sensitive', async () => {
    const { out } = await runWith({ view: 'feedback', window: '1', raw: true }, {
        improve: { 1: { mustItemCount: 1 } }, shipItems: { '1|1': [{ newItemId: 'I1', newItemName: 'ITEM-TITLE-ZZZ' }] }, reward: [{ itemName: 'REWARD-TITLE-ZZZ' }],
    });
    assert.equal(out.sensitive, true);
    assert.equal(out.result.feedback.windows[0].items.must.rows[0].newItemName, 'ITEM-TITLE-ZZZ');
    assert.equal(out.result.feedback.rewardItems.rows[0].itemName, 'REWARD-TITLE-ZZZ');
    const quiet = await runWith({ view: 'feedback', window: '1' }, { improve: { 1: { mustItemCount: 1 } }, shipItems: { '1|1': [{ newItemId: 'I1', newItemName: 'ITEM-TITLE-ZZZ' }] }, reward: [{ itemName: 'REWARD-TITLE-ZZZ' }] });
    const text = JSON.stringify(quiet.out.result);
    assert.equal(text.includes('ITEM-TITLE-ZZZ') || text.includes('REWARD-TITLE-ZZZ'), false);
    assert.equal(quiet.out.sensitive, false);
    assert.ok(quiet.out.result.notes.some((n) => /reward items were read/.test(n)));
});

test('paging: --all reads every page of a list by its own total; the reward items count their pages from 0; a short read says it is not complete', async () => {
    const many = Array.from({ length: 5 }, (_, i) => violation({ violationId: `90000000000000000${10 + i}` }));
    const all = await runWith({ view: 'violations', 'page-size': '2', all: true }, { violations: many });
    assert.deepEqual([all.out.result.violations.total, all.out.result.violations.read, all.out.result.violations.pages, all.out.result.violations.complete], [5, 5, 3, true]);
    assert.deepEqual(all.h.seen.slice(5).map((r) => JSON.parse(r.rawBody).pageNo), [1, 2, 3]);
    const one = await runWith({ view: 'violations', 'page-size': '2' }, { violations: many });
    assert.deepEqual([one.out.result.violations.read, one.out.result.violations.complete, one.out.result.violations.stop], [2, false, 'page-cap']);
    assert.equal(one.out.result.complete, false);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
    const reward = Array.from({ length: 5 }, (_, i) => ({ itemId: `R${i}` }));
    const rw = await runWith({ view: 'feedback', window: '1', 'page-size': '2', all: true }, { reward });
    assert.deepEqual(rw.h.seen.filter((r) => r.path === 'fulfilllment/encourage/listitem').map((r) => JSON.parse(r.rawBody).page_index), [0, 1, 2]);
    assert.deepEqual([rw.out.result.feedback.rewardItems.total, rw.out.result.feedback.rewardItems.read, rw.out.result.feedback.rewardItems.complete], [5, 5, true]);
    // the risk list is asked at 100 a page whatever --page-size says
    const risk = await runWith({ view: 'health', 'page-size': '5' }, {});
    assert.equal(JSON.parse(risk.h.seen.find((r) => r.path === 'ark/violation/risk/list').rawBody).pageSize, 100);
});

test('a missing list or total is a changed answer, never "none"; a platform "no" in an inner result is reported', async () => {
    await failsWith({ view: 'violations' }, { noDtos: true }, (e) => mismatch(e) && /dtos/.test(e.message));
    await failsWith({ view: 'violations' }, { noCounts: true }, (e) => mismatch(e) && /counts/.test(e.message));
    await failsWith({ view: 'reports' }, { noReportList: true }, (e) => mismatch(e) && /dtos/.test(e.message));
    await failsWith({ view: 'feedback' }, { noItemList: true }, (e) => mismatch(e) && /itemList/.test(e.message));
    await failsWith({ view: 'violations' }, { statuses: [{ violationStatus: 1 }] }, mismatch);
    await failsWith({ view: 'health' }, { health: { healthStatus: 'ok' } }, mismatch);
    const h = harness((r) => (r.path === 'governance/memt/health/check_detail' ? ok({ result: { success: false, code: 500 }, healthDetail: HEALTH_OK }) : platform()(r)));
    await assert.rejects(() => shopHealth.run({ view: 'health' }, h.ctx), (e) => e.code === 'PLATFORM_ERROR');
});

test('risk lists read in full when they are long (the page asks 100 and does not page): the count above the page is paged by --all, and a short read is flagged', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => violation({ violationId: `90000000000000001${i}`, violationStatusInfo: { violationStatus: 2, displayName: '处罚中' } }));
    const { out } = await runWith({ view: 'health' }, { risk_rows: rows });
    assert.deepEqual([out.result.health.risk.violationRisk.total, out.result.health.risk.violationRisk.read], [3, 3]);
    assert.equal(out.result.health.risk.summary.tabs.violation, 3);
});

test('a problem makes the result not complete, and a clean one is complete', async () => {
    const { out } = await runWith({ view: 'violations' }, { violations: [violation()] });
    assert.deepEqual([out.result.problems, out.result.complete], [[], true]);
    const bad = await runWith({ view: 'violations' }, { violations: [violation({ canAppeal: 'yes' })] });
    assert.equal(bad.out.result.complete, false);
    assert.match(bad.out.result.problems.join('\n'), /canAppeal/);
});

// ════════ over HTTP on a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-shop-health-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('shop-health runs over HTTP on a session file without touching the browser: signed by this process as themisark, the session\'s cookie sent, 401 is a lost login (77)', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const handler = platform();
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, now: () => NOW, note() {}, httpSend: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, rawBody: r.body ?? null, headers: r.headers };
            sent.push(entry);
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        } };
        const file = sessionFile(GOOD);
        const res = await shopHealth.run({ view: 'all', blocklist: true, transport: 'http', 'session-file': file }, ctx);
        assert.equal(res.result.complete, true);
        assert.equal(sent.length, 9 + 6 + 3 + 10);
        for (const r of sent) {
            assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t'], `${r.path}: md5 apps are signed by this process`);
            assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'themisark', r.path);
            assert.ok(r.headers.cookie.includes('a1=A1VALUE0123456789abc'));
        }
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, now: () => NOW, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        await assert.rejects(() => shopHealth.run({ view: 'reports', transport: 'http', 'session-file': file }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser, and the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['shop-health', '--view', 'nope'], ['shop-health', '--view', 'health', '--unread'], ['shop-health', '--pending', '--severe'], ['shop-health', '--window', '3'],
            ['shop-health', '--from', '2026-13-01'], ['shop-health', '--blocklist', '--view', 'feedback']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /shop-health +店铺体检/);
        const h = await cli(['shop-health', '--help'], {});
        assert.equal(h.code, 0);
        assert.match(h.stdout, /read only/);
    } finally { await chrome.close(); }
});

// ════════ what this command must never do ════════

test('shop-health builds no write: no mark-read, appeal, rectification, report, un-block or export — the source names none, and their calls are not reads', () => {
    for (const f of ['../src/ark/shop-health.mjs', '../src/commands/shop-health.mjs']) {
        const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
        for (const forbidden of [/read_mark/, /violation\/appeal/, /violation\/punish/, /batch_appeal/, /record\/advice/, /complaint\/submit/, /block_user\/cancel/, /long_task/, /order\/appeal/, /risk\/advice\/detail/,
            /callPlatform\(/, /writePlatform\(/, /\.request\(/, /probeRead\(/, /decrypt/, /plaintext/]) assert.equal(forbidden.test(src), false, `${f} mentions ${forbidden}`);
        assert.equal(/method: 'PUT'|method: 'DELETE'|method: 'PATCH'/.test(src), false, f);
    }
});

// ════════ edges found by the mutation check ════════

test('health: a non-empty controlled-flow negative-feedback list is DANGER and a rectify-only one WARNING (the page\'s banner), for the quality and the logistics lists alike', async () => {
    const row = { itemId: 'I1' };
    const banner = async (cfg) => (await runWith({ view: 'health' }, cfg)).out.result.health.risk.summary.banner;
    assert.equal(await banner({ itemBadcases: { 1: [row] } }), 'DANGER_RISK');
    assert.equal(await banner({ logisticsBadcases: { 1: [row] } }), 'DANGER_RISK');
    assert.equal(await banner({ itemBadcases: { 0: [row] } }), 'WARNING_RISK');
    assert.equal(await banner({ logisticsBadcases: { 0: [row] } }), 'WARNING_RISK');
    assert.equal(await banner({}), 'NO_RISK');
});

test('health: the note that negative-feedback rows are not shown exists when rows were read without --raw, and neither with no rows nor with --raw; a count above the rows read is said and only then', async () => {
    const row = { itemId: 'I1' };
    const has = (r, re) => r.out.result.notes.some((n) => re.test(n));
    assert.equal(has(await runWith({ view: 'health' }, { itemBadcases: { 1: [row] } }), /negative-feedback rows were read/), true);
    assert.equal(has(await runWith({ view: 'health' }, {}), /negative-feedback rows were read/), false);
    assert.equal(has(await runWith({ view: 'health', raw: true }, { itemBadcases: { 1: [row] } }), /negative-feedback rows were read/), false);
    assert.equal(has(await runWith({ view: 'health' }, { itemBadcases: { 1: [row] }, badcaseCount: 25 }), /has 25 entries and the page reads its first 1 only/), true);
    assert.equal(has(await runWith({ view: 'health' }, { itemBadcases: { 1: [row] } }), /page reads its first/), false);
});

test('reports: the notes that rows were read appear for one row and not for none, and not with --raw; with one blocked user and one report they still appear', async () => {
    const has = (r, re) => r.out.result.notes.some((n) => re.test(n));
    const none = await runWith({ view: 'reports', blocklist: true }, {});
    assert.equal(has(none, /reports were read/) || has(none, /blocked users were read/), false);
    const one = await runWith({ view: 'reports', blocklist: true }, { reports: [{ complaintId: 1 }], blocked: [{ userId: 'U1' }] });
    assert.equal(has(one, /reports were read/) && has(one, /blocked users were read/), true);
    const raw = await runWith({ view: 'reports', blocklist: true, raw: true }, { reports: [{ complaintId: 1 }], blocked: [{ userId: 'U1' }] });
    assert.equal(has(raw, /reports were read/) || has(raw, /blocked users were read/), false);
});

test('feedback: the reward-items and item-list notes appear for one row and not for none, and not with --raw', async () => {
    const has = (r, re) => r.out.result.notes.some((n) => re.test(n));
    const none = await runWith({ view: 'feedback', window: '1' }, {});
    assert.equal(has(none, /rows were read but their shape has never been seen/) || has(none, /reward items were read/), false);
    const one = await runWith({ view: 'feedback', window: '1' }, { improve: { 1: { mustItemCount: 1 } }, shipItems: { '1|1': [{ newItemId: 'I1' }] }, reward: [{ itemName: 'R1' }] });
    assert.equal(has(one, /rows were read but their shape has never been seen/), true);
    assert.equal(has(one, /reward items were read/), true);
    const raw = await runWith({ view: 'feedback', window: '1', raw: true }, { improve: { 1: { mustItemCount: 1 } }, shipItems: { '1|1': [{ newItemId: 'I1' }] }, reward: [{ itemName: 'R1' }] });
    assert.equal(has(raw, /rows were read but their shape has never been seen/) || has(raw, /reward items were read/), false);
});

test('--window 2 sends timeWindowCode 2 everywhere (the code of the week before last), and an unknown code is not the window\'s', async () => {
    const { h } = await runWith({ view: 'feedback', window: '2' }, {});
    const codes = h.seen.filter((r) => /ship_(overall_data|improve_overall|item_list)/.test(r.path)).map((r) => JSON.parse(r.rawBody).timeWindowCode);
    assert.deepEqual(codes, [2, 2, 2, 2]);
    assert.equal(S.WINDOWS[2].code, 2);
    assert.equal(S.WINDOWS[1].code, 1);
});

test('violations: --from alone and --to alone are each a window filter, held to the rows and named in the result; both together are one filter', async () => {
    const at = (iso) => new Date(`${iso}T12:00:00+08:00`).getTime();
    const rows = [violation({ violationId: '9000000000000000001', violationTime: at('2026-10-05') }), violation({ violationId: '9000000000000000002', violationTime: at('2026-10-10') })];
    const from = await runWith({ view: 'violations', from: '2026-10-08' }, { violations: rows });
    assert.deepEqual(from.out.result.violations.filtersChecked.map((f) => f.filter), ['window']);
    assert.deepEqual([from.out.result.violations.window.startMs !== null, from.out.result.violations.window.endMs], [true, null]);
    const to = await runWith({ view: 'violations', to: '2026-10-08' }, { violations: rows });
    assert.deepEqual(to.out.result.violations.filtersChecked.map((f) => f.filter), ['window']);
    assert.deepEqual([to.out.result.violations.window.startMs, to.out.result.violations.window.endMs !== null], [null, true]);
    const both = await runWith({ view: 'violations', from: '2026-10-01', to: '2026-10-08' }, { violations: rows });
    assert.deepEqual(both.out.result.violations.filtersChecked.map((f) => f.filter), ['window']);
    assert.equal(both.out.result.violations.window.startMs !== null && both.out.result.violations.window.endMs !== null, true);
});

test('an unknown --status or --entity-type names the values the platform lists (the dictionary minus what is excluded: 999 全部 is no filter)', async () => {
    await failsWith({ view: 'violations', status: ['99'] }, {}, (e) => usage(e) && /--status "99" is not one the platform lists \(.*0 待处罚.*\)/.test(e.message));
    await failsWith({ view: 'violations', 'entity-type': ['999'] }, {}, (e) => usage(e) && /--entity-type "999" is not one the platform lists \(.*0 店铺/.test(e.message) && !/999 全部/.test(e.message));
});

test('readHealthDetail: one severe violation reported with the flag false is still a problem (the page shows 0)', () => {
    const r = S.readHealthDetail({ result: { success: true, code: 200 }, healthDetail: { healthStatus: 0, hasHighRiskViolation: false, highRiskViolationCnt: 1, hasHighRiskWarning: false, highRiskWarningCnt: 0 } });
    assert.ok(r.problems.some((p) => /hasHighRiskViolation is false but highRiskViolationCnt is 1/.test(p)));
});

test('health: the risk list names what it withheld, and says nothing of it when --raw returns the rows whole', async () => {
    const rows = [violation({ violationId: '9000000000000000003' })];
    const quiet = await runWith({ view: 'health' }, { risk_rows: rows });
    assert.ok(quiet.out.result.health.risk.violationRisk.withheld.length > 0);
    const raw = await runWith({ view: 'health', raw: true }, { risk_rows: rows });
    assert.equal('withheld' in raw.out.result.health.risk.violationRisk, false);
});

test('violations: the platform\'s unread count is compared with the list total only when --unread is the one filter; a window beside it (either end) makes the two incomparable', async () => {
    const at = (iso) => new Date(`${iso}T12:00:00+08:00`).getTime();
    const rows = [violation({ violationId: '9000000000000000001', violationTime: at('2026-10-05') }), violation({ violationId: '9000000000000000002', violationTime: at('2026-10-10') })];
    const unreadEntry = (r) => r.out.result.violations.filtersChecked.find((f) => f.filter === 'unread');
    assert.ok('totalCheck' in unreadEntry(await runWith({ view: 'violations', unread: true }, { violations: rows })));
    assert.equal('totalCheck' in unreadEntry(await runWith({ view: 'violations', unread: true, from: '2026-10-01' }, { violations: rows })), false);
    assert.equal('totalCheck' in unreadEntry(await runWith({ view: 'violations', unread: true, to: '2026-10-31' }, { violations: rows })), false);
});

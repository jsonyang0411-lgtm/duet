import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as videoRemove from '../src/commands/qianchuan/plan-live-video-remove.mjs';
import {
    DELETE_NOTICE_PATH, MATERIAL_LIST_PAGE_SIZE, MATERIAL_LIST_PATH, MATERIAL_OPTIONAL_PATH, SEND_OPT_LOG_PATH, SET_OPT_PATH,
    deleteNoticeBody, optLogBody, parsePlayInfo, removeBody,
} from '../src/commands/qianchuan/plan-live-video-remove.mjs';
import { USAGE_PATH, VIDEOS_PATH } from '../src/commands/qianchuan/plan-live-video-add.mjs';
import { DETAIL_PATH, assertSignedPost, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

// 离线验证 `qianchuan plan-live-video-remove`：以 2026-12-03 真实抓包三步结构（delete_notice → send-opt-log → set-opt）构建假平台。
// 全部计划 ID、素材 ID、视频 ID、抖音号、名称均为编造样例。

const LIVE = '1000000000000000301';
const OTHER_PLAN = '1000000000000000399';
const PRODUCT = '1000000000000000302';
const UID = '3500000000000000011';
// 刻意选用 19 位且末三位非 0 的整数（超出 Number.MAX_SAFE_INTEGER），验证 raw JSON 文本解析不会丢失精度。
const ITEM_1 = '7700000000000000123';
const ITEM_2 = '7700000000000000456';
const ITEM_OLD = '7700000000000000789';
const LEGO_1 = '7800000000000000101';
const LEGO_2 = '7800000000000000102';
const LEGO_OLD = '7800000000000000199';
const VID_1 = 'v0200fg10000madeup0101';
const VID_2 = 'v0200fg10000madeup0102';
const VID_OLD = 'v0200fg10000madeup0199';

function planVideoRow({ legoMid, itemId, videoId, title = '测试短视频', videoSelectedType = '2', rawPlayInfo = null }) {
    // 在真实接口中 AwemeItemId 是无引号的 19 位 JSON 数字
    const playInfo = rawPlayInfo ?? `{"Title":${JSON.stringify(title)},"VideoId":${JSON.stringify(videoId)},"AwemeItemId":${itemId}}`;
    return {
        dimensions: {
            materialId: { value: legoMid },
            roi2MaterialStatus: { value: '1' },
            ...(videoSelectedType === null ? {} : { roi2MaterialVideoType: { value: videoSelectedType } }),
            roi2MaterialVideoName: { value: title },
            roi2MaterialVideoPlayInfo: { value: playInfo },
        },
    };
}

function pickerVideo({ itemId, videoId, title = '测试短视频' }) {
    return { itemId, videoId, title, authorUid: UID, width: 1080, height: 1920 };
}

function fresh(over = {}) {
    return {
        plans: {
            [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: '50000000' }),
            [PRODUCT]: plan({ name: '测试商品计划', marGoal: 1 }),
        },
        bound: { [LIVE]: UID },
        planPages: [[planVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, title: '测试视频一' })]],
        pickerPages: [[pickerVideo({ itemId: ITEM_1, videoId: VID_1, title: '测试视频一' }), pickerVideo({ itemId: ITEM_2, videoId: VID_2, title: '测试视频二' })]],
        inUse: new Set([VID_1]),
        auditMap: { [LEGO_1]: { materialAuditStatus: 1 }, [LEGO_OLD]: { materialAuditStatus: 1 } },
        noticeCode: '0',
        noticeAid: LIVE,
        logWrite: 'ok',
        delWrite: 'ok',
        order: [],
        noticeBodies: [],
        logBodies: [],
        delBodies: [],
        ...over,
    };
}

const ok = (data = {}) => ({ status_code: 0, message: 'success', data });

function platform(state) {
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const out = detailOf(id, state.plans[id]);
            out.data.adDetailInfo.adlabScene = 0;
            if (state.bound[id]) out.data.boundUser = [{ id: state.bound[id], name: '测试号' }];
            return out;
        }
        if (p === MATERIAL_LIST_PATH) {
            state.order.push(p);
            const offset = body?.PageParams?.Offset ?? 0;
            const limit = body?.PageParams?.Limit ?? MATERIAL_LIST_PAGE_SIZE;
            const pageIdx = Math.floor(offset / limit);
            const rows = state.planPages[pageIdx] ?? [];
            return ok({ statsData: { rows } });
        }
        if (p === VIDEOS_PATH) {
            state.order.push(p);
            const cursor = url.searchParams.get('cursor');
            const i = cursor === '' || cursor === null ? 0 : Number(cursor);
            const page = state.pickerPages[i] ?? [];
            return ok({ hasMore: i + 1 < state.pickerPages.length, cursor: String(i + 1), videoList: structuredClone(page) });
        }
        if (p === USAGE_PATH) {
            state.order.push(p);
            const ids = (url.searchParams.get('materialObjectIds') ?? '').split(',').filter(Boolean);
            // afterDelete：set-opt 应答之后的占用读回，一次读一项——'silent'（应答里没有该视频的键）或 'old'（仍是写前状态）；用完后如实回答。
            if (state.delBodies.length > 0 && state.afterDelete?.length) {
                const say = state.afterDelete.shift();
                return ok({ inUseMaterialMap: say === 'silent' ? {} : Object.fromEntries(ids.map((v) => [v, true])) });
            }
            if (state.delBodies.length === 0 && state.silentBefore) return ok({ inUseMaterialMap: {} });
            return ok({ inUseMaterialMap: Object.fromEntries(ids.map((v) => [v, state.inUse.has(v)])) });
        }
        if (p === MATERIAL_OPTIONAL_PATH) {
            state.order.push(p);
            return ok({ materialInfoMap: structuredClone(state.auditMap) });
        }
        if (p === DELETE_NOTICE_PATH) {
            state.order.push(p);
            state.noticeBodies.push(body);
            const legoMid = body.legoMidList[0];
            const vid = legoMid === LEGO_OLD ? VID_OLD : VID_1;
            const item = legoMid === LEGO_OLD ? ITEM_OLD : ITEM_1;
            return ok({
                uniPormMaterialDeleteNoticeInfos: {
                    [state.noticeCode]: [{
                        materialId: legoMid,
                        aggregateAid: state.noticeAid,
                        videoMaterial: { awemeItemId: item, videoId: vid, title: '测试视频一' },
                    }],
                },
            });
        }
        if (p === SEND_OPT_LOG_PATH) {
            state.order.push(p);
            state.logBodies.push(body);
            if (state.logWrite === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.logWrite === 'refuse') return { status_code: 40001, message: `日志写入被拒 ${SHOP}` };
            if (state.logWrite === 'lost') throw lostConnection();
            return { status_code: 0, message: '', data: {} };
        }
        if (p === SET_OPT_PATH) {
            state.order.push(p);
            state.delBodies.push(body);
            if (state.delWrite === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.delWrite === 'refuse') return { status_code: 40002, message: `删除素材失败 ${SHOP}` };
            if (state.delWrite !== 'ignored') for (const v of body.params.Vids) state.inUse.delete(v);
            if (state.delWrite === 'lost') throw lostConnection();
            return ok({});
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

async function go(argv, state, { expectMade = 1 } = {}) {
    const factory = pageFactory(platform(state));
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(videoRemove), 'plan-live-video-remove', factory, {});
    assert.equal(w.unclosed(), 0, `transport unclosed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}

const writesOf = (r, path) => r.factory.sent.filter((s) => s.path === path);
const allWrites = (r) => r.factory.sent.filter((s) => s.path === SEND_OPT_LOG_PATH || s.path === SET_OPT_PATH);
const ARGS_ITEM = ['--id', LIVE, '--item', ITEM_1];
const ARGS_LEGO = ['--id', LIVE, '--lego-mid', LEGO_1];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

test('help 首行、三步路径、参数与四级可用性声明符合规范', () => {
    const { help } = videoRemove;
    assert.match(help.split('\n')[0], /^dy qianchuan plan-live-video-remove — .+\(WRITE: a preview unless --execute\)$/);
    for (const p of [DELETE_NOTICE_PATH, SEND_OPT_LOG_PATH, SET_OPT_PATH]) assert.ok(help.includes(p), p);
    for (const f of ['--id', '--item', '--lego-mid', '--max-pages', '--execute', '--out', '--aavid', '--expect-shop-id']) assert.ok(help.includes(f), f);
    assert.match(help, /Evidence grade A/);
    assert.match(help, /\(3\) real execution authorized: NO; \(4\) really run and read back by this command: NO/);
    assert.equal('fields' in videoRemove.options, false);
    assert.equal('format' in videoRemove.options, false);
});

test('纯函数与抓包保真：parsePlayInfo 保留 19 位 AwemeItemId 精确精度；三步请求体逐字节匹配抓包键序', () => {
    const rawText = `{"Title":"测试标题","VideoId":"${VID_1}","AwemeItemId":${ITEM_1}}`;
    assert.notEqual(String(JSON.parse(rawText).AwemeItemId), ITEM_1, 'JSON.parse 本身会舍入该 19 位整数');
    const parsed = parsePlayInfo(rawText, 'test');
    assert.deepEqual(parsed, { videoId: VID_1, awemeItemId: ITEM_1, title: '测试标题' });

    assert.equal(
        JSON.stringify(deleteNoticeBody({ awemeId: UID, legoMid: LEGO_1, smartBidType: 0 })),
        `{"objectID":"${UID}","objectType":1,"legoMidList":["${LEGO_1}"],"materialType":3,"smartBidType":0}`,
    );
    assert.equal(
        JSON.stringify(optLogBody({ planId: LIVE, legoMid: LEGO_1, auditStatus: 1, videoSelectedType: 2, awemeId: UID })),
        `{"AggregateAid":"${LIVE}","Entry":2,"MaterialLogInfos":[{"MaterialId":"${LEGO_1}","AuditStatus":1,"VideoSelectedType":2}],"ObjectId":"${UID}","ObjectType":1,"OptType":12}`,
    );
    assert.equal(
        JSON.stringify(removeBody({ planId: LIVE, videoId: VID_1, legoMid: LEGO_1 })),
        `{"optType":"delete","params":{"AdID":"${LIVE}","Vids":["${VID_1}"],"LegoMids":["${LEGO_1}"],"UseLegoMid":true}}`,
    );
});

test('参数校验在创建 transport 之前拦截并返回退出码 2', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE], /give --item <itemId> or --lego-mid/],
        [['--id', LIVE, '--item', ITEM_1, '--lego-mid', LEGO_1], /not both/],
        [['--id', LIVE, '--item', `${ITEM_1},${ITEM_2}`], /at most 1|one/i],
        [['--id', LIVE, '--lego-mid', 'abc'], /digits/i],
        [[...ARGS_ITEM, '--max-pages', '0'], /--max-pages must be a whole number from 1 to 99/],
        [[...ARGS_ITEM, '--transport', 'http'], /--transport http is not available for this write command/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('预览模式（--item 与 --lego-mid）：仅执行只读步骤含 delete_notice，零写入，输出完整三步预览与 A 级证据', async () => {
    for (const argv of [ARGS_ITEM, ARGS_LEGO]) {
        const state = fresh();
        const r = await go(argv, state);
        assert.equal(r.code, 0, r.err);
        assert.equal(allWrites(r).length, 0, 'preview must send zero writes');
        assert.deepEqual(state.order, [MATERIAL_LIST_PATH, USAGE_PATH, MATERIAL_OPTIONAL_PATH, DELETE_NOTICE_PATH]);
        const res = r.json();
        assert.equal(res.executed, false);
        assert.equal(res.platformWrites, 0);
        assert.equal(res.items[0].outcome, 'PREVIEW');
        assert.equal(res.items[0].currentValue, 'in the plan');
        assert.equal(res.items[0].desiredValue, 'not in the plan');
        assert.equal(res.steps.deleteNotice.path, DELETE_NOTICE_PATH);
        assert.deepEqual(res.steps.deleteNotice.codes, ['0']);
        assert.equal(res.steps.optLog.path, SEND_OPT_LOG_PATH);
        assert.equal(res.steps.delete.path, SET_OPT_PATH);
        assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire], ['A', true]);
        noSecrets(r);
    }
});

test('请求保真与真实删除（假平台）：严格串行 delete_notice → send-opt-log → set-opt，读回 false 判 VERIFIED_SUCCESS', async () => {
    for (const argv of [ARGS_ITEM, ARGS_LEGO]) {
        const state = fresh();
        const r = await go([...argv, ...EXEC], state);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(state.order, [
            MATERIAL_LIST_PATH, USAGE_PATH, MATERIAL_OPTIONAL_PATH, DELETE_NOTICE_PATH,
            SEND_OPT_LOG_PATH, SET_OPT_PATH, USAGE_PATH,
        ]);
        const [logReq] = writesOf(r, SEND_OPT_LOG_PATH);
        const [delReq] = writesOf(r, SET_OPT_PATH);
        assert.equal(writesOf(r, SEND_OPT_LOG_PATH).length, 1);
        assert.equal(writesOf(r, SET_OPT_PATH).length, 1);
        assertSignedPost(logReq);
        assertSignedPost(delReq);
        assert.equal(logReq.body, JSON.stringify(optLogBody({ planId: LIVE, legoMid: LEGO_1, auditStatus: 1, videoSelectedType: 2, awemeId: UID })));
        assert.equal(delReq.body, JSON.stringify(removeBody({ planId: LIVE, videoId: VID_1, legoMid: LEGO_1 })));

        const res = r.json();
        assert.equal(res.executed, true);
        assert.equal(res.platformWrites, 2);
        assert.equal(res.items.length, 2);
        assert.deepEqual(res.items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
        assert.equal(res.items[1].observedValue, 'not in the plan');
        assert.equal(res.readBack.inPlan, false);
        assert.equal(res.undo, `qianchuan plan-live-video-add --id ${LIVE} --item ${ITEM_1}`);
        noSecrets(r);
    }
});

test('翻页定位与通过抖音号视频列表 fallback 按 videoId 匹配', async () => {
    // 1. 目标在第 2 页
    const fullPage1 = Array.from({ length: MATERIAL_LIST_PAGE_SIZE }, (_, i) => planVideoRow({
        legoMid: String(7800000000000001000n + BigInt(i)),
        itemId: String(7700000000000001000n + BigInt(i)),
        videoId: `v0200fg10000fill${String(i).padStart(4, '0')}`,
    }));
    const page2 = [planVideoRow({ legoMid: LEGO_OLD, itemId: ITEM_OLD, videoId: VID_OLD, title: '老视频' })];
    const r1 = await go(['--id', LIVE, '--item', ITEM_OLD, '--execute'], fresh({ planPages: [fullPage1, page2], inUse: new Set([VID_OLD]) }));
    assert.equal(r1.code, 0, r1.err);
    assert.equal(r1.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r1.json().search.pages, 2);

    // 2. 素材列表行缺少 AwemeItemId 但带 VideoId：通过 findVideo 拿到 videoId 后二次匹配成功
    const rowNoItem = planVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, rawPlayInfo: `{"Title":"无itemId视频","VideoId":"${VID_1}"}` });
    const r2 = await go([...ARGS_ITEM, '--execute'], fresh({ planPages: [[rowNoItem]] }));
    assert.equal(r2.code, 0, r2.err);
    assert.equal(r2.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.equal(allWrites(r2).length, 2);
});

test('视频已不在计划中返回 NO_CHANGE_NEEDED 且零写入（涵盖 --item fallback 与 --lego-mid）', async () => {
    for (const extra of [[], ['--execute']]) {
        // --item 不在计划列表，经抖音号列表查 videoId 后 check-ad-material-usage 返回 false
        const r1 = await go(['--id', LIVE, '--item', ITEM_2, ...extra], fresh());
        assert.equal(r1.code, 0, r1.err);
        assert.equal(r1.json().items[0].outcome, 'NO_CHANGE_NEEDED');
        assert.equal(allWrites(r1).length, 0);

        // --lego-mid 在计划列表命中但 check-ad-material-usage 已返回 false
        const r2 = await go([...ARGS_LEGO, ...extra], fresh({ inUse: new Set() }));
        assert.equal(r2.code, 0, r2.err);
        assert.equal(r2.json().items[0].outcome, 'NO_CHANGE_NEEDED');
        assert.equal(allWrites(r2).length, 0);
    }
});

test('警告与拦截：非 0 noticeCode 给 warning 放行；aggregateAid 跨计划 / 缺字段 / 找不到 / 非直播计划均安全拦截零写入', async () => {
    // 非 "0" noticeCode（如 "1"）+ 缺 auditStatus / videoSelectedType：发出 warnings 但可执行
    const warnState = fresh({
        noticeCode: '1',
        auditMap: {},
        planPages: [[planVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, videoSelectedType: null })]],
    });
    const rw = await go([...ARGS_ITEM, '--execute'], warnState);
    assert.equal(rw.code, 0, rw.err);
    assert.equal(rw.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.ok(rw.json().warnings.some((w) => /notice code\(s\) 1/.test(w)));
    assert.ok(rw.json().warnings.some((w) => /materialAuditStatus/.test(w)));
    assert.ok(rw.json().warnings.some((w) => /roi2MaterialVideoType/.test(w)));

    // 各种 BLOCKED 场景，零写入
    const blockedCases = [
        [ARGS_ITEM, fresh({ noticeAid: OTHER_PLAN }), /not plan/],
        [ARGS_ITEM, fresh({ bound: {} }), /names no 抖音号/],
        [ARGS_ITEM, fresh({ plans: { [LIVE]: plan({ name: '已删计划', marGoal: 2, smartBidType: 0, adDeliveryType: 4 }) } }), /reads as deleted/],
        [['--id', LIVE, '--lego-mid', '7800000000000000999'], fresh(), /is not among the 1 video\(s\) read/],
        [ARGS_LEGO, fresh({ planPages: [[planVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, rawPlayInfo: '{"Title":"无vid"}' })]] }), /carries no videoId/],
    ];
    for (const [argv, st, pattern] of blockedCases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], st);
            assert.match(r.json().items[0].detail, pattern, `${argv.join(' ')} ${extra.join(' ')}`);
            assert.equal(r.json().items[0].outcome, extra.length ? 'FAILED' : 'PREVIEW');
            assert.equal(allWrites(r).length, 0);
        }
    }

    // 非直播（推商品）计划：NOT_MODELLED，非 0 退出且零写入
    const prod = await go(['--id', PRODUCT, '--item', ITEM_1, '--execute'], fresh());
    assert.notEqual(prod.code, 0);
    assert.equal(allWrites(prod).length, 0);
});

test('故障矩阵：send-opt-log 异常绝不发 set-opt；set-opt 被拒/忽略/断连/撞墙/身份不符严格按契约处理', async () => {
    // 1. send-opt-log 被拒 → FAILED，绝不发 set-opt
    const logRefuse = await go([...ARGS_ITEM, '--execute'], fresh({ logWrite: 'refuse' }));
    assert.equal(logRefuse.json().items[0].outcome, 'FAILED');
    assert.equal(writesOf(logRefuse, SEND_OPT_LOG_PATH).length, 1);
    assert.equal(writesOf(logRefuse, SET_OPT_PATH).length, 0);
    assert.equal(logRefuse.json().steps.delete.sent, false);
    noSecrets(logRefuse);

    // 2. send-opt-log 撞墙 429 → 退出码 76，绝不发 set-opt
    const logWall = await go([...ARGS_ITEM, '--execute'], fresh({ logWrite: 'wall' }));
    assert.equal(logWall.code, 76);
    assert.equal(writesOf(logWall, SET_OPT_PATH).length, 0);

    // 3. send-opt-log 断连 → 不确定，绝不发 set-opt
    const logLost = await go([...ARGS_ITEM, '--execute'], fresh({ logWrite: 'lost' }));
    assert.equal(writesOf(logLost, SEND_OPT_LOG_PATH).length, 1);
    assert.equal(writesOf(logLost, SET_OPT_PATH).length, 0);
    assert.equal(logLost.json().steps.delete.sent, false);

    // 4. set-opt 被拒 → FAILED，不等待
    const delRefuse = await go([...ARGS_ITEM, '--execute'], fresh({ delWrite: 'refuse' }));
    assert.equal(delRefuse.json().items[1].outcome, 'FAILED');
    assert.deepEqual(delRefuse.waits, []);
    assert.equal(writesOf(delRefuse, SET_OPT_PATH).length, 1);
    noSecrets(delRefuse);

    // 5. set-opt 被平台忽略 → 耐心读回 4 次（[2500, 4000, 6000]）后判 ACCEPTED_UNVERIFIED，不重试
    const delIgnored = await go([...ARGS_ITEM, '--execute'], fresh({ delWrite: 'ignored' }));
    assert.equal(delIgnored.json().items[1].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(delIgnored.waits, [2500, 4000, 6000]);
    assert.equal(writesOf(delIgnored, SET_OPT_PATH).length, 1);
    assert.equal(delIgnored.json().readBack.reads, 4);
    assert.match(delIgnored.json().next, /Nothing was retried/);

    // 6. set-opt 断连但平台实际删除成功 → 读回 false 判 OBSERVED_DESIRED_STATE
    const delLost = await go([...ARGS_ITEM, '--execute'], fresh({ delWrite: 'lost' }));
    assert.equal(delLost.json().items[1].outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(writesOf(delLost, SET_OPT_PATH).length, 1);

    // 7. set-opt 撞墙 429 → 退出码 76
    const delWall = await go([...ARGS_ITEM, '--execute'], fresh({ delWrite: 'wall' }));
    assert.equal(delWall.code, 76);

    // 8. 身份不符 → 退出码 79，零写入
    const wrongShop = await go([...ARGS_ITEM, '--execute', '--expect-shop-id', OTHER_SHOP], fresh());
    assert.equal(wrongShop.code, 79);
    assert.equal(allWrites(wrongShop).length, 0);
    noSecrets(wrongShop);
});

test('预览的 steps 不带明文的计划 ID 与抖音号 uid（写占位符）；--execute 发出的请求体不变', async () => {
    for (const argv of [ARGS_ITEM, ARGS_LEGO]) {
        const r = await go(argv, fresh());
        assert.equal(r.code, 0, r.err);
        assert.doesNotMatch(r.out + r.err, new RegExp(UID), '预览输出不含抖音号 uid');
        const { steps } = r.json();
        assert.match(steps.optLog.body.ObjectId, /^<.*>$/);
        assert.match(steps.optLog.body.AggregateAid, /^<.*>$/);
        assert.match(steps.delete.body.params.AdID, /^<.*>$/);
        assert.deepEqual(Object.keys(steps.optLog.body), ['AggregateAid', 'Entry', 'MaterialLogInfos', 'ObjectId', 'ObjectType', 'OptType']);
        assert.deepEqual([steps.optLog.body.Entry, steps.optLog.body.ObjectType, steps.optLog.body.OptType], [2, 1, 12]);
        assert.deepEqual([steps.delete.body.optType, steps.delete.body.params.UseLegoMid], ['delete', true]);
    }
    const state = fresh();
    const exec = await go([...ARGS_ITEM, ...EXEC], state);
    assert.equal(exec.code, 0, exec.err);
    assert.equal(state.logBodies[0].ObjectId, UID);
    assert.equal(state.logBodies[0].AggregateAid, LIVE);
    assert.equal(state.delBodies[0].params.AdID, LIVE);
    assert.doesNotMatch(exec.out + exec.err, new RegExp(UID));
});

test('写后读回还没说「不在计划里」（缺键，或仍是写前状态）时继续只读等待；set-opt 只发一次', async () => {
    // 写后第一次读回缺键 → 等 2.5 秒再读 → VERIFIED_SUCCESS
    const once = await go([...ARGS_ITEM, '--execute'], fresh({ afterDelete: ['silent'] }));
    assert.equal(once.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(once.waits, [2500]);
    assert.equal(once.json().readBack.reads, 2);
    assert.equal(writesOf(once, SET_OPT_PATH).length, 1);
    // 一直缺键 → 等满三次，ACCEPTED_UNVERIFIED，不重发
    const never = await go([...ARGS_ITEM, '--execute'], fresh({ afterDelete: ['silent', 'silent', 'silent', 'silent'] }));
    assert.equal(never.json().items[1].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(never.waits, [2500, 4000, 6000]);
    assert.equal(writesOf(never, SET_OPT_PATH).length, 1);
    assert.equal(writesOf(never, SEND_OPT_LOG_PATH).length, 1);
    // 写前读回缺键（unknown），写后第一次仍说在计划里（滞后）→ 也等
    const lag = await go([...ARGS_LEGO, '--execute'], fresh({ silentBefore: true, afterDelete: ['old'] }));
    assert.match(lag.json().items[1].currentValue, /^unknown/);
    assert.equal(lag.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(writesOf(lag, SET_OPT_PATH).length, 1);
});

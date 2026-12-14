import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditMaterials from '../src/commands/qianchuan/plan-edit-materials.mjs';
import { CARD_IN_PLAN, CARD_NOT_IN_PLAN, parseSetOptAnswer, shouldRouteToCardVideoDelete, targetsOf } from '../src/commands/qianchuan/plan-edit-materials.mjs';
import {
    CARD_AIGC_CHECK_PATH, CARD_CREATIVE_TAB_REQ_FROM, CARD_MATERIAL_LIST_PAGE_SIZE, CARD_MATERIAL_LIST_PATH, CARD_SET_OPT_PATH, CARD_VIDEO_DATASET_KEY,
    cardAigcCheckQuery, cardVideoDeleteBody, cardVideosListBody, cardVideosPage, parseAigcCheck, parseCardPlayInfo,
} from '../src/commands/qianchuan/plan-materials-body.mjs';
import { DETAIL_PATH, assertSignedPost, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import * as O from './qianchuan-edit-overall-helpers.mjs';
import { P1, P2, libraryRow, runAt, withLibrary } from './qianchuan-edit-form-helpers.mjs';

// 离线验证 `qianchuan plan-edit-materials` 商品卡（乘方·商品，marGoal 1, adlabScene 1）删达人主页视频路径：
// 严格对照 2026-12-07 实抓 `/overall-prom/detail` 流程（ad-detail-plus → material/list-required → is-gen-aigc-material → material/set-opt → 列表读回）。
// 全部计划 ID、商品 ID、抖音号、素材 ID、视频 ID、标题均为编造样例，严禁包含任何真实业务数据。

const CARD_PLAN = '1000000000000000401';
const UNI_PLAN = '1000000000000000402';
const LIVE_PLAN = '1000000000000000403';
const OTHER_GOAL_PLAN = '1000000000000000404';
const DELETED_PLAN = '1000000000000000405';
const PROD_1 = '3800000000000000101';
const PROD_2 = '3800000000000000102';
const AWEME_1 = '3500000000000000101';
const AWEME_2 = '3500000000000000102';
// 刻意选用 19 位且末三位非 0 的整数（超出 Number.MAX_SAFE_INTEGER），验证 raw JSON 文本解析不会丢失精度。
const ITEM_1 = '7700000000000000123';
const ITEM_2 = '7700000000000000456';
const ITEM_3 = '7700000000000000789';
const LEGO_1 = '7800000000000000101';
const LEGO_2 = '7800000000000000102';
const LEGO_3 = '7800000000000000103';
const MAT_1 = '7500000000000000101';
const MAT_2 = '7500000000000000102';
const VID_1 = 'v0300fg10000madeup0101';
const VID_2 = 'v0300fg10000madeup0102';
const VID_3 = 'v0300fg10000madeup0103';
const TITLE_1 = '测试商品卡达人视频一';
const TITLE_2 = '测试商品卡达人视频二';
const DAY = '2026-10-01';
const NOW = Date.UTC(2026, 9, 1, 4, 0, 0);

const DELETE_NOTICE_PATH = '/ad/api/pmc/v1/batch_get_uni_porm_material_delete_notice';
const SEND_OPT_LOG_PATH = '/ad/api/pmc/agw/bff/uni-promotion/material/send-opt-log';
const CHECK_USAGE_PATH = '/ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage';
const AD_UPDATE_PATH = '/ad/api/creation/v1/ad/update';

function cardVideoRow({ legoMid, itemId, videoId, title = TITLE_1, videoSelectedType = '2', rawPlayInfo = null }) {
    const playInfo = rawPlayInfo
        ?? `{"VideoId":${JSON.stringify(videoId)},"AwemeItemId":${itemId},"Title":${JSON.stringify(title)},"CoverImage":{"WebUri":"tos-ceshi/cover","Height":1920,"Width":1080,"WebUrl":"https://example.invalid/signed/cover.jpg?x-sig=SECRET"}}`;
    return {
        dimensions: {
            materialId: { value: legoMid, valueStr: legoMid },
            roi2MaterialStatus: { value: '1', valueStr: '投放中' },
            ...(videoSelectedType === null ? {} : { roi2MaterialVideoType: { value: videoSelectedType, valueStr: '自选投放视频' } }),
            roi2MaterialVideoName: { value: title, valueStr: title },
            roi2MaterialVideoPlayInfo: { value: playInfo, valueStr: playInfo },
            materialTagList: { value: '[]', valueStr: '[]' },
            roi2MaterialShowStatus: { value: '1', valueStr: '1' },
            roi2MaterialShowStatusReason: { value: 'null', valueStr: 'null' },
            roi2MaterialUploadTime: { value: '2026-10-01 10:00:00', valueStr: '2026-10-01 10:00:00' },
        },
    };
}

function detailVideoEntry({ legoMid, videoId, itemId, materialId, itemSource = 1, title = TITLE_1 }) {
    return {
        awemeItemId: itemId,
        materialId,
        videoDuration: '35',
        legoMid,
        videoId,
        itemSource,
        coverImage: { height: '1920', width: '1080', webUri: 'tos-ceshi/c1', webUrl: 'https://example.invalid/signed/c1.jpg?x-sig=SECRET' },
        imageMode: 15,
        playResource: { imageMode: 0, uri: '', urlList: ['https://example.invalid/signed/v1.mp4?x-sig=SECRET'] },
        title,
    };
}

function fresh(over = {}) {
    return {
        plans: {
            [CARD_PLAN]: { ...plan({ name: '测试商品卡乘方计划', marGoal: 1, smartBidType: 0 }), adlabScene: 1 },
            [UNI_PLAN]: { ...plan({ name: '测试全域商品计划', marGoal: 1, smartBidType: 0 }), adlabScene: 0 },
            [LIVE_PLAN]: { ...plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0 }), adlabScene: 0 },
            [OTHER_GOAL_PLAN]: { ...plan({ name: '测试其他目标计划', marGoal: 3, smartBidType: 0 }), adlabScene: 1 },
            [DELETED_PLAN]: { ...plan({ name: '测试已删计划', marGoal: 1, smartBidType: 0, adDeliveryType: 4 }), adlabScene: 1 },
        },
        creatives: {
            [CARD_PLAN]: [{
                productId: PROD_1,
                awemeUid: AWEME_1,
                createCreativeInfo: {
                    creativeType: 2,
                    creativeSetting: { iesCoreUserId: AWEME_1, hideInAweme: true, creativeSource: '测试达人' },
                    proceduralCreative: {
                        videoMaterial: [
                            detailVideoEntry({ legoMid: LEGO_1, videoId: VID_1, itemId: ITEM_1, materialId: MAT_1, itemSource: 1, title: TITLE_1 }),
                            detailVideoEntry({ legoMid: LEGO_2, videoId: VID_2, itemId: ITEM_2, materialId: MAT_2, itemSource: 1, title: TITLE_2 }),
                        ],
                    },
                },
            }],
        },
        activeRows: [
            cardVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, title: TITLE_1 }),
            cardVideoRow({ legoMid: LEGO_2, itemId: ITEM_2, videoId: VID_2, title: TITLE_2 }),
        ],
        aigcMap: { [LEGO_1]: false, [LEGO_2]: false, [LEGO_3]: false },
        aigcMode: 'ok',
        delWrite: 'ok', // 'ok' | 'refuse' | 'ignored' | 'lost' | 'wall' | 'login' | 'wall-first' | 'lag-1'
        order: [],
        listBodies: [],
        aigcQueries: [],
        delBodies: [],
        readBackCalls: 0,
        delCalls: 0,
        ...over,
    };
}

const ok = (data = {}) => ({ status_code: 0, message: 'success', data });

function platform(state) {
    let wrote = false;
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            state.order.push(p);
            const id = url.searchParams.get('adid');
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const pl = state.plans[id];
            const out = detailOf(id, pl);
            out.data.adDetailInfo.autoManageCmd = { ...(out.data.adDetailInfo.autoManageCmd ?? {}), adlabScene: pl.adlabScene };
            out.data.adDetailInfo.adlabScene = pl.adlabScene;
            if (state.creatives[id]) out.data.adDetailInfo.createMultiProductsCreative = structuredClone(state.creatives[id]);
            return out;
        }
        if (p === CARD_MATERIAL_LIST_PATH) {
            state.order.push(p);
            state.listBodies.push(body);
            if (wrote) state.readBackCalls += 1;
            if (wrote && state.delWrite === 'lag-1' && state.readBackCalls === 1 && state.pendingRemove) {
                // 第一次读回模拟延迟，仍返回旧列表；第二次读回起生效
                const offset = body?.PageParams?.Offset ?? 0;
                const limit = body?.PageParams?.Limit ?? CARD_MATERIAL_LIST_PAGE_SIZE;
                return ok({ statsData: { rows: state.beforeRemoveRows.slice(offset, offset + limit) } });
            }
            const offset = body?.PageParams?.Offset ?? 0;
            const limit = body?.PageParams?.Limit ?? CARD_MATERIAL_LIST_PAGE_SIZE;
            return ok({ statsData: { rows: state.activeRows.slice(offset, offset + limit) } });
        }
        if (p === CARD_AIGC_CHECK_PATH) {
            state.order.push(p);
            const q = Object.fromEntries(url.searchParams);
            state.aigcQueries.push(q);
            if (state.aigcMode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            const flag = Object.hasOwn(state.aigcMap, q.LegoMid) ? state.aigcMap[q.LegoMid] : false;
            return ok({ isGenTopAigcMaterial: flag });
        }
        if (p === CARD_SET_OPT_PATH) {
            state.order.push(p);
            state.delBodies.push(body);
            state.delCalls += 1;
            wrote = true;
            if (state.delWrite === 'wall' || (state.delWrite === 'wall-first' && state.delCalls === 1)) {
                return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            }
            if (state.delWrite === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (state.delWrite === 'refuse') return { status_code: 40002, message: `删除素材失败 ${SHOP}` };
            if (state.delWrite !== 'ignored') {
                const legoSet = new Set(body?.params?.LegoMids ?? []);
                const vidSet = new Set(body?.params?.Vids ?? []);
                if (state.delWrite === 'lag-1') {
                    state.beforeRemoveRows = structuredClone(state.activeRows);
                    state.pendingRemove = true;
                }
                state.activeRows = state.activeRows.filter((r) => !legoSet.has(r.dimensions.materialId.value)
                    && !vidSet.has(parseCardPlayInfo(r.dimensions.roi2MaterialVideoPlayInfo.value, 't').videoId));
            }
            if (state.delWrite === 'lost') throw lostConnection();
            return ok({});
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

async function go(argv, state, { expectMade = 1, csrf = 'csrf_test_token' } = {}) {
    const factory = pageFactory(platform(state), { csrf });
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(planEditMaterials), 'plan-edit-materials', factory, { now: NOW });
    assert.equal(w.unclosed(), 0, `transport unclosed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}

const setOptWrites = (r) => r.factory.sent.filter((s) => s.path === CARD_SET_OPT_PATH);
const forbiddenCalls = (r) => r.factory.sent.filter((s) => [DELETE_NOTICE_PATH, SEND_OPT_LOG_PATH, CHECK_USAGE_PATH, AD_UPDATE_PATH].includes(s.path));
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}|${AWEME_1}|${AWEME_2}|x-sig=SECRET|example\\.invalid|csrf_test_token`));

test('help 首行与选项契约：声明商品卡删视频路径、明确不开放加达人视频、不含列表输出选项', () => {
    const { help, options } = planEditMaterials;
    assert.match(help.split('\n')[0], /^dy qianchuan plan-edit-materials — .+\(WRITE: a preview unless --execute\)$/);
    for (const token of [CARD_SET_OPT_PATH, CARD_AIGC_CHECK_PATH, CARD_MATERIAL_LIST_PATH, CARD_VIDEO_DATASET_KEY, '--card-video', '--max-pages']) {
        assert.ok(help.includes(token), `help should mention ${token}`);
    }
    assert.match(help, /adding 达人主页视频 to a 乘方·商品 plan is NOT/i);
    assert.ok(help.includes('--add-aweme-video'), 'help should mention --add-aweme-video (全域 plans)');
    for (const forbidden of ['fields', 'format', 'limit']) assert.equal(forbidden in options, false, `write command must not have --${forbidden}`);
});

test('纯函数与 2026-12-07 抓包保真：19 位 AwemeItemId 零精度损失；list-required / is-gen-aigc-material / set-opt 键序逐字节匹配', () => {
    const rawPlay = `{"VideoId":"${VID_1}","AwemeItemId":${ITEM_1},"Title":"${TITLE_1}","CoverImage":{"WebUrl":"https://example.invalid/signed?sig=1"}}`;
    assert.notEqual(String(JSON.parse(rawPlay).AwemeItemId), ITEM_1, 'JSON.parse 本身会舍入该 19 位整数');
    assert.deepEqual(parseCardPlayInfo(rawPlay, 't'), { videoId: VID_1, awemeItemId: ITEM_1, title: TITLE_1 });
    assert.throws(() => parseCardPlayInfo('{bad', 't'), /SCHEMA_MISMATCH/);
    assert.throws(() => parseCardPlayInfo(123, 't'), /SCHEMA_MISMATCH/);

    const listBody = cardVideosListBody({ planId: CARD_PLAN, day: DAY, limit: 10, offset: 0 });
    assert.equal(
        JSON.stringify(listBody),
        JSON.stringify({
            DataSetKey: 'overall_roi_promotion_matrial_tab_video_product',
            Metrics: ['stat_cost_for_overall_roi2'],
            Filters: {
                ConditionRelationshipType: 1,
                Conditions: [
                    { Field: 'query_type', Operator: 7, Values: ['all'] },
                    { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
                    { Field: 'marketing_goal', Operator: 7, Values: ['1'] },
                    { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
                    { Field: 'ad_id', Operator: 7, Values: [CARD_PLAN] },
                    { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
                ],
            },
            StartTime: `${DAY} 00:00:00`,
            EndTime: `${DAY} 23:59:59`,
            PageParams: { Limit: 10, Offset: 0 },
            OrderBy: [{ Type: 2, Field: 'stat_cost_for_overall_roi2' }],
            Dimensions: [
                'material_id', 'roi2_material_status', 'roi2_material_video_type', 'roi2_material_video_name',
                'roi2_material_video_play_info', 'material_tag_list', 'roi2_material_show_status',
                'roi2_material_show_status_reason', 'roi2_material_upload_time',
            ],
            reqFrom: 'uni-prom-creative-tab-list',
        }),
    );

    const parsedRows = cardVideosPage(ok({ statsData: { rows: [cardVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1 })] } }), 't');
    assert.deepEqual(parsedRows, [{ legoMid: LEGO_1, videoId: VID_1, awemeItemId: ITEM_1, status: '1', videoSelectedType: 2, title: TITLE_1 }]);
    assert.throws(() => cardVideosPage(ok({ statsData: { rows: [{ dimensions: { materialId: { value: 'abc' } } }] } }), 't'), /SCHEMA_MISMATCH/);

    assert.equal(JSON.stringify(cardAigcCheckQuery({ legoMid: LEGO_1, planId: CARD_PLAN })), `{"LegoMid":"${LEGO_1}","AdID":"${CARD_PLAN}","MarGoal":"1"}`);
    assert.equal(parseAigcCheck(ok({ isGenTopAigcMaterial: false }), 't'), false);
    assert.equal(parseAigcCheck(ok({ isGenTopAigcMaterial: true }), 't'), true);
    assert.equal(parseAigcCheck(ok({}), 't'), null);
    assert.throws(() => parseAigcCheck(ok({ isGenTopAigcMaterial: 'no' }), 't'), /SCHEMA_MISMATCH/);

    assert.equal(
        JSON.stringify(cardVideoDeleteBody({ planId: CARD_PLAN, videoId: VID_1, legoMid: LEGO_1 })),
        `{"optType":"delete","params":{"AdID":"${CARD_PLAN}","Vids":["${VID_1}"],"LegoMids":["${LEGO_1}"],"UseLegoMid":true}}`,
    );
    assert.throws(() => cardVideoDeleteBody({ planId: 'bad', videoId: VID_1, legoMid: LEGO_1 }), TypeError);
    assert.throws(() => cardVideoDeleteBody({ planId: CARD_PLAN, videoId: '', legoMid: LEGO_1 }), TypeError);
    assert.throws(() => cardVideoDeleteBody({ planId: CARD_PLAN, videoId: VID_1, legoMid: '0' }), TypeError);

    const ans = parseSetOptAnswer({}, { expectedIds: [LEGO_1], idKind: 'videoId', endpointName: 'set-opt', contract: {} });
    assert.equal(ans.acknowledgedIds.has(LEGO_1), true);
    assert.equal(ans.trustworthy, true);
    const badAns = parseSetOptAnswer({ failedReason: { [LEGO_1]: '不允许删除' } }, { expectedIds: [LEGO_1], idKind: 'videoId', endpointName: 'set-opt', contract: {} });
    assert.equal(badAns.trustworthy, false);
});

test('参数校验与尝试商品卡加达人视频：在建 transport 之前即被明确拒绝（退出码 2，零请求）', async () => {
    // 直接测 targetsOf 与真实命令分发两条路径
    assert.deepEqual(targetsOf({ id: CARD_PLAN, 'card-video': true, 'remove-video': LEGO_1 }), {
        id: CARD_PLAN, product: null, aweme: null, from: null,
        change: { addVideo: [], addAwemeVideo: [], removeVideo: [LEGO_1], title: [], removeTitle: [] },
        cardVideo: true,
    });
    assert.deepEqual(targetsOf({ id: CARD_PLAN, 'remove-video': VID_1, 'max-pages': '5' }), {
        id: CARD_PLAN, product: null, aweme: null, from: null,
        change: { addVideo: [], addAwemeVideo: [], removeVideo: [VID_1], title: [], removeTitle: [] },
        maxPages: 5,
    });

    const cases = [
        [['--id', CARD_PLAN, '--card-video', '--add-video', LEGO_1], /商品卡添加达人主页视频暂未开放.*尚未录到/],
        [['--id', CARD_PLAN, '--card-video', '--add-video', LEGO_1, '--remove-video', LEGO_2], /商品卡添加达人主页视频暂未开放.*尚未录到/],
        [['--id', CARD_PLAN, '--card-video', '--add-video', LEGO_1, '--product', PROD_1, '--execute'], /商品卡添加达人主页视频暂未开放.*尚未录到/],
        [['--id', CARD_PLAN, '--card-video', '--add-aweme-video', ITEM_1, '--product', PROD_1], /商品卡添加达人主页视频暂未开放.*尚未录到/],
        [['--id', CARD_PLAN, '--card-video', '--title', '这是一个测试创意标题'], /--card-video.*不支持 --title/],
        [['--id', CARD_PLAN, '--card-video', '--remove-title', '这是一个测试创意标题'], /--card-video.*不支持 --title/],
        [['--id', CARD_PLAN, '--card-video'], /--card-video requires --remove-video/],
        [['--id', CARD_PLAN, '--add-video', LEGO_1], /--product is required.*商品卡添加达人主页视频暂未开放/],
        [['--id', CARD_PLAN, '--remove-video', `${LEGO_1},${LEGO_1}`], /names the same id twice/],
        [['--id', CARD_PLAN, '--card-video', '--remove-video', `${LEGO_1},${LEGO_1}`], /names the same id twice/],
        [['--id', CARD_PLAN, '--remove-video', LEGO_1, '--max-pages', '0'], /--max-pages must be a whole number from 1 to 99/],
        [['--id', CARD_PLAN, '--remove-video', LEGO_1, '--max-pages', '100'], /--max-pages must be a whole number from 1 to 99/],
        [['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, '--transport', 'http'], /--transport http is not available for this write command/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
});

test('预览模式：支持 --card-video 与省略 --product 两种写法，支持 legoMid / videoId / 19 位 AwemeItemId / materialId，零写入且只走实抓只读步骤', async () => {
    const variants = [
        ['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1],
        ['--id', CARD_PLAN, '--remove-video', VID_1],
        ['--id', CARD_PLAN, '--remove-video', ITEM_1],
        ['--id', CARD_PLAN, '--card-video', '--remove-video', MAT_1],
    ];
    for (const argv of variants) {
        const state = fresh();
        const r = await go(argv, state);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.equal(setOptWrites(r).length, 0, '预览零写入');
        assert.equal(forbiddenCalls(r).length, 0, '不得调用 delete_notice / send-opt-log / check-ad-material-usage / ad/update');
        assert.deepEqual(state.order, [DETAIL_PATH, CARD_MATERIAL_LIST_PATH, CARD_AIGC_CHECK_PATH]);
        assert.equal(state.aigcQueries[0].LegoMid, LEGO_1);
        assert.equal(state.aigcQueries[0].AdID, CARD_PLAN);
        assert.equal(state.aigcQueries[0].MarGoal, '1');

        const j = r.json();
        assert.equal(j.executed, false);
        assert.equal(j.platformWrites, 0);
        assert.equal(j.mode, 'card-video-delete');
        assert.equal(j.items[0].outcome, 'PREVIEW');
        assert.equal(j.items[0].currentValue, CARD_IN_PLAN);
        assert.equal(j.items[0].desiredValue, CARD_NOT_IN_PLAN);
        assert.equal(j.steps.deletes[0].path, CARD_SET_OPT_PATH);
        assert.deepEqual(j.steps.deletes[0].body, {
            optType: 'delete',
            params: { AdID: CARD_PLAN, Vids: [VID_1], LegoMids: [LEGO_1], UseLegoMid: true },
        });
        assert.deepEqual([j.evidence.grade, j.evidence.seenOnTheWire], ['A', true]);
        assert.deepEqual(j.restore, []);
        noSecrets(r);
    }
});

test('执行模式（--execute）：严格校验签名 POST set-opt 请求体（Vids + LegoMids + UseLegoMid: true）并经商品卡素材列表读回确认已删除', async () => {
    for (const idArg of [LEGO_1, VID_1, ITEM_1, MAT_1]) {
        const state = fresh();
        const r = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', idArg, ...EXEC], state);
        assert.equal(r.code, 0, `${idArg}: ${r.err}`);
        assert.deepEqual(state.order, [
            DETAIL_PATH, CARD_MATERIAL_LIST_PATH, CARD_AIGC_CHECK_PATH, CARD_SET_OPT_PATH, CARD_MATERIAL_LIST_PATH,
        ]);
        assert.equal(forbiddenCalls(r).length, 0);
        const writes = setOptWrites(r);
        assert.equal(writes.length, 1, '单发不重试');
        assert.deepEqual(writes[0].headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
        assert.equal(Object.fromEntries(writes[0].headers)['X-CSRFToken'], 'csrf_test_token');
        assertSignedPost({ ...writes[0], headers: writes[0].headers.slice(0, 4) });
        assert.equal(
            writes[0].body,
            `{"optType":"delete","params":{"AdID":"${CARD_PLAN}","Vids":["${VID_1}"],"LegoMids":["${LEGO_1}"],"UseLegoMid":true}}`,
        );

        const j = r.json();
        assert.equal(j.executed, true);
        assert.equal(j.platformWrites, 1);
        assert.equal(j.sentAsDescribed, true);
        assert.equal(j.overall, 'VERIFIED');
        assert.equal(j.items[0].targetId, idArg);
        assert.equal(j.items[0].outcome, 'VERIFIED_SUCCESS');
        assert.equal(j.items[0].observedValue, CARD_NOT_IN_PLAN);
        assert.equal(j.readBack.endpoint, CARD_MATERIAL_LIST_PATH);
        assert.equal(j.readBack.dataset, CARD_VIDEO_DATASET_KEY);
        assert.deepEqual(j.readBack.results, [{
            requestedId: idArg, legoMid: LEGO_1, videoId: VID_1, inPlan: false, reads: 1, pages: 1, listEnded: true,
        }]);
        assert.equal(state.activeRows.length, 1, '其余达人视频保持不变');
        assert.equal(state.activeRows[0].dimensions.materialId.value, LEGO_2);
        noSecrets(r);
    }
});

test('带 --product 自动路由：乘方·商品计划含达人主页视频（itemSource 1）时纯 --remove-video 自动走 set-opt；尝试加视频明确拒绝；素材库视频保持走 ad/update', async () => {
    const homepageEntry1 = detailVideoEntry({ legoMid: LEGO_1, videoId: VID_1, itemId: ITEM_1, materialId: MAT_1, itemSource: 1, title: TITLE_1 });
    const homepageEntry2 = detailVideoEntry({ legoMid: LEGO_2, videoId: VID_2, itemId: ITEM_2, materialId: MAT_2, itemSource: 1, title: TITLE_2 });

    // shouldRouteToCardVideoDelete 纯函数路由边界检查
    const baseFacts = {
        marGoal: 1,
        adlabScene: 1,
        creatives: [{ productId: P1, awemeUid: O.AWEME, videoMaterial: [homepageEntry1] }],
    };
    assert.equal(shouldRouteToCardVideoDelete(baseFacts, targetsOf({ id: O.PLAN, product: P1, 'remove-video': LEGO_1 })), true);
    assert.equal(shouldRouteToCardVideoDelete({ ...baseFacts, adlabScene: 0 }, targetsOf({ id: O.PLAN, product: P1, 'remove-video': LEGO_1 })), false, '全域推商品不自动路由');
    assert.equal(shouldRouteToCardVideoDelete({ ...baseFacts, marGoal: 2 }, targetsOf({ id: O.PLAN, product: P1, 'remove-video': LEGO_1 })), false, '推直播间不自动路由');
    assert.equal(shouldRouteToCardVideoDelete(baseFacts, targetsOf({ id: O.PLAN, product: P1, 'add-video': LEGO_2, 'remove-video': LEGO_1 })), false, '含加视频不路由');
    assert.equal(shouldRouteToCardVideoDelete(
        { ...baseFacts, creatives: [{ productId: P1, awemeUid: O.AWEME, videoMaterial: [{ ...homepageEntry1, itemSource: 0 }] }] },
        targetsOf({ id: O.PLAN, product: P1, 'remove-video': LEGO_1 }),
    ), false, '纯素材库视频保持走整表更新');

    // 端到端：在乘方假平台上叠加商品卡列表/AIGC校验/set-opt 端点，验证带 --product --remove-video 自动路由删除
    const cardState = fresh({
        activeRows: [
            cardVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, title: TITLE_1 }),
            cardVideoRow({ legoMid: LEGO_2, itemId: ITEM_2, videoId: VID_2, title: TITLE_2 }),
        ],
    });
    const oPlan = O.overallPlan({
        pairs: [O.pair(P1, O.AWEME, { proceduralCreative: { videoMaterial: [homepageEntry1, homepageEntry2] } })],
    });
    const oState = Object.assign(O.fresh({ plans: { [O.PLAN]: oPlan } }), { library: [libraryRow(1)] });
    const combinedHandler = (req) => {
        if ([CARD_MATERIAL_LIST_PATH, CARD_AIGC_CHECK_PATH, CARD_SET_OPT_PATH].includes(req.url.pathname)) {
            return platform(cardState)(req);
        }
        return withLibrary(O.platform(oState), oState)(req);
    };
    const factory = pageFactory(combinedHandler, { csrf: 'csrf_auto' });
    const r = await runAt(['--id', O.PLAN, '--product', P1, '--remove-video', LEGO_1, '--execute'], planEditMaterials, 'plan-edit-materials', factory, { now: NOW });
    assert.equal(factory.closed, factory.made);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().mode, 'card-video-delete');
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(factory.sent.filter((s) => s.path === O.P.update).length, 0, '不走 ad/update');
    assert.equal(factory.sent.filter((s) => s.path === CARD_SET_OPT_PATH).length, 1);
    assert.equal(
        factory.sent.find((s) => s.path === CARD_SET_OPT_PATH).body,
        `{"optType":"delete","params":{"AdID":"${O.PLAN}","Vids":["${VID_1}"],"LegoMids":["${LEGO_1}"],"UseLegoMid":true}}`,
    );
    assert.doesNotMatch(r.out + r.err, new RegExp(O.AWEME), '不泄漏抖音号 uid');

    // 同一含达人主页视频的乘方·商品计划，若尝试 --add-video：明确拒绝且说明加达人视频未开放、零写入
    const addFactory = pageFactory(combinedHandler, { csrf: 'csrf_auto' });
    const rAdd = await runAt(
        ['--id', O.PLAN, '--product', P1, '--add-video', libraryRow(1).materialId, '--title', '这是一个测试创意标题', '--execute'],
        planEditMaterials, 'plan-edit-materials', addFactory, { now: NOW },
    );
    assert.equal(addFactory.closed, addFactory.made);
    assert.equal(rAdd.code, 1);
    assert.equal(rAdd.json().platformWrites, 0);
    assert.match(rAdd.json().items[0].detail, /itemSource 1.*抖音号主页视频 are carried on the 全域 控成本 推商品 form only, not on a 乘方 pair/);
    assert.equal(addFactory.sent.filter((s) => s.path === O.P.update || s.path === CARD_SET_OPT_PATH).length, 0);
});

test('多视频严格串行删除、同视频别名防重发、以及遇 429 撞墙立刻停发后续视频（退出码 76）', async () => {
    // 1. 两条视频严格串行：视频1 set-opt → 读回1 → 视频2 set-opt → 读回2
    const st1 = fresh();
    const r1 = await go(['--id', CARD_PLAN, '--remove-video', `${LEGO_1},${VID_2}`, ...EXEC], st1);
    assert.equal(r1.code, 0, r1.err);
    assert.deepEqual(st1.order, [
        DETAIL_PATH, CARD_MATERIAL_LIST_PATH,
        CARD_AIGC_CHECK_PATH, CARD_AIGC_CHECK_PATH,
        CARD_SET_OPT_PATH, CARD_MATERIAL_LIST_PATH,
        CARD_SET_OPT_PATH, CARD_MATERIAL_LIST_PATH,
    ]);
    assert.equal(r1.json().platformWrites, 2);
    assert.deepEqual(r1.json().items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(st1.activeRows.length, 0);

    // 2. 传入同一视频的两个别名（legoMid 与 videoId）：第二项拦截，只发 1 条 set-opt
    const st2 = fresh();
    const r2 = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', `${LEGO_1},${VID_1}`, ...EXEC], st2);
    assert.equal(r2.code, 1);
    assert.equal(setOptWrites(r2).length, 1);
    assert.equal(r2.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r2.json().items[1].outcome, 'FAILED');
    assert.match(r2.json().items[1].detail, /resolves to the same legoMid/);

    // 3. 两条视频中第一条撞墙 429：立即停止，退出码 76，第二条绝不发送，且与第一条保持统一 makeItem 结构
    const st3 = fresh({ delWrite: 'wall-first' });
    const r3 = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', `${LEGO_1},${LEGO_2}`, ...EXEC], st3);
    assert.equal(r3.code, 76);
    assert.equal(setOptWrites(r3).length, 1, '撞墙后绝不再发第二条');
    assert.equal(r3.json().items[0].targetKind, 'videoId');
    assert.equal(r3.json().items[1].targetKind, 'videoId');
    assert.equal('idKind' in r3.json().items[1], false);
    assert.equal(r3.json().items[1].outcome, 'FAILED');
    assert.equal(r3.json().items[1].notSent, true);
    assert.equal(r3.json().items[1].unlocated, false);
    assert.equal(r3.json().items[1].blocked, false);
    assert.equal(r3.json().items[1].restore, null);
    assert.match(r3.json().items[1].detail, /stopped by wall on an earlier video/);
});

test('边界与拦截：AIGC 警告、翻页定位第 2 页、非乘方·商品/直播/全域/已删计划、不在列表、缺 videoId、素材库视频 itemSource 0 均安全拦截零写入', async () => {
    // 1. isGenTopAigcMaterial: true 发出警告但不静默吞掉
    const warnState = fresh({ aigcMap: { [LEGO_1]: true } });
    const rw = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], warnState);
    assert.equal(rw.code, 0, rw.err);
    assert.ok(rw.json().warnings.some((w) => /isGenTopAigcMaterial: true/.test(w)));
    assert.match(rw.err, /isGenTopAigcMaterial: true/);

    // 2. 第 2 页定位并删除成功
    const page1Fill = Array.from({ length: CARD_MATERIAL_LIST_PAGE_SIZE }, (_, i) => cardVideoRow({
        legoMid: String(7800000000000002000n + BigInt(i)),
        itemId: String(7700000000000002000n + BigInt(i)),
        videoId: `v0300fg10000fill${String(i).padStart(4, '0')}`,
    }));
    const pagedState = fresh({
        activeRows: [...page1Fill, cardVideoRow({ legoMid: LEGO_3, itemId: ITEM_3, videoId: VID_3, title: '第二页达人视频' })],
    });
    const rp = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', ITEM_3, ...EXEC], pagedState);
    assert.equal(rp.code, 0, rp.err);
    assert.equal(rp.json().search.pages, 2);
    assert.equal(rp.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(rp.json().readBack.results[0].pages, 2);

    // 3. 各类安全拦截（预览与执行均零写入）
    const blockedCases = [
        [['--id', LIVE_PLAN, '--card-video', '--remove-video', LEGO_1], fresh(), /推直播间 plan \(marGoal 2\).*plan-live-video-remove/],
        [['--id', UNI_PLAN, '--card-video', '--remove-video', LEGO_1], fresh(), /not a 乘方·商品 plan \(adlabScene 0, scene uni\)/],
        [['--id', UNI_PLAN, '--remove-video', LEGO_1], fresh(), /not a 乘方·商品 plan \(adlabScene 0, scene uni\)/],
        [['--id', OTHER_GOAL_PLAN, '--card-video', '--remove-video', LEGO_1], fresh(), /not a 推商品 plan \(marGoal 3\)/],
        [['--id', DELETED_PLAN, '--card-video', '--remove-video', LEGO_1], fresh(), /reads as deleted/],
        [['--id', CARD_PLAN, '--card-video', '--product', PROD_2, '--remove-video', LEGO_1], fresh(), /product .* has no creative in plan/],
        [['--id', CARD_PLAN, '--card-video', '--aweme', AWEME_2, '--remove-video', LEGO_1], fresh(), /given 抖音号 is not in plan/],
        [['--id', CARD_PLAN, '--card-video', '--remove-video', '7800000000000000999'], fresh(), /is not among the 2 active video\(s\) read/],
        [['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1], fresh({ activeRows: [cardVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, rawPlayInfo: '{"Title":"无vid"}' })] }), /carries no videoId/],
        [
            ['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1],
            fresh({
                creatives: {
                    [CARD_PLAN]: [{
                        productId: PROD_1, awemeUid: AWEME_1,
                        createCreativeInfo: {
                            creativeType: 2,
                            creativeSetting: { iesCoreUserId: AWEME_1, hideInAweme: true, creativeSource: '测试' },
                            proceduralCreative: { videoMaterial: [detailVideoEntry({ legoMid: LEGO_1, videoId: VID_1, itemId: ITEM_1, materialId: MAT_1, itemSource: 0 })] },
                        },
                    }],
                },
            }),
            /reads itemSource 0.*not 1 \(达人主页视频\)/,
        ],
    ];
    for (const [argv, st, pattern] of blockedCases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], st);
            assert.match(r.json().items[0].detail, pattern, `${argv.join(' ')} ${extra.join(' ')}`);
            assert.equal(r.json().items[0].outcome, extra.length ? 'FAILED' : 'PREVIEW');
            assert.equal(setOptWrites(r).length, 0);
            assert.equal(r.json().platformWrites, 0);
            noSecrets(r);
        }
    }
});

test('故障、读回延迟/截断与退出码矩阵（76 / 77 / 79）：严格单发不重试，绝不误报成功', async () => {
    // 1. 平台业务拒单：FAILED，不等待，且掩码店铺 ID
    const refused = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ delWrite: 'refuse' }));
    assert.equal(refused.code, 1);
    assert.equal(refused.json().items[0].outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    assert.equal(setOptWrites(refused).length, 1);
    noSecrets(refused);

    // 2. 读回短暂延迟（第 1 次仍在列表、第 2 次消失）：等待 1 次 [2500] 后判 VERIFIED_SUCCESS，单发不重试
    const lagged = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ delWrite: 'lag-1' }));
    assert.equal(lagged.code, 0, lagged.err);
    assert.deepEqual(lagged.waits, [2500]);
    assert.equal(lagged.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(lagged.json().readBack.results[0].reads, 2);
    assert.equal(setOptWrites(lagged).length, 1);

    // 3. 平台忽略删除（4 次读回仍在列表中）：耐心读回 [2500, 4000, 6000] 后判 ACCEPTED_UNVERIFIED，不重试
    const ignored = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ delWrite: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(ignored.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(ignored.json().readBack.results[0].reads, 4);
    assert.equal(ignored.json().readBack.results[0].inPlan, true);
    assert.match(ignored.json().next, /Nothing was retried/);
    assert.equal(setOptWrites(ignored).length, 1);

    // 4. 读回列表被 --max-pages 1 截断（剩余 >= 50 条）：绝不误报 VERIFIED_SUCCESS，判 ACCEPTED_UNVERIFIED
    const fullRemaining = Array.from({ length: CARD_MATERIAL_LIST_PAGE_SIZE }, (_, i) => cardVideoRow({
        legoMid: String(7800000000000003000n + BigInt(i)),
        itemId: String(7700000000000003000n + BigInt(i)),
        videoId: `v0300fg10000rem${String(i).padStart(4, '0')}`,
    }));
    const truncated = await go(
        ['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, '--max-pages', '1', ...EXEC],
        fresh({ activeRows: [cardVideoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1 }), ...fullRemaining] }),
    );
    assert.equal(truncated.code, 1);
    assert.equal(truncated.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(truncated.json().readBack.results[0].inPlan, null);
    assert.equal(truncated.json().readBack.results[0].listEnded, false);
    assert.equal(setOptWrites(truncated).length, 1);

    // 5. 断连但平台实际删除成功 → 读回确认已移除，判 OBSERVED_DESIRED_STATE，不重试
    const lost = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ delWrite: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(lost.json().items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(setOptWrites(lost).length, 1);

    // 6. set-opt 撞墙 429 → 退出码 76
    const wall = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ delWrite: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(setOptWrites(wall).length, 1);

    // 7. 删前只读校验 is-gen-aigc-material 撞墙 429 → 退出码 76，零写入
    const aigcWall = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ aigcMode: 'wall' }));
    assert.equal(aigcWall.code, 76);
    assert.equal(setOptWrites(aigcWall).length, 0);

    // 8. set-opt 登录失效 → 退出码 77
    const login = await go(['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, ...EXEC], fresh({ delWrite: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(setOptWrites(login).length, 1);

    // 9. 身份不符 → 退出码 79，零写入
    const wrongShop = await go(
        ['--id', CARD_PLAN, '--card-video', '--remove-video', LEGO_1, '--execute', '--expect-shop-id', OTHER_SHOP],
        fresh(),
    );
    assert.equal(wrongShop.code, 79);
    assert.equal(setOptWrites(wrongShop).length, 0);
    noSecrets(wrongShop);
});

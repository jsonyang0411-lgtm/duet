import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as heatingEdit from '../src/commands/qianchuan/heating-edit.mjs';
import { HEATING_PATHS, detailCreativeToUpdate } from '../src/commands/qianchuan/heating-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, AD_CUSTOM, AD_DELETED, AD_NOBID, AD_OTHER_SCENE, AWEME_UID, CREATIVE_1, EXCLUDE_TAG, FAN_IDS,
    IDENTITY_PATH, ITEM_1, ITEM_2, ITEM_3, ITEM_MISSING, ITEM_NEW, ORDER_CUSTOM, OTHER_SHOP, SHOP,
    assertNoSecrets, fakeHeatingPlan, freshHeating, get, itemOf, makeHeatingGo, post, writesOf,
} from './qianchuan-heating-helpers.mjs';

const go = makeHeatingGo(heatingEdit, 'heating-edit');
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

function writeTempSpec(obj) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heating-edit-spec-'));
    const file = path.join(dir, 'spec.json');
    fs.writeFileSync(file, JSON.stringify(obj), 'utf8');
    return { file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('help header and options conform to write command contract', () => {
    assert.match(heatingEdit.help.split('\n')[0], /^dy qianchuan heating-edit — .+ \(WRITE: a preview unless --execute\)$/);
    assert.equal(Object.hasOwn(heatingEdit.options, 'fields'), false);
    assert.equal(Object.hasOwn(heatingEdit.options, 'format'), false);
    assert.match(heatingEdit.help, /一天最多修改 2 次/);
    assert.ok(heatingEdit.help.includes('preserved verbatim'));
});

test('usage errors fail with exit 2 before transport is made', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', AD_CUSTOM], /give at least one change/],
        [['--id', AD_CUSTOM, '--videos', ITEM_1, '--add-videos', ITEM_NEW], /cannot combine --videos/],
        [['--id', AD_CUSTOM, '--videos', ITEM_1, '--remove-videos', ITEM_2], /cannot combine --videos/],
        [['--id', AD_CUSTOM, '--bid', '0.01'], /below 0\.1/],
        [['--id', AD_CUSTOM, '--bid', '4', '--aavid', 'bad'], /--aavid must be digits/],
        [['--id', AD_CUSTOM, '--bid', '4', '--transport', 'http'], /--transport http is not available/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeating(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('440-heating-edit fidelity: keeping 1 existing video and raising bid to 4 preserves audience, budget, schedule, creative id & materialIDs verbatim', async () => {
    const state = freshHeating({ writeMode: 'delay2' });
    // 加入一个平台未知扩展定向键，验证原样带回逻辑不会误丢
    state.plans[0].audience.customExtraFlag = 7;

    const r = await go(['--id', AD_CUSTOM, '--videos', ITEM_1, '--bid', '4', ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        get(IDENTITY_PATH), get(HEATING_PATHS.detail), post(HEATING_PATHS.update), get(HEATING_PATHS.detail), get(HEATING_PATHS.detail),
    ]);
    assert.equal(r.seen.includes(get(HEATING_PATHS.videos)), false, 'no get-available-video needed when keeping an existing video');

    const [write] = writesOf(r);
    assertSignedPost(write);
    const body = JSON.parse(write.body);
    assert.deepEqual(Object.keys(body), ['orderInfo', 'boundUserID', 'orderId', 'adId']);
    assert.equal(body.boundUserID, AWEME_UID);
    assert.equal(body.orderId, ORDER_CUSTOM);
    assert.equal(body.adId, AD_CUSTOM);

    const oi = body.orderInfo;
    assert.deepEqual(Object.keys(oi), ['adUpdateInfo', 'creativeType', 'creativeSetting', 'customCreativeList']);
    assert.equal(oi.creativeType, 1);
    assert.deepEqual(oi.creativeSetting, { iesCoreUserId: AWEME_UID, hideInAweme: true, enableComment: true });

    const ui = oi.adUpdateInfo;
    assert.equal(ui.bid, 400000);
    assert.equal(ui.budget, 50000000);
    assert.equal(ui.endTime, null);
    assert.equal(ui.scheduleType, 1);
    assert.deepEqual(ui.weekSchedule, [[], [], [], [], [], [], []]);
    assert.deepEqual(ui.deliveryExtra, {});
    assert.deepEqual(ui.TrackUrls, { trackUrlSendType: null });

    // 校验 audience 字符串→数字转换、剥离只读键、保留全部定向与未知扩展键
    assert.deepEqual(ui.audience, {
        audienceType: 2,
        district: 'all',
        qcLimitedRegion: 2,
        gender: 2,
        age: [3, 4, 5],
        actionInterestType: 1,
        smartInterestAction: 1,
        awemeFanBehaviors: [11, 12, 4, 6, 7, 8, 9, 10],
        awemeFanCategories: [],
        awemeFanAccounts: [...FAN_IDS],
        awemeFanTimeScope: 1,
        ac: [1, 4, 7],
        ecomGuestType: 1,
        customCrowdEnabled: 1,
        retargetingTags: [],
        retargetingTagsExclude: [EXCLUDE_TAG],
        name: '',
        desc: '',
        customExtraFlag: 7,
    });
    assert.equal(Object.hasOwn(ui.audience, 'retargetingTagsExcludeName'), false);
    assert.equal(Object.hasOwn(ui.audience, 'locationType'), false);

    // 校验保留的已有创意原样带回 id、materialID、disabled:true 与 teaParams.uri
    assert.equal(oi.customCreativeList.length, 1);
    const kept = oi.customCreativeList[0];
    assert.equal(kept.id, CREATIVE_1);
    assert.equal(kept.imageMode, 15);
    assert.equal(kept.videoMaterial.awemeItemId, ITEM_1);
    assert.equal(kept.videoMaterial.materialID, '1900000000000007001');
    assert.equal(kept.videoMaterial.coverImage.disabled, true);
    assert.equal(kept.videoMaterial.coverImage.width, '1080');
    assert.equal(kept.videoMaterial.teaParams.uri, 'v9-fake.example.com/video/tos/cn/fake_vid_1/play.mp4');
    assert.equal(kept.titleMaterial.materialID, '1900000000000006001');
    assert.deepEqual(kept.titleMaterial.usedWordList, []);

    assert.equal(itemOf(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().readBack.reads, 2);
    assert.deepEqual(r.json().readBack.plan.videoItemIds, [ITEM_1]);
    assert.equal(r.json().readBack.plan.bidYuan, 4);
    assert.match(r.err, /一天最多修改 2 次/);
    assertNoSecrets(r);
});

test('supports mixing existing + new videos (--videos), --add-videos, --remove-videos, nobid --budget, and --spec audience override', async () => {
    // 1. 替换列表包含 1 条老视频 + 1 条新视频：老视频保留 creative id，新视频从 get-available-video 解析
    const rMix = await go(['--id', AD_CUSTOM, '--videos', `${ITEM_2},${ITEM_NEW}`, ...EXEC], freshHeating());
    assert.equal(rMix.code, 0, rMix.err);
    assert.ok(rMix.seen.includes(get(HEATING_PATHS.videos)));
    const mixList = JSON.parse(writesOf(rMix)[0].body).orderInfo.customCreativeList;
    assert.equal(mixList.length, 2);
    assert.equal(mixList[0].id, '1900000000000008002');
    assert.equal(mixList[1].id, undefined);
    assert.equal(mixList[1].videoMaterial.awemeItemId, ITEM_NEW);
    assert.equal(itemOf(rMix).outcome, 'VERIFIED_SUCCESS');

    // 2. --add-videos + --remove-videos 组合
    const rDelta = await go(['--id', AD_CUSTOM, '--remove-videos', ITEM_3, '--add-videos', ITEM_NEW, ...EXEC], freshHeating());
    assert.equal(rDelta.code, 0, rDelta.err);
    assert.deepEqual(rDelta.json().readBack.plan.videoItemIds, [ITEM_1, ITEM_2, ITEM_NEW]);

    // 3. 放量计划只改日预算：请求体不含 bid 键
    const rNobid = await go(['--id', AD_NOBID, '--budget', '800', ...EXEC], freshHeating());
    assert.equal(rNobid.code, 0, rNobid.err);
    const nobidUi = JSON.parse(writesOf(rNobid)[0].body).orderInfo.adUpdateInfo;
    assert.equal(nobidUi.budget, 80000000);
    assert.equal(Object.hasOwn(nobidUi, 'bid'), false);
    assert.equal(itemOf(rNobid).outcome, 'VERIFIED_SUCCESS');

    // 4. --spec 局部覆写 audience（只改 gender，其余定向原样带回）
    const spec = writeTempSpec({ audience: { gender: 1 }, hideInAweme: false });
    try {
        const rSpec = await go(['--id', AD_CUSTOM, '--spec', spec.file, ...EXEC], freshHeating());
        assert.equal(rSpec.code, 0, rSpec.err);
        const sentBody = JSON.parse(writesOf(rSpec)[0].body);
        assert.equal(sentBody.orderInfo.adUpdateInfo.audience.gender, 1);
        assert.deepEqual(sentBody.orderInfo.adUpdateInfo.audience.awemeFanAccounts, [...FAN_IDS]);
        assert.equal(sentBody.orderInfo.creativeSetting.hideInAweme, false);
        assert.equal(itemOf(rSpec).outcome, 'VERIFIED_SUCCESS');
    } finally {
        spec.cleanup();
    }
});

test('preview sends zero writes and NO_CHANGE_NEEDED skips write when values already match', async () => {
    const rPrev = await go(['--id', AD_CUSTOM, '--bid', '2.5'], freshHeating());
    assert.equal(rPrev.code, 0, rPrev.err);
    assert.equal(writesOf(rPrev).length, 0);
    assert.equal(rPrev.json().overall, 'PREVIEW_ONLY');
    assertNoSecrets(rPrev);

    const rNoop = await go(['--id', AD_CUSTOM, '--bid', '1.34', ...EXEC], freshHeating());
    assert.equal(rNoop.code, 0, rNoop.err);
    assert.equal(writesOf(rNoop).length, 0);
    assert.equal(itemOf(rNoop).outcome, 'NO_CHANGE_NEEDED');
});

test('blocks invalid edits without sending write: nobid --bid, bid > budget, removing all/missing videos, missing new video, locked/deleted/non-heating', async () => {
    const base = freshHeating();
    base.plans.push(
        fakeHeatingPlan(AD_DELETED, { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' }),
        fakeHeatingPlan(AD_OTHER_SCENE, { externalAction: 169, campaignInfo: { id: '1900000000000000199', campaignScene: 0, name: '非加热' } }),
    );
    const locked = freshHeating();
    locked.plans[0].operation.editOperation = { editable: false, msg: '计划审核中暂不可编辑' };

    for (const [label, argv, st, pattern] of [
        ['nobid with --bid', ['--id', AD_NOBID, '--bid', '2.0'], base, /放量投放无法设置出价/],
        ['bid > budget', ['--id', AD_CUSTOM, '--bid', '600'], base, /出价不能高于日预算/],
        ['remove all videos', ['--id', AD_CUSTOM, '--remove-videos', `${ITEM_1},${ITEM_2},${ITEM_3}`], base, /at least 1 video/],
        ['remove absent video', ['--id', AD_CUSTOM, '--remove-videos', ITEM_NEW], base, /not currently on plan/],
        ['missing new video', ['--id', AD_CUSTOM, '--videos', ITEM_MISSING], base, /not found in get-available-video/],
        ['locked edit', ['--id', AD_CUSTOM, '--budget', '600'], locked, /计划审核中暂不可编辑/],
        ['deleted', ['--id', AD_DELETED, '--budget', '600'], base, /deleted/],
        ['non-heating', ['--id', AD_OTHER_SCENE, '--budget', '600'], base, /not a 品牌竞价 · 直播加热/],
    ]) {
        const r = await go([...argv, ...EXEC], st);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, label);
        assert.equal(itemOf(r).outcome, 'FAILED', label);
        assert.match(itemOf(r).detail, pattern, label);
    }
});

test('detailCreativeToUpdate handles both object titleMaterial (customCreativeList) and 1-element array titleMaterial (customCreative)', () => {
    const base = {
        id: CREATIVE_1,
        imageMode: 15,
        videoMaterial: {
            videoId: 'v0200fg10000fakevid000000000001',
            awemeItemId: ITEM_1,
            itemSource: 1,
            imageMode: 15,
            materialId: '1900000000000007001',
            coverImage: { webUri: 'tos-cn-i-dy/fake_1', height: '1920', width: '1080', webUrl: 'https://p0-fake.example.com/1' },
            playResource: { urlList: ['https://v9-fake.example.com/1.mp4'] },
        },
        titleMaterial: [{ title: '数组标题测试', isDynamic: false, materialId: '1900000000000006001', materialSceneType: 0 }],
    };
    const conv = detailCreativeToUpdate(base);
    assert.equal(conv.problem, undefined);
    assert.equal(conv.creative.id, CREATIVE_1);
    assert.equal(conv.creative.titleMaterial.title, '数组标题测试');
    assert.equal(conv.creative.titleMaterial.materialID, '1900000000000006001');
});

test('handles ignored write (ACCEPTED_UNVERIFIED), refusal (FAILED), lost (INDETERMINATE), side-effect, wall(76), login(77), identity(79)', async () => {
    const rIgnore = await go(['--id', AD_CUSTOM, '--bid', '3.0', ...EXEC], freshHeating({ writeMode: 'ignore' }));
    assert.equal(rIgnore.code, 1);
    assert.equal(itemOf(rIgnore).outcome, 'ACCEPTED_UNVERIFIED');

    const rRefuse = await go(['--id', AD_CUSTOM, '--bid', '3.0', ...EXEC], freshHeating({ writeMode: 'refuse' }));
    assert.equal(rRefuse.code, 1);
    assert.equal(itemOf(rRefuse).outcome, 'FAILED');
    assert.equal(rRefuse.waits.length, 0);

    const rLost = await go(['--id', AD_CUSTOM, '--bid', '3.0', ...EXEC], freshHeating({ writeMode: 'lost' }));
    assert.equal(rLost.code, 1);
    assert.equal(itemOf(rLost).outcome, 'INDETERMINATE');

    const rSide = await go(['--id', AD_CUSTOM, '--bid', '3.0', ...EXEC], freshHeating({ writeMode: 'sideEffect' }));
    assert.equal(rSide.code, 1);
    assert.equal(itemOf(rSide).outcome, 'CHANGED_WITH_SIDE_EFFECT');

    const rWall = await go(['--id', AD_CUSTOM, '--bid', '3.0', ...EXEC], freshHeating({ writeMode: 'wall' }));
    assert.equal(rWall.code, 76);

    const rLogin = await go(['--id', AD_CUSTOM, '--bid', '3.0', ...EXEC], freshHeating({ writeMode: 'login' }));
    assert.equal(rLogin.code, 77);

    const rId = await go(['--id', AD_CUSTOM, '--bid', '3.0', '--execute', '--expect-shop-id', OTHER_SHOP], freshHeating());
    assert.equal(rId.code, 79);
    assert.equal(writesOf(rId).length, 0);
});

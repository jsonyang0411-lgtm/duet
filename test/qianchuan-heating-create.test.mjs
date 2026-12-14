import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as heatingCreate from '../src/commands/qianchuan/heating-create.mjs';
import { HEATING_PATHS } from '../src/commands/qianchuan/heating-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, AD_CUSTOM, AWEME_UID, CAMPAIGN_ID, CAMPAIGN_ID_2, EXCLUDE_TAG, FAN_IDS, IDENTITY_PATH, INCLUDE_TAG, ITEM_1, ITEM_2, ITEM_MISSING,
    OTHER_SHOP, SHOP, addHistoryPlans, assertNoSecrets, fakePickerVideo, freshHeating, get, itemOf, makeHeatingGo, post, writesOf,
} from './qianchuan-heating-helpers.mjs';

const go = makeHeatingGo(heatingCreate, 'heating-create');
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

function writeTempSpec(obj) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heating-create-spec-'));
    const file = path.join(dir, 'spec.json');
    fs.writeFileSync(file, JSON.stringify(obj), 'utf8');
    return { file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('help header and options conform to write command contract', () => {
    assert.match(heatingCreate.help.split('\n')[0], /^dy qianchuan heating-create — .+ \(WRITE: a preview unless --execute\)$/);
    assert.equal(Object.hasOwn(heatingCreate.options, 'fields'), false);
    assert.equal(Object.hasOwn(heatingCreate.options, 'format'), false);
    assert.ok(heatingCreate.help.includes('--spec'));
    assert.ok(heatingCreate.help.includes('--mode'));
    assert.ok(heatingCreate.help.includes('--material'));
    assert.ok(heatingCreate.help.includes('seenOnTheWire: false'));
    assert.ok(heatingCreate.help.includes('450-heating-copy.json'));
});

test('usage errors fail with exit 2 before any transport is created', async () => {
    const base = ['--mode', 'custom', '--name', '测试新建计划', '--aweme', AWEME_UID, '--budget', '500', '--bid', '1.34', '--videos', ITEM_1];
    const cases = [
        [[], /--mode is required/],
        [['--mode', 'custom', '--aweme', AWEME_UID, '--budget', '500', '--bid', '1.34', '--videos', ITEM_1], /--name is required/],
        [['--mode', 'custom', '--name', '测试', '--budget', '500', '--bid', '1.34', '--videos', ITEM_1], /--aweme is required/],
        [['--mode', 'custom', '--name', '测试', '--aweme', AWEME_UID, '--budget', '500', '--videos', ITEM_1], /--bid is required/],
        [['--mode', 'nobid', '--name', '测试', '--aweme', AWEME_UID, '--budget', '500', '--bid', '1.34', '--videos', ITEM_1], /--bid is only for --mode custom/],
        [['--mode', 'custom', '--name', '测试', '--aweme', AWEME_UID, '--budget', '100', '--bid', '120', '--videos', ITEM_1], /cannot exceed --budget/],
        [['--mode', 'custom', '--name', '测试', '--aweme', AWEME_UID, '--budget', '500', '--bid', '1.34'], /--videos .* or spec\.creatives is required/],
        [[...base, '--fan-accounts', FAN_IDS.join(',')], /--fan-behaviors is required/],
        [[...base, '--fan-behaviors', 'LIVE_EFFECTIVE_WATCH'], /--fan-behaviors requires/],
        [[...base, '--aavid', 'bad'], /--aavid must be digits/],
        [[...base, '--transport', 'http'], /--transport http is not available/],
        [[...base, '--spec', '/nonexistent-path-heating-spec/x.json'], /cannot read file/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeating(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('custom mode (--mode custom) request body matches 60-heating-custom-publish.json structure verbatim and verifies via baseline diff', async () => {
    const state = freshHeating({ writeMode: 'delay2' });
    const argv = [
        '--mode', 'custom',
        '--name', '测试新建控成本计划',
        '--aweme', AWEME_UID,
        '--campaign', CAMPAIGN_ID,
        '--budget', '500',
        '--bid', '1.34',
        '--videos', `${ITEM_1},${ITEM_2}`,
        '--gender', 'female',
        '--age', '24-30,31-40,41-49',
        '--networks', 'wifi,4g,5g',
        '--fan-accounts', FAN_IDS.join(','),
        '--fan-behaviors', 'GOODS_CARTS_CLICK,GOODS_CARTS_ORDER,SHARED_USER,LIVE_EFFECTIVE_WATCH,LIVE_COMMENT,LIVE_EXCEPTIONAL,LIVE_GOODS_CLICK,LIVE_GOODS_ORDER',
        '--fan-days', '15',
        '--ecom-guest', 'new',
        '--exclude-tags', EXCLUDE_TAG,
        '--exclude-limited-region',
        ...EXEC,
    ];
    const r = await go(argv, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 1);

    const [write] = writesOf(r);
    assertSignedPost(write);
    const body = JSON.parse(write.body);
    assert.deepEqual(Object.keys(body), [
        'orderName', 'campaignID', 'deliveryCmds', 'extra', 'trackUrls',
        'campaignType', 'marGoal', 'campaignScene', 'UTMParams', 'orderChannel',
        'orderSourceTag', 'titleSuggestionUsageLogging',
    ]);
    assert.equal(body.orderName, '测试新建控成本计划');
    assert.equal(body.campaignID, CAMPAIGN_ID);
    assert.equal(body.campaignType, 1);
    assert.equal(body.marGoal, 2);
    assert.equal(body.campaignScene, 8);
    assert.equal(body.orderChannel, 1);
    assert.deepEqual(body.extra, { boundUserID: [AWEME_UID] });

    const cmd = body.deliveryCmds[0];
    assert.deepEqual(cmd.deliveryStrategyCmd, {
        scheduleType: 1,
        weekSchedule: [[], [], [], [], [], [], []],
        externalAction: 492,
        budget: 50000000,
        budgetMode: 0,
        smartBidType: 0,
        bid: 134000,
    });
    assert.deepEqual(cmd.audience, {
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
    });
    assert.equal(cmd.createCreativeInfo.creativeType, 1);
    assert.deepEqual(cmd.createCreativeInfo.creativeSetting, { iesCoreUserId: AWEME_UID, hideInAweme: true, enableComment: true });
    assert.equal(cmd.createCreativeInfo.customCreativeList.length, 2);
    assert.equal(cmd.createCreativeInfo.customCreativeList[0].videoMaterial.awemeItemId, ITEM_1);
    assert.equal(cmd.createCreativeInfo.customCreativeList[0].videoMaterial.teaParams.source, '27');
    assert.equal(cmd.createCreativeInfo.customCreativeList[0].videoMaterial.teaParams.selectFrom, 'drawer');
    assert.equal(cmd.createCreativeInfo.customCreativeList[0].videoMaterial.coverImage.width, 1080);

    const res = r.json();
    assert.equal(itemOf(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(res.createdAdId, state.nextCreatedId);
    assert.equal(res.readBack.reads, 2);
    assert.equal(res.undo, `qianchuan heating-switch --id ${state.nextCreatedId} --to off`);
    assertNoSecrets(r);
});

test('nobid mode (--mode nobid) matches 62-heating-nobid-publish.json and supports --spec JSON + auto-resolved single ad group', async () => {
    const spec = writeTempSpec({
        mode: 'nobid',
        name: '测试新建放量计划',
        awemeId: AWEME_UID,
        budget: '500',
        videos: [ITEM_1],
        audience: {
            audienceType: 2,
            gender: 2,
            age: [3, 4, 5],
            awemeFanAccounts: [...FAN_IDS],
            awemeFanBehaviors: [11, 12],
            awemeFanTimeScope: 1,
            ac: [1, 4, 7],
            ecomGuestType: 1,
            retargetingTagsExclude: [EXCLUDE_TAG],
            qcLimitedRegion: 2,
        },
    });
    try {
        const state = freshHeating({ writeMode: 'returnId' });
        const r = await go(['--spec', spec.file, ...EXEC], state);
        assert.equal(r.code, 0, r.err);
        assert.equal(writesOf(r).length, 1);
        assert.ok(r.seen.includes(get(HEATING_PATHS.adGroups)), 'auto-resolved campaign group via search-ad-group');

        const body = JSON.parse(writesOf(r)[0].body);
        assert.equal(body.campaignID, CAMPAIGN_ID);
        assert.deepEqual(body.deliveryCmds[0].deliveryStrategyCmd, {
            scheduleType: 1,
            startTime: null,
            endTime: null,
            weekSchedule: [[], [], [], [], [], [], []],
            externalAction: 492,
            budget: 50000000,
            budgetMode: 0,
            smartBidType: 7,
            brandHeatingLevel: 0,
        });
        assert.equal(Object.hasOwn(body.deliveryCmds[0].deliveryStrategyCmd, 'bid'), false);
        assert.equal(itemOf(r).outcome, 'VERIFIED_SUCCESS');
        assertNoSecrets(r);
    } finally {
        spec.cleanup();
    }
});

test('preview sends zero writes and redacts aavid and creator IDs in printed request', async () => {
    const argv = ['--mode', 'nobid', '--name', '测试预览计划', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', ITEM_1];
    const r = await go(argv, freshHeating());
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 0);
    assert.equal(r.json().overall, 'PREVIEW_ONLY');
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().request.path, HEATING_PATHS.create);
    assertNoSecrets(r);
});

test('blocks duplicate name, missing video, 0 or >1 ad groups without --campaign', async () => {
    const base = ['--mode', 'nobid', '--aweme', AWEME_UID, '--budget', '500'];

    const rDup = await go([...base, '--name', '测试已存在计划名', '--campaign', CAMPAIGN_ID, '--videos', ITEM_1, ...EXEC], freshHeating());
    assert.equal(rDup.code, 1);
    assert.equal(writesOf(rDup).length, 0);
    assert.match(itemOf(rDup).detail, /already exists/);

    const rMissVid = await go([...base, '--name', '测试缺视频', '--campaign', CAMPAIGN_ID, '--videos', ITEM_MISSING, ...EXEC], freshHeating());
    assert.equal(rMissVid.code, 1);
    assert.equal(writesOf(rMissVid).length, 0);
    assert.match(itemOf(rMissVid).detail, /not found in get-available-video/);

    const rTwoGroups = await go([...base, '--name', '测试多广告组', '--videos', ITEM_1, ...EXEC], freshHeating({
        adGroups: [{ id: CAMPAIGN_ID, name: '组1' }, { id: CAMPAIGN_ID_2, name: '组2' }],
    }));
    assert.equal(rTwoGroups.code, 1);
    assert.equal(writesOf(rTwoGroups).length, 0);
    assert.match(itemOf(rTwoGroups).detail, /pass --campaign/);

    const rNoGroup = await go([...base, '--name', '测试无广告组', '--videos', ITEM_1, ...EXEC], freshHeating({ adGroups: [] }));
    assert.equal(rNoGroup.code, 1);
    assert.equal(writesOf(rNoGroup).length, 0);
    assert.match(itemOf(rNoGroup).detail, /no 直播加热 ad group/);
});

test('handles read-back mismatch (ACCEPTED_UNVERIFIED), refusal, lost, wall(76), login(77), identity(79)', async () => {
    const argv = ['--mode', 'nobid', '--name', '测试容错计划', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', ITEM_1];

    const rMismatch = await go([...argv, ...EXEC], freshHeating({ writeMode: 'wrongBudget' }));
    assert.equal(rMismatch.code, 1);
    assert.equal(itemOf(rMismatch).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(rMismatch.json().readBack.problems[0], /budget read/);

    const rRefuse = await go([...argv, ...EXEC], freshHeating({ writeMode: 'refuse' }));
    assert.equal(rRefuse.code, 1);
    assert.equal(itemOf(rRefuse).outcome, 'FAILED');
    assert.equal(writesOf(rRefuse).length, 1);

    const rLost = await go([...argv, ...EXEC], freshHeating({ writeMode: 'lost' }));
    assert.equal(rLost.code, 1);
    assert.equal(itemOf(rLost).outcome, 'INDETERMINATE');

    const rWall = await go([...argv, ...EXEC], freshHeating({ writeMode: 'wall' }));
    assert.equal(rWall.code, 76);

    const rLogin = await go([...argv, ...EXEC], freshHeating({ writeMode: 'login' }));
    assert.equal(rLogin.code, 77);

    const rId = await go([...argv, '--execute', '--expect-shop-id', OTHER_SHOP], freshHeating());
    assert.equal(rId.code, 79);
    assert.equal(writesOf(rId).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// --material live（直推直播间画面，无短视频；证据等级 B，seenOnTheWire: false）

const expectedLiveCreativeInfo = () => ({
    customCreativeList: [{ imageMode: 166, roomMaterial: { anchor: { ID: AWEME_UID } } }],
    creativeType: 1,
    creativeSetting: { iesCoreUserId: AWEME_UID, enableComment: true },
});

// 预览输出里的 request.body 会把长数字 ID 打码为 '<digits>'
const expectedMaskedLiveCreativeInfo = () => ({
    customCreativeList: [{ imageMode: 166, roomMaterial: { anchor: { ID: '<digits>' } } }],
    creativeType: 1,
    creativeSetting: { iesCoreUserId: '<digits>', enableComment: true },
});

test('material live usage errors fail with exit 2 before any transport is created', async () => {
    const liveBase = ['--material', 'live', '--mode', 'custom', '--name', '测试直推画面', '--aweme', AWEME_UID, '--budget', '500', '--bid', '2'];
    const specCreatives = writeTempSpec({ creatives: [{ videoMaterial: {}, titleMaterial: {} }] });
    const specVideos = writeTempSpec({ videos: [ITEM_1] });
    const specEmptyVideos = writeTempSpec({ videos: [] });
    const specEmptyStrVideos = writeTempSpec({ videos: '' });
    const specNullVideos = writeTempSpec({ videos: null });
    try {
        const cases = [
            [['--material', 'bogus', ...liveBase.slice(2)], /--material must be live/],
            [['--material', 'video', ...liveBase.slice(2)], /--videos .* or spec\.creatives is required/],
            [[...liveBase, '--videos', ITEM_1], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--videos', ''], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--spec', specCreatives.file], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--spec', specVideos.file], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--spec', specEmptyVideos.file], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--spec', specEmptyStrVideos.file], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--spec', specNullVideos.file], /cannot be combined with --videos, spec\.videos or spec\.creatives/],
            [[...liveBase, '--hide-in-aweme', 'off'], /--hide-in-aweme only applies to --material video/],
            [[...liveBase, '--enable-comment', 'off'], /--enable-comment only applies to --material video/],
            [[...liveBase, '--enable-comment', 'on'], /--enable-comment only applies to --material video/],
            [[...liveBase, '--max-video-pages', '2'], /--max-video-pages only applies to --material video/],
        ];
        for (const [argv, pattern] of cases) {
            const r = await go(argv, freshHeating(), { expectMade: 0 });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.err, pattern, argv.join(' '));
            assert.deepEqual(r.seen, []);
        }
    } finally {
        specCreatives.cleanup();
        specVideos.cleanup();
        specEmptyVideos.cleanup();
        specEmptyStrVideos.cleanup();
        specNullVideos.cleanup();
    }
});

test('material live + --mode custom + --include-tags builds verified live-room body, skips get-available-video, and verifies via list_ads_required', async () => {
    const argv = [
        '--material', 'live',
        '--mode', 'custom',
        '--name', '测试直推直播间控成本',
        '--aweme', AWEME_UID,
        '--campaign', CAMPAIGN_ID,
        '--budget', '500',
        '--bid', '2',
        '--include-tags', INCLUDE_TAG,
    ];

    // 1. 预览（不加 --execute）：0 写、不阻塞、不触发 get-available-video
    const prev = await go(argv, freshHeating());
    assert.equal(prev.code, 0, prev.err);
    assert.equal(prev.json().overall, 'PREVIEW_ONLY');
    assert.equal(prev.json().platformWrites, 0);
    assert.equal(itemOf(prev).blocked, false);
    assert.equal(prev.seen.includes(get(HEATING_PATHS.videos)), false, 'live material must not scan get-available-video');
    assert.deepEqual(prev.json().request.body.deliveryCmds[0].createCreativeInfo, expectedMaskedLiveCreativeInfo());
    assert.equal(prev.json().evidence.grade, 'B');
    assert.equal(prev.json().evidence.seenOnTheWire, false);
    assertNoSecrets(prev);

    // 2. 离线模拟 --execute：写后 list_ads_required 读回校验 smartBidType / budget / bid
    const state = freshHeating({ writeMode: 'delay2' });
    const r = await go([...argv, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.seen.includes(get(HEATING_PATHS.videos)), false, 'execute with live material must not call get-available-video');
    assert.equal(r.json().videoSearch, undefined);

    const [write] = writesOf(r);
    assertSignedPost(write);
    const body = JSON.parse(write.body);
    const cmd = body.deliveryCmds[0];
    assert.deepEqual(cmd.createCreativeInfo, expectedLiveCreativeInfo());
    assert.equal(Object.hasOwn(cmd.createCreativeInfo.creativeSetting, 'hideInAweme'), false);
    assert.equal(Object.hasOwn(cmd.createCreativeInfo, 'proceduralCreative'), false);
    assert.deepEqual(cmd.deliveryStrategyCmd, {
        scheduleType: 1,
        weekSchedule: [[], [], [], [], [], [], []],
        externalAction: 492,
        budget: 50000000,
        budgetMode: 0,
        smartBidType: 0,
        bid: 200000,
    });
    assert.deepEqual(cmd.audience, {
        audienceType: 2,
        district: 'all',
        qcLimitedRegion: 0,
        gender: 0,
        age: [],
        actionInterestType: 1,
        smartInterestAction: 1,
        awemeFanBehaviors: [],
        awemeFanCategories: [],
        awemeFanAccounts: [],
        awemeFanTimeScope: 1,
        ac: [],
        ecomGuestType: 0,
        customCrowdEnabled: 1,
        retargetingTags: [INCLUDE_TAG],
        retargetingTagsExclude: [],
        name: '',
        desc: '',
    });
    assert.deepEqual(cmd.promotionObjectCmd, { iesCoreUserId: AWEME_UID });
    assert.deepEqual(body.extra, { boundUserID: [AWEME_UID] });

    const res = r.json();
    assert.equal(itemOf(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(res.requested.material, 'live');
    assert.equal(res.requested.creativeType, 1);
    assert.equal(res.requested.videoCount, 0);
    assert.deepEqual(res.requested.videoItemIds, []);
    assert.equal(res.requested.includeTagCount, 1);
    assert.equal(res.readBack.plan.mode.code, 0);
    assert.equal(res.readBack.plan.budgetYuan, 500);
    assert.equal(res.readBack.plan.bidYuan, 2);
    assert.equal(res.readBack.plan.creativeType, 1);
    // 直接核对假平台落库状态：确为直播间画面创意，且自定义人群包已写入
    const stored = state.plans.find((p) => p.id === state.nextCreatedId);
    assert.equal(stored.customCreative.length, 1);
    assert.equal(stored.customCreative[0].imageMode, 166);
    assert.equal(stored.customCreative[0].roomMaterial.anchor.ID, AWEME_UID);
    assert.equal(stored.customCreative[0].videoMaterial, undefined);
    assert.deepEqual(stored.audience.retargetingTags, [INCLUDE_TAG]);
    assert.equal(stored.audience.customCrowdEnabled, 1);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assertNoSecrets(r);
});

test('material live + --mode nobid works via CLI flag and via spec.material, skipping video scan', async () => {
    const cliArgv = [
        '--material', 'live', '--mode', 'nobid', '--name', '测试直推直播间放量', '--aweme', AWEME_UID,
        '--campaign', CAMPAIGN_ID, '--budget', '500', '--include-tags', INCLUDE_TAG, '--exclude-tags', EXCLUDE_TAG,
    ];
    const rCli = await go([...cliArgv, ...EXEC], freshHeating({ writeMode: 'returnId' }));
    assert.equal(rCli.code, 0, rCli.err);
    assert.equal(rCli.seen.includes(get(HEATING_PATHS.videos)), false);
    const body = JSON.parse(writesOf(rCli)[0].body);
    assert.deepEqual(body.deliveryCmds[0].createCreativeInfo, expectedLiveCreativeInfo());
    assert.deepEqual(body.deliveryCmds[0].deliveryStrategyCmd, {
        scheduleType: 1,
        startTime: null,
        endTime: null,
        weekSchedule: [[], [], [], [], [], [], []],
        externalAction: 492,
        budget: 50000000,
        budgetMode: 0,
        smartBidType: 7,
        brandHeatingLevel: 0,
    });
    assert.equal(body.deliveryCmds[0].audience.customCrowdEnabled, 1);
    assert.deepEqual(body.deliveryCmds[0].audience.retargetingTags, [INCLUDE_TAG]);
    assert.deepEqual(body.deliveryCmds[0].audience.retargetingTagsExclude, [EXCLUDE_TAG]);
    assert.equal(itemOf(rCli).outcome, 'VERIFIED_SUCCESS');
    assert.equal(rCli.json().evidence.grade, 'B');

    const spec = writeTempSpec({
        material: 'live',
        mode: 'nobid',
        name: '测试直推直播间规格放量',
        awemeId: AWEME_UID,
        budget: '500',
    });
    try {
        const rSpec = await go(['--spec', spec.file, ...EXEC], freshHeating());
        assert.equal(rSpec.code, 0, rSpec.err);
        assert.equal(rSpec.seen.includes(get(HEATING_PATHS.videos)), false);
        const specBody = JSON.parse(writesOf(rSpec)[0].body);
        assert.equal(specBody.campaignID, CAMPAIGN_ID);
        assert.deepEqual(specBody.deliveryCmds[0].createCreativeInfo, expectedLiveCreativeInfo());
        assert.equal(itemOf(rSpec).outcome, 'VERIFIED_SUCCESS');
        assert.equal(rSpec.json().requested.material, 'live');
        assertNoSecrets(rSpec);
    } finally {
        spec.cleanup();
    }
});

test('omitting --material with --videos keeps video mode (grade A) and full custom audience options work with --material live', async () => {
    const rVideo = await go(['--mode', 'nobid', '--name', '测试默认视频', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', ITEM_1, ...EXEC], freshHeating());
    assert.equal(rVideo.code, 0, rVideo.err);
    assert.equal(rVideo.json().requested.material, 'video');
    assert.equal(rVideo.json().evidence.grade, 'A');
    assert.equal(rVideo.json().evidence.seenOnTheWire, true);

    // 短视频缺失封面时仍按原逻辑阻塞（--material video 不放宽）
    const rBadVideo = await go(
        ['--material', 'video', '--mode', 'nobid', '--name', '测试缺封面', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', ITEM_2, ...EXEC],
        freshHeating({ pickerVideos: [fakePickerVideo(ITEM_2, 2, { imageUrl: null })] }),
    );
    assert.equal(rBadVideo.code, 1);
    assert.equal(writesOf(rBadVideo).length, 0);

    // 直推直播间画面可搭配性别、年龄、网络、达人、新客、排除限投地区等全部自定义定向
    const rFull = await go([
        '--material', 'live', '--mode', 'custom', '--name', '测试直推全定向', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID,
        '--budget', '500', '--bid', '2', '--gender', 'female', '--age', '24-30,31-40', '--networks', 'wifi,5g',
        '--fan-accounts', FAN_IDS.join(','), '--fan-behaviors', 'LIVE_EFFECTIVE_WATCH', '--ecom-guest', 'new',
        '--include-tags', INCLUDE_TAG, '--exclude-limited-region', ...EXEC,
    ], freshHeating());
    assert.equal(rFull.code, 0, rFull.err);
    const aud = JSON.parse(writesOf(rFull)[0].body).deliveryCmds[0].audience;
    assert.equal(aud.audienceType, 2);
    assert.equal(aud.gender, 2);
    assert.deepEqual(aud.age, [3, 4]);
    assert.deepEqual(aud.ac, [1, 7]);
    assert.deepEqual(aud.awemeFanAccounts, [...FAN_IDS]);
    assert.deepEqual(aud.awemeFanBehaviors, [6]);
    assert.equal(aud.ecomGuestType, 1);
    assert.equal(aud.qcLimitedRegion, 2);
    assert.equal(aud.customCrowdEnabled, 1);
    assert.deepEqual(aud.retargetingTags, [INCLUDE_TAG]);
    assert.equal(itemOf(rFull).outcome, 'VERIFIED_SUCCESS');
});

// ---------------------------------------------------------------------------------------------------------------------
// 审核修复：用法自洽、写后详情核对素材形态、历史计划多于 500 条时按应答 adId 精确读回

test('P2-7: an unknown --spec key, or --audience-type smart with any custom targeting, is a usage error before any transport', async () => {
    const base = ['--mode', 'custom', '--name', '测试用法', '--aweme', AWEME_UID, '--budget', '500', '--bid', '1.34', '--videos', ITEM_1];
    const specTypo = writeTempSpec({ budgett: 900, budget: '600' });
    const specSmart = writeTempSpec({ audience: { audienceType: 1, gender: 2 } });
    try {
        const cases = [
            [[...base, '--spec', specTypo.file], /unknown key\(s\) "budgett"/],
            [[...base, '--audience-type', 'smart', '--gender', 'female'], /--audience-type smart cannot be combined with custom targeting/],
            [[...base, '--audience-type', 'smart', '--age', '24-30'], /--audience-type smart cannot be combined with custom targeting/],
            [[...base, '--audience-type', 'smart', '--include-tags', INCLUDE_TAG], /--audience-type smart cannot be combined with custom targeting/],
        ];
        for (const [argv, pattern] of cases) {
            const r = await go(argv, freshHeating(), { expectMade: 0 });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.err, pattern, argv.join(' '));
            assert.deepEqual(r.seen, []);
        }
    } finally {
        specTypo.cleanup();
        specSmart.cleanup();
    }
    // smart 不带任何自定义定向、custom 带定向照常可以预览
    const rSmart = await go([...base, '--audience-type', 'smart'], freshHeating());
    assert.equal(rSmart.code, 0, rSmart.err);
    const rCustom = await go([...base, '--audience-type', 'custom', '--gender', 'female'], freshHeating());
    assert.equal(rCustom.code, 0, rCustom.err);
});

test('A6: after the write the new plan detail is read once; --material live that landed as videos (or no live creative), or videos that did not all land, is not VERIFIED_SUCCESS', async () => {
    const live = ['--material', 'live', '--mode', 'custom', '--name', '测试直推落地核对', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--bid', '2', ...EXEC];
    const ok = await go(live, freshHeating());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(itemOf(ok).outcome, 'VERIFIED_SUCCESS');
    assert.ok(ok.seen.includes(get(HEATING_PATHS.detail)), 'the new plan detail is read after the write');

    const stLive = freshHeating({ writeMode: 'liveAsVideo' });
    const rLive = await go(live, stLive);
    assert.equal(rLive.code, 1);
    assert.notEqual(itemOf(rLive).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writesOf(rLive).length, 1, 'the write is sent once and never repeated');
    assert.ok(rLive.json().readBack.problems.some((p) => /直推直播间画面|roomMaterial\.anchor/.test(p)), JSON.stringify(rLive.json().readBack.problems));

    const video = ['--mode', 'nobid', '--name', '测试视频落地核对', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', `${ITEM_1},${ITEM_2}`, ...EXEC];
    const rVideoOk = await go(video, freshHeating());
    assert.equal(rVideoOk.code, 0, rVideoOk.err);
    assert.equal(itemOf(rVideoOk).outcome, 'VERIFIED_SUCCESS');

    const rDrop = await go(video, freshHeating({ writeMode: 'dropVideos' }));
    assert.equal(rDrop.code, 1);
    assert.notEqual(itemOf(rDrop).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writesOf(rDrop).length, 1);
    assert.ok(rDrop.json().readBack.problems.some((p) => /requested video itemId/.test(p)), JSON.stringify(rDrop.json().readBack.problems));
});

test('A6: more than 500 plans with an adId in the answer verifies by ONE ad_iDs read; without the adId the incomplete list stays ACCEPTED_UNVERIFIED', async () => {
    const argv = ['--mode', 'nobid', '--name', '测试大量历史', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', ITEM_1, ...EXEC];

    const stId = addHistoryPlans(freshHeating({ writeMode: 'returnId' }), 510);
    const rId = await go(argv, stId);
    assert.equal(rId.code, 0, rId.err);
    assert.equal(itemOf(rId).outcome, 'VERIFIED_SUCCESS');
    assert.equal(rId.json().createdAdId, stId.nextCreatedId);
    const writeAt = rId.sent.findIndex((s) => s.path === HEATING_PATHS.create);
    const listAfter = rId.sent.slice(writeAt + 1).filter((s) => s.path === HEATING_PATHS.list);
    assert.equal(listAfter.length, 1, 'one list read after the write');
    assert.equal(JSON.parse(listAfter[0].body).ad_iDs, stId.nextCreatedId, 'read by the returned id');

    const rNoId = await go(argv, addHistoryPlans(freshHeating(), 510));
    assert.equal(rNoId.code, 1);
    assert.equal(itemOf(rNoId).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(rNoId.json().readBack.problems[0], /not complete/);

    // 应答里的 id 不是计划 ID：按 id 读不到，退回基线差分（基线完整时仍能找到新计划）
    const rOther = await go(argv, freshHeating({ writeMode: 'returnOtherId' }));
    assert.equal(rOther.code, 0, rOther.err);
    assert.equal(itemOf(rOther).outcome, 'VERIFIED_SUCCESS');
});

test('an adId in the create answer that reads as another plan (another name) is never taken as the new plan: verify falls back to the baseline diff and the foreign id never reaches createdAdId or undo', async () => {
    const argv = ['--mode', 'nobid', '--name', '测试应答别人的计划', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--videos', ITEM_1, ...EXEC];

    // 平台建好了新计划，应答却带着一个已有的、另一个名字的计划 id：按基线差分找到真正的新计划
    const st = freshHeating({ answerAdId: AD_CUSTOM });
    const r = await go(argv, st);
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 1, 'the write is sent once');
    assert.equal(itemOf(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().createdAdId, st.nextCreatedId);
    assert.equal(r.json().undo, `qianchuan heating-switch --id ${st.nextCreatedId} --to off`);
    assert.doesNotMatch(JSON.stringify(r.json().undo), new RegExp(AD_CUSTOM));

    // 平台没建出来，应答带着另一个名字的计划 id：不判成功，不给那个 id 的 undo
    const stIgnored = freshHeating({ answerAdId: AD_CUSTOM, writeMode: 'ignore' });
    const rIgnored = await go(argv, stIgnored);
    assert.equal(rIgnored.code, 1);
    assert.equal(writesOf(rIgnored).length, 1, 'the write is sent once and never repeated');
    assert.notEqual(itemOf(rIgnored).outcome, 'VERIFIED_SUCCESS');
    assert.equal(Object.hasOwn(rIgnored.json(), 'createdAdId'), false);
    assert.match(rIgnored.json().undo, /heating-list to find the new plan id/);
    assert.doesNotMatch(rIgnored.out, new RegExp(`--id ${AD_CUSTOM}`));
    assert.ok(rIgnored.json().readBack.problems.some((p) => /does not carry the requested name/.test(p)), JSON.stringify(rIgnored.json().readBack.problems));
});

test('observeCreatedHeating: an entry read by the answered id under another name is not taken', () => {
    const entry = { row: { id: AD_CUSTOM, name: '别的计划名', mode: { code: 7 } }, raw: { budget: '50000000' } };
    const obs = heatingCreate.observeCreatedHeating({ expected: { name: '测试新计划', smartBidType: 7, budgetUnits: 50000000, bidUnits: null }, returnedAdId: AD_CUSTOM, entry });
    assert.equal(obs.plan, null);
    assert.match(obs.problems[0], /does not carry the requested name/);
});

test('A6: --material live that landed as 直推画面 but with another 抖音号 (or no 抖音号) on roomMaterial.anchor is not VERIFIED_SUCCESS', async () => {
    const live = ['--material', 'live', '--mode', 'custom', '--name', '测试直推主播核对', '--aweme', AWEME_UID, '--campaign', CAMPAIGN_ID, '--budget', '500', '--bid', '2', ...EXEC];
    for (const mode of ['otherAnchor', 'noAnchor']) {
        const r = await go(live, freshHeating({ writeMode: mode }));
        assert.equal(r.code, 1, mode);
        assert.notEqual(itemOf(r).outcome, 'VERIFIED_SUCCESS', mode);
        assert.equal(writesOf(r).length, 1, mode);
        const problems = r.json().readBack.problems;
        assert.ok(problems.some((p) => /roomMaterial\.anchor/.test(p)), `${mode}: ${JSON.stringify(problems)}`);
        assert.ok(!problems.some((p) => /does not read as a 直推直播间画面/.test(p)), `${mode}: it did land as 直推画面: ${JSON.stringify(problems)}`);
    }
});

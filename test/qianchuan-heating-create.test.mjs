import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as heatingCreate from '../src/commands/qianchuan/heating-create.mjs';
import { HEATING_PATHS } from '../src/commands/qianchuan/heating-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, AWEME_UID, CAMPAIGN_ID, CAMPAIGN_ID_2, EXCLUDE_TAG, FAN_IDS, IDENTITY_PATH, ITEM_1, ITEM_2, ITEM_MISSING, OTHER_SHOP, SHOP,
    assertNoSecrets, freshHeating, get, itemOf, makeHeatingGo, post, writesOf,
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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatingList from '../src/commands/qianchuan/heating-list.mjs';
import { HEATING_METRICS, HEATING_PATHS } from '../src/commands/qianchuan/heating-common.mjs';
import { LIST_OUTPUT_OPTIONS } from '../src/list-output.mjs';
import {
    AAVID, AD_CUSTOM, AD_DELETED, AD_NOBID, AD_PAUSED, CAMPAIGN_ID, OTHER_SHOP, SHOP,
    assertNoSecrets, fakeHeatingPlan, freshHeating, makeHeatingGo, post,
} from './qianchuan-heating-helpers.mjs';

const go = makeHeatingGo(heatingList, 'heating-list');

test('help header and shared list-output contract match repository guards', () => {
    const first = heatingList.help.split('\n')[0];
    assert.match(first, /^dy qianchuan heating-list — .+ \(read only\)$/);
    assert.equal(heatingList.options.fields, LIST_OUTPUT_OPTIONS.fields);
    assert.equal(heatingList.options.format, LIST_OUTPUT_OPTIONS.format);
    assert.equal(Object.hasOwn(heatingList.options, 'execute'), false);
    assert.match(heatingList.help, /--fields <[^>]+>/);
    assert.match(heatingList.help, /--format <f>/);
    assert.ok(heatingList.help.includes('ndjson'));
    assert.ok(heatingList.help.includes('有效看播数'));
    assert.ok(heatingList.help.includes('有效看播成本'));
    assert.ok(heatingList.help.includes('有效看播率'));
});

test('usage errors fail with exit 2 before creating any transport', async () => {
    const cases = [
        [['--aavid', 'bad'], /--aavid must be digits/],
        [['--mode', 'unknown'], /--mode must be all, custom or nobid/],
        [['--status', 'paused'], /--status must be all or all-including-deleted/],
        [['--date', '2026-13-40'], /date|YYYY-MM-DD/i],
        [['--id', 'not-digits'], /not a valid digit id/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeating(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('reads list_ads_required with campaign_scene 8, modules 6,7,8,10,11 and all 8 metrics including effective-view fields', async () => {
    const r = await go(['--date', '2026-12-03'], freshHeating());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [post(HEATING_PATHS.list)]);

    const sentBody = JSON.parse(r.sent[0].body);
    assert.equal(sentBody.campaign_scene, '8');
    assert.equal(sentBody.dataSetKey, 'cm_prom_room_feed_preheat_new');
    assert.equal(sentBody.modules, '6,7,8,10,11');
    assert.equal(sentBody.discardTotalNum, 0);
    assert.equal(sentBody.mar_goal, 2);
    assert.equal(sentBody.campaign_type, 1);
    assert.equal(sentBody.start_time, '2026-12-03 00:00:00');
    assert.equal(sentBody.end_time, '2026-12-03 23:59:59');
    assert.equal(sentBody.metrics, HEATING_METRICS.join(','));
    assert.equal(sentBody.aavid, AAVID);

    const res = r.json();
    assert.equal(res.command, 'heating-list');
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.equal(res.rows.length, 3);

    const custom = res.rows.find((row) => row.id === AD_CUSTOM);
    assert.equal(custom.mode.name, 'custom');
    assert.equal(custom.mode.code, 0);
    assert.equal(custom.status.switch, 'on');
    assert.equal(custom.budgetYuan, 500);
    assert.equal(custom.bidYuan, 1.34);
    assert.equal(custom.campaign.id, CAMPAIGN_ID);
    assert.equal(custom.metrics.cost.value, 123.45);
    assert.equal(custom.metrics.show.value, 2500);
    assert.equal(custom.metrics.click.value, 90);
    assert.equal(custom.metrics.ctr.valueStr, '3.60%');
    assert.equal(custom.metrics.cpm.value, 49.38);
    assert.equal(custom.metrics.effectiveViewCount.value, 45);
    assert.equal(custom.metrics.effectiveViewCost.value, 2.74);
    assert.equal(custom.metrics.effectiveViewRate.valueStr, '50.00%');

    const nobid = res.rows.find((row) => row.id === AD_NOBID);
    assert.equal(nobid.mode.name, 'nobid');
    assert.equal(nobid.bidYuan, null);
    assert.equal(nobid.status.switch, 'off');
    assertNoSecrets(r);
});

test('supports --mode, --id, --status all-including-deleted, --raw and multi-page paging', async () => {
    const state = freshHeating();
    state.plans.push(fakeHeatingPlan(AD_DELETED, { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' }));

    const rCustom = await go(['--mode', 'custom'], state);
    assert.equal(rCustom.code, 0, rCustom.err);
    assert.deepEqual(rCustom.json().rows.map((x) => x.id), [AD_CUSTOM, AD_PAUSED]);

    const rById = await go(['--id', AD_NOBID], state);
    assert.equal(rById.code, 0, rById.err);
    assert.deepEqual(rById.json().rows.map((x) => x.id), [AD_NOBID]);
    assert.equal(JSON.parse(rById.sent[0].body).ad_iDs, AD_NOBID);

    const rDel = await go(['--status', 'all-including-deleted', '--page-size', '2'], state);
    assert.equal(rDel.code, 0, rDel.err);
    assert.equal(rDel.json().pages, 2);
    assert.equal(rDel.json().rows.length, 4);
    assert.ok(rDel.json().rows.some((x) => x.id === AD_DELETED));

    const rRaw = await go(['--id', AD_CUSTOM, '--raw'], state);
    assert.equal(rRaw.code, 0, rRaw.err);
    assert.equal(rRaw.json().rows[0].smartBidType, 0);
    assert.ok(rRaw.json().rows[0].stats.metrics.brandQianchuanEffectiveViewConvertCount);
});

test('missing adStatsMap keeps metrics null instead of fabricating zeros', async () => {
    const state = freshHeating({ statsMapMissing: true });
    const r = await go(['--id', AD_CUSTOM], state);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.statsMapMissing, true);
    assert.equal(res.rows[0].metrics.cost.value, null);
    assert.equal(res.rows[0].metrics.effectiveViewCount.value, null);
    assert.match(r.err, /adStatsMap was absent/);
});

test('stops immediately on wall (76), login expired (77), and identity mismatch (79)', async () => {
    const rWall = await go([], freshHeating({ listMode: 'wall' }));
    assert.equal(rWall.code, 76);
    assert.equal(rWall.sent.length, 1);

    const rLogin = await go([], freshHeating({ listMode: 'login' }));
    assert.equal(rLogin.code, 77);
    assert.equal(rLogin.sent.length, 1);

    const rIdBad = await go(['--expect-shop-id', OTHER_SHOP], freshHeating({ shop: SHOP }));
    assert.equal(rIdBad.code, 79);
    assert.equal(rIdBad.sent.length, 1);
});

test('A7: a 放量投放 row has no bid: a "0" (or missing) bid reads null, never 0 yuan; a 控成本 bid is unchanged', async () => {
    const state = freshHeating();
    state.plans.find((p) => p.id === AD_NOBID).bid = '0';
    const r = await go(['--status', 'all'], state);
    assert.equal(r.code, 0, r.err);
    const rows = r.json().rows;
    const nobid = rows.find((row) => row.id === AD_NOBID);
    assert.equal(nobid.bid, null);
    assert.equal(nobid.bidYuan, null);
    const custom = rows.find((row) => row.id === AD_CUSTOM);
    assert.equal(custom.bid, '134000');
    assert.equal(custom.bidYuan, 1.34);
});

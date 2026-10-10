import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as activityList from '../src/commands/compass/activity-list.mjs';
import * as aftersalesCore from '../src/commands/compass/aftersales-core.mjs';
import * as aftersalesHandling from '../src/commands/compass/aftersales-handling.mjs';
import * as aftersalesOperators from '../src/commands/compass/aftersales-operators.mjs';
import * as aftersalesProducts from '../src/commands/compass/aftersales-products.mjs';
import * as competitorMine from '../src/commands/compass/competitor-mine.mjs';
import * as coreCrowd from '../src/commands/compass/core-crowd.mjs';
import * as customerCore from '../src/commands/compass/customer-core.mjs';
import * as customerIntent from '../src/commands/compass/customer-intent.mjs';
import * as customerIntentDetail from '../src/commands/compass/customer-intent-detail.mjs';
import * as customerStaff from '../src/commands/compass/customer-staff.mjs';
import * as experienceMetrics from '../src/commands/compass/experience-metrics.mjs';
import * as experienceRights from '../src/commands/compass/experience-rights.mjs';
import * as experienceScore from '../src/commands/compass/experience-score.mjs';
import * as promotionCoupons from '../src/commands/compass/promotion-coupons.mjs';
import * as promotionData from '../src/commands/compass/promotion-data.mjs';
import * as promotionReview from '../src/commands/compass/promotion-review.mjs';
import * as rankShop from '../src/commands/compass/rank-shop.mjs';
import * as rankVideo from '../src/commands/compass/rank-video.mjs';
import * as talentAudience from '../src/commands/compass/talent-audience.mjs';
import * as talentList from '../src/commands/compass/talent-list.mjs';
import * as talentOverview from '../src/commands/compass/talent-overview.mjs';
import * as talentSearch from '../src/commands/compass/talent-search.mjs';
import * as videoAuthors from '../src/commands/compass/video-authors.mjs';
import * as videoCore from '../src/commands/compass/video-core.mjs';
import * as videoDistribution from '../src/commands/compass/video-distribution.mjs';
import * as videoFlowSource from '../src/commands/compass/video-flow-source.mjs';
import * as videoList from '../src/commands/compass/video-list.mjs';
import * as videoProducts from '../src/commands/compass/video-products.mjs';
import * as videoSupply from '../src/commands/compass/video-supply.mjs';
import * as videoTop from '../src/commands/compass/video-top.mjs';
import * as videoHotspot from '../src/commands/compass/video-hotspot.mjs';
import * as videoTrend from '../src/commands/compass/video-trend.mjs';
import { fakeTransport, run } from './compass-analysis-harness.mjs';

// The request HEADERS of every 罗盘 read command of this loop, per endpoint, as the page's own captured requests carry them (2026-09-28). The rule: a command sends the app's headers for an
// endpoint exactly when the captured requests of THAT endpoint carry them —
//   both  x-e2e-platform: compass + Agw-Js-Conv: str   (135 of the 210 captured 罗盘 API endpoints, among them every endpoint of the video, promise, promotion-review, competitor-analysis
//                                                        and activity commands)
//   conv  Agw-Js-Conv: str alone                       (60 of 210: the talent and crowd endpoints, the aftersales operator table)
//   none                                               (15 of 210: the governance / experience endpoints)
//   data  X-Ecom-Platform-Source: helpdesk|compass + Agw-Js-Conv: str   (the marketing-data endpoints)
// The answer of every run here is junk on purpose: the request is recorded before the answer is read, so the command fails (SCHEMA_MISMATCH) after the ONE request this checks. The
// wave-1 read commands (not this loop's) send none of these headers; that difference is a decision for the integrator (the handoff lists the endpoints).

const APP = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];
const CONV = [['Agw-Js-Conv', 'str']];
const NONE = [];
const DATA = [['X-Ecom-Platform-Source', 'helpdesk|compass'], ['Agw-Js-Conv', 'str']];
const ID = '1000000000000000001';

const TABLE = [
    ['activity-list', activityList, [], APP],
    ['aftersales-core', aftersalesCore, [], APP],
    ['aftersales-handling', aftersalesHandling, [], APP],
    ['aftersales-operators', aftersalesOperators, [], CONV],
    ['aftersales-products', aftersalesProducts, [], APP],
    ['aftersales-products', aftersalesProducts, ['--product-id', ID], APP],
    ['competitor-mine', competitorMine, [], APP],
    ['core-crowd', coreCrowd, ['--part', 'overview'], CONV],
    ['core-crowd', coreCrowd, ['--part', 'features'], CONV],
    ['customer-core', customerCore, [], APP],
    ['customer-intent', customerIntent, [], APP],
    ['customer-intent-detail', customerIntentDetail, [], APP],
    ['customer-staff', customerStaff, [], APP],
    ['experience-metrics', experienceMetrics, [], NONE],
    ['experience-rights', experienceRights, [], NONE],
    ['experience-score', experienceScore, [], NONE],
    ['promotion-coupons', promotionCoupons, [], DATA],
    ['promotion-data', promotionData, ['--part', 'summary'], DATA],
    ['promotion-data', promotionData, ['--part', 'trend', '--source', 'coupon'], DATA],
    ...['index', 'overview', 'trend', 'activities'].map((part) => ['promotion-review', promotionReview, ['--part', part], APP]),
    ['talent-audience', talentAudience, ['--part', 'cards'], CONV],
    ['talent-audience', talentAudience, ['--part', 'top'], CONV],
    ['talent-list', talentList, [], CONV],
    ['talent-overview', talentOverview, ['--part', 'cards'], CONV],
    ['talent-overview', talentOverview, ['--part', 'top'], CONV],
    ['talent-search', talentSearch, ['--part', 'cards'], CONV],
    ['talent-search', talentSearch, ['--part', 'keywords'], CONV],
    ['video-authors', videoAuthors, [], APP],
    ...['overview', 'account'].flatMap((scope) => [
        ['video-core', videoCore, ['--scope', scope], APP],
        ['video-distribution', videoDistribution, ['--scope', scope], APP],
        ['video-products', videoProducts, ['--scope', scope], APP],
        ['video-supply', videoSupply, ['--scope', scope], APP],
        ['video-trend', videoTrend, ['--scope', scope], APP],
    ]),
    ['video-flow-source', videoFlowSource, [], APP],
    ['video-list', videoList, [], APP],
];

for (const [command, mod, argv, expected] of TABLE) {
    test(`${command} ${argv.join(' ')}`.trim() + `: the request carries ${expected.length === 0 ? 'no app header' : expected.map(([k]) => k).join(' + ')}, as the page's own request for that endpoint does`, async () => {
        // a command that reads its page's date picker first (aftersales-handling …) has that read answered; the junk answer is for its own request
        const fake = fakeTransport(() => ({ st: 0, msg: '', code: 0, data: {} }), { picker: true });
        const r = await run(['compass', command, ...argv], fake, { compass: { [command]: mod } });
        assert.equal(r.code, 1, `${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, 'the junk answer is refused after the request was made');
        assert.equal(fake.sent.length, 1);
        assert.deepEqual(fake.sent[0].headers, expected);
        assert.equal(fake.sent[0].method, 'GET');
    });
}

// The default-category lookup (GET cate_list) a board command makes before its own request. All 18 captured cate_list requests carry BOTH app headers (x-e2e-platform and Agw-Js-Conv), so the
// two overview commands of this loop, whose own board request carries them too, send them on the lookup as well (finding F-CP-EV-3). The wave-1 rank commands — sampled live without the
// headers, and not this loop's — keep sending none; that difference stays the integrator's decision (the note at the top of this file). The junk answer ends each run after the lookup.
for (const [command, mod, expected] of [['video-top', videoTop, APP], ['video-hotspot', videoHotspot, APP], ['rank-shop', rankShop, NONE], ['rank-video', rankVideo, NONE]]) {
    test(`${command}: the default-category lookup (cate_list) carries ${expected.length === 0 ? 'no app header (the wave-1 request, unchanged)' : 'both app headers, as all 18 captured cate_list requests do'}`, async () => {
        // a board that reads its page's date picker first (runRankBoard's spec.picker) has that read answered; the junk answer ends the run at the category lookup
        const fake = fakeTransport(() => ({ st: 0, msg: '', code: 0, data: {} }), { picker: true });
        const r = await run(['compass', command], fake, { compass: { [command]: mod } });
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.equal(fake.sent.length, 1, 'the lookup is the only request: its junk answer ends the run');
        assert.equal(new URL(fake.sent[0].url).pathname, '/compass_api/config_center/category/cate_list');
        assert.equal(fake.sent[0].method, 'GET');
        assert.deepEqual(fake.sent[0].headers, expected);
    });
}

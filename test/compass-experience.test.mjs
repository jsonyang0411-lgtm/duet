import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as experience from '../src/commands/compass/experience-score.mjs';
import { PATHS, QUERIES, overviewOf, trendOf } from '../src/commands/compass/experience-score.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';

// `compass experience-score` against a stand-in platform. Every number and text is made up; the shapes are the ones the 2026-09-28
// captures of the 体验分 page showed. Every field of a fixture block holds its OWN value, so a reader that took one for another
// would show a different figure.
const COMMANDS = { compass: { 'experience-score': experience } };

function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return {
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
}

/** Every run also checks the lifecycle: what a run opens it closes, and a usage error opens nothing. */
async function run(argv, fake) {
    const out = [];
    const err = [];
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

// 2026-09-29 08:00:00 Beijing time, as the epoch seconds the platform's update_time reads as (a 10-digit number in the capture).
const UPDATE = Date.parse('2026-09-29T08:00:00+08:00') / 1000;
const envelope = (data) => ({ st: 0, code: 0, msg: '', data, page: 0, size: 0, total: 0 });
const block = (score, rise, weight, masked = false, extra = {}) => ({ score, rise_than_yesterday: rise, is_mask_detail: masked, weight, ...extra });
const labels = { intervene_label_info: { is_transfer_xinjiang_shop: false, is_dajian_shop: false } };

const overviewData = () => ({
    category: '测试类目', industry_brand_type: 4, has_data: true, score_type: 2,
    done_info: { update_time: UPDATE, done_date: '20260928' },
    formal_score_info: {
        experience_score: block(71, 2, 0.9),
        goods_score: block(68, -1, 0.101, false, labels),
        logistics_score: block(77, 4, 0.35, true, labels),
        service_score: block(41, 0, 0.25, false, labels),
        bad_behavior_deduct_score: block(3, 1, 0.8),
        good_behavior_add_score: block(5, 3, 0.7),
        score_five_info: {
            score: 3.7, goods_score: 3.4, logistics_score: 3.9, service_score: 3.6, hundred_score: 91, hundred_goods_score: 92, hundred_logistics_score: 93, hundred_service_score: 94,
            promotion_protect: true,
        },
        final_score_range_type: 3,
    },
    is_cross_border: true, has_exempt_orders: false, has_abnormal_orders: true,
});
const trendData = () => ({
    experience_score: Array.from({ length: 30 }, (_, i) => ({ score: 52 + (i % 7), date: `202609${String(i + 1).padStart(2, '0')}`, shop_score_type: i % 2 === 0 ? 2 : 1 })),
    begin_date: '2026-09-01', current_date: '2026-09-30', has_data: true, recent_30_avg_score: 63, recent_14_avg_score: 64, recent_7_avg_score: 65,
});
const platform = (over = {}) => (req) => {
    const p = new URL(req.url).pathname;
    if (p === PATHS.overview) return over.overview ?? envelope(overviewData());
    if (p === PATHS.trend) return over.trend ?? envelope(trendData());
    return { st: 999, msg: `unexpected ${p}` };
};

test('experience-score: the page\'s two requests, one GET each, with only the fields the page sends', async () => {
    const fake = fakeTransport(platform());
    const r = await run(['compass', 'experience-score'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), ['/governance/compass/getOverviewV10', '/governance/compass/getTrendByVersion']);
    assert.deepEqual(Object.fromEntries(new URL(fake.sent[0].url).searchParams), { module_id: '500229', page_id: '20906', exp_version: 'v10' });
    assert.deepEqual(Object.fromEntries(new URL(fake.sent[1].url).searchParams), { module_id: '500229', page_id: '20906', trend_type: '1', time: '30', exp_version: 'v10' });
    assert.deepEqual(QUERIES.overview, { module_id: '500229', page_id: '20906', exp_version: 'v10' });
    for (const q of fake.sent) {
        assert.equal(q.method, 'GET');
        assert.equal(q.body, null);
    }
    assert.equal(fake.box.made, 1);
});

test('experience-score: the projection — every score block, the five / hundred info and the trend read as themselves', async () => {
    const r = await run(['compass', 'experience-score'], fakeTransport(platform()));
    const { overview, trend } = r.json();
    assert.deepEqual([overview.hasData, overview.scoreType, overview.industryBrandType, overview.finalScoreRangeType], [true, 2, 4, 3]);
    assert.deepEqual([overview.doneDate, overview.updateTime, overview.updatedAt], ['2026-09-28', UPDATE, '2026-09-29 08:00:00']);
    assert.deepEqual([overview.isCrossBorder, overview.hasExemptOrders, overview.hasAbnormalOrders], [true, false, true]);
    assert.deepEqual(overview.scores, {
        experience: { score: 71, riseThanYesterday: 2, isMaskDetail: false, weight: 0.9 },
        goods: { score: 68, riseThanYesterday: -1, isMaskDetail: false, weight: 0.101 },
        logistics: { score: 77, riseThanYesterday: 4, isMaskDetail: true, weight: 0.35 },
        service: { score: 41, riseThanYesterday: 0, isMaskDetail: false, weight: 0.25 },
        badBehaviorDeduct: { score: 3, riseThanYesterday: 1, isMaskDetail: false, weight: 0.8 },
        goodBehaviorAdd: { score: 5, riseThanYesterday: 3, isMaskDetail: false, weight: 0.7 },
    });
    assert.deepEqual(overview.scoreFiveInfo, {
        score: 3.7, goodsScore: 3.4, logisticsScore: 3.9, serviceScore: 3.6, hundredScore: 91, hundredGoodsScore: 92, hundredLogisticsScore: 93, hundredServiceScore: 94, promotionProtect: true,
    });
    assert.deepEqual([trend.beginDate, trend.currentDate, trend.hasData, trend.recent7AvgScore, trend.recent14AvgScore, trend.recent30AvgScore], ['2026-09-01', '2026-09-30', true, 65, 64, 63]);
    assert.equal(trend.points.length, 30);
    assert.deepEqual(trend.points[0], { date: '2026-09-01', score: 52, shopScoreType: 2 });
    assert.deepEqual(trend.points[1], { date: '2026-09-02', score: 53, shopScoreType: 1 });
    assert.doesNotMatch(r.out, /测试类目|intervene|xinjiang|dajian/, 'the shop\'s category text and the intervention labels are not projected');
});

test('experience-score: a real 0 stays 0 (a score, a rise, a weight)', () => {
    const d = overviewData();
    d.formal_score_info.service_score = block(0, 0, 0);
    d.formal_score_info.score_five_info.serviceScore = 0;
    d.formal_score_info.score_five_info.service_score = 0;
    const o = overviewOf(envelope(d));
    assert.deepEqual(o.scores.service, { score: 0, riseThanYesterday: 0, isMaskDetail: false, weight: 0 });
    assert.equal(o.scoreFiveInfo.serviceScore, 0);
    const t = trendData();
    t.experience_score[0].score = 0;
    t.recent_7_avg_score = 0;
    const tr = trendOf(envelope(t));
    assert.equal(tr.points[0].score, 0);
    assert.equal(tr.recent7AvgScore, 0);
});

test('experience-score: the sentinel -9999 is the front end\'s "no value" (printed as "-"): null in every score, rise, weight, five/hundred score, trend point and average; a near number is a number', async () => {
    const d = overviewData();
    d.formal_score_info.service_score = block(-9999, -9999, -9999);
    d.formal_score_info.score_five_info.score = -9999;
    d.formal_score_info.score_five_info.service_score = -9999;
    d.formal_score_info.score_five_info.hundred_score = -9999;
    d.formal_score_info.score_five_info.hundred_service_score = -9999;
    const o = overviewOf(envelope(d));
    assert.deepEqual(o.scores.service, { score: null, riseThanYesterday: null, isMaskDetail: false, weight: null });
    assert.deepEqual([o.scoreFiveInfo.score, o.scoreFiveInfo.serviceScore, o.scoreFiveInfo.hundredScore, o.scoreFiveInfo.hundredServiceScore], [null, null, null, null]);
    assert.equal(o.scoreFiveInfo.goodsScore, 3.4, 'a neighbouring field is untouched');
    assert.equal(o.scores.goods.score, 68);
    const t = trendData();
    t.experience_score[3].score = -9999;
    t.recent_14_avg_score = -9999;
    const tr = trendOf(envelope(t));
    assert.equal(tr.points[3].score, null);
    assert.equal(tr.points[4].score, 56);
    assert.equal(tr.recent14AvgScore, null);
    assert.equal(tr.recent7AvgScore, 65);
    const near = overviewData();
    near.formal_score_info.experience_score.score = -9998;
    near.formal_score_info.score_five_info.hundred_score = -9998;
    assert.equal(overviewOf(envelope(near)).scores.experience.score, -9998);
    const half = overviewData();
    half.formal_score_info.score_five_info.hundred_score = 91.5;
    assert.throws(() => overviewOf(envelope(half)), /SCHEMA_MISMATCH|not a whole number/);
    const text = overviewData();
    text.formal_score_info.experience_score.score = '71';
    assert.throws(() => overviewOf(envelope(text)), /SCHEMA_MISMATCH|not a number/);
});

test('experience-score: a changed answer is SCHEMA_MISMATCH, never "no score" — every required field, in both answers', async () => {
    const cases = {
        'overview: data missing': { overview: (d) => undefined, whole: { st: 0, code: 0, msg: '' } },
        'overview: data a list': { overview: (d) => undefined, whole: envelope([]) },
        'overview: has_data missing': { overview: (d) => { delete d.has_data; } },
        'overview: has_data false': { overview: (d) => { d.has_data = false; } },
        'overview: has_data text': { overview: (d) => { d.has_data = 'true'; } },
        'overview: score_type missing': { overview: (d) => { delete d.score_type; } },
        'overview: score_type text': { overview: (d) => { d.score_type = '2'; } },
        'overview: industry_brand_type missing': { overview: (d) => { delete d.industry_brand_type; } },
        'overview: done_info missing': { overview: (d) => { delete d.done_info; } },
        'overview: done_date not a day': { overview: (d) => { d.done_info.done_date = '2026-09-28'; } },
        'overview: done_date a number': { overview: (d) => { d.done_info.done_date = 20260928; } },
        'overview: update_time missing': { overview: (d) => { delete d.done_info.update_time; } },
        'overview: update_time fractional': { overview: (d) => { d.done_info.update_time = 1.5; } },
        'overview: formal_score_info missing': { overview: (d) => { delete d.formal_score_info; } },
        'overview: final_score_range_type missing': { overview: (d) => { delete d.formal_score_info.final_score_range_type; } },
        'overview: experience_score missing': { overview: (d) => { delete d.formal_score_info.experience_score; } },
        'overview: goods_score.score missing': { overview: (d) => { delete d.formal_score_info.goods_score.score; } },
        'overview: logistics_score.rise text': { overview: (d) => { d.formal_score_info.logistics_score.rise_than_yesterday = '4'; } },
        'overview: service_score.is_mask_detail 0': { overview: (d) => { d.formal_score_info.service_score.is_mask_detail = 0; } },
        'overview: bad_behavior weight null': { overview: (d) => { d.formal_score_info.bad_behavior_deduct_score.weight = null; } },
        'overview: good_behavior block a list': { overview: (d) => { d.formal_score_info.good_behavior_add_score = []; } },
        'overview: score_five_info missing': { overview: (d) => { delete d.formal_score_info.score_five_info; } },
        'overview: five score text': { overview: (d) => { d.formal_score_info.score_five_info.score = '3.7'; } },
        'overview: hundred score fractional': { overview: (d) => { d.formal_score_info.score_five_info.hundred_score = 91.5; } },
        'overview: promotion_protect missing': { overview: (d) => { delete d.formal_score_info.score_five_info.promotion_protect; } },
        'overview: is_cross_border missing': { overview: (d) => { delete d.is_cross_border; } },
        'overview: has_abnormal_orders missing': { overview: (d) => { delete d.has_abnormal_orders; } },
        'trend: data missing': { trend: (d) => undefined, whole: { st: 0, code: 0, msg: '' } },
        'trend: experience_score missing': { trend: (d) => { delete d.experience_score; } },
        'trend: experience_score an object': { trend: (d) => { d.experience_score = {}; } },
        'trend: a point that is a string': { trend: (d) => { d.experience_score[0] = 'x'; } },
        'trend: a point without a date': { trend: (d) => { delete d.experience_score[0].date; } },
        'trend: a point date with dashes': { trend: (d) => { d.experience_score[0].date = '2026-09-01'; } },
        'trend: a point score text': { trend: (d) => { d.experience_score[0].score = 'fifty-two'; } },
        'trend: a point without shop_score_type': { trend: (d) => { delete d.experience_score[0].shop_score_type; } },
        'trend: begin_date missing': { trend: (d) => { delete d.begin_date; } },
        'trend: current_date compact': { trend: (d) => { d.current_date = '20260930'; } },
        'trend: has_data missing': { trend: (d) => { delete d.has_data; } },
        'trend: recent_7 missing': { trend: (d) => { delete d.recent_7_avg_score; } },
        'trend: recent_14 text': { trend: (d) => { d.recent_14_avg_score = '64'; } },
        'trend: recent_30 null': { trend: (d) => { d.recent_30_avg_score = null; } },
        // finding F1: the capture had has_data true and exactly 30 consecutive daily points from begin_date to current_date; anything else is refused
        'trend: has_data false': { trend: (d) => { d.has_data = false; } },
        'trend: an empty list': { trend: (d) => { d.experience_score = []; } },
        'trend: three points': { trend: (d) => { d.experience_score = d.experience_score.slice(0, 3); } },
        'trend: 29 points': { trend: (d) => { d.experience_score.pop(); } },
        'trend: 31 points': { trend: (d) => { d.experience_score.push({ score: 60, date: '20261001', shop_score_type: 2 }); } },
        'trend: a repeated first point': { trend: (d) => { d.experience_score.unshift({ ...d.experience_score[0] }); d.experience_score.pop(); } },
        'trend: a date out of order': { trend: (d) => { [d.experience_score[4], d.experience_score[5]] = [d.experience_score[5], d.experience_score[4]]; } },
        'trend: a missing day': { trend: (d) => { d.experience_score[10].date = '20260912'; } },
        'trend: begin_date is not the first point': { trend: (d) => { d.begin_date = '2026-08-31'; } },
        'trend: current_date is not the last point': { trend: (d) => { d.current_date = '2026-10-01'; } },
    };
    for (const [name, c] of Object.entries(cases)) {
        const key = c.overview ? 'overview' : 'trend';
        const data = key === 'overview' ? overviewData() : trendData();
        if (!c.whole) c[key](data);
        const fake = fakeTransport(platform({ [key]: c.whole ?? envelope(data) }));
        const r = await run(['compass', 'experience-score'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
        if (key === 'overview') assert.equal(fake.sent.length, 1, `${name}: the trend is not asked after a broken overview`);
    }
});

test('experience-score: the platform\'s own refusal passes through with its code and words (the envelope\'s code field is `code`); a login answer is 77', async () => {
    const refused = await run(['compass', 'experience-score'], fakeTransport(platform({ overview: { st: 0, code: 50001, msg: '测试：服务繁忙' } })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*code 50001 — 测试：服务繁忙/);
    const second = fakeTransport(platform({ trend: { st: 0, code: 50002, msg: '测试：稍后再试' } }));
    const r2 = await run(['compass', 'experience-score'], second);
    assert.equal(r2.code, 1);
    assert.match(r2.err, /code 50002/);
    assert.equal(second.sent.length, 2);
    const login = await run(['compass', 'experience-score'], fakeTransport(platform({ overview: { st: 10008, code: 10008, msg: '账号未登录' } })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('experience-score: --raw keeps both whole answers (and still checks them)', async () => {
    const r = await run(['compass', 'experience-score', '--raw'], fakeTransport(platform()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, { overview: envelope(overviewData()), trend: envelope(trendData()) });
    assert.equal(r.json().overview, undefined);
    const d = overviewData();
    delete d.done_info;
    const broken = await run(['compass', 'experience-score', '--raw'], fakeTransport(platform({ overview: envelope(d) })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('experience-score: there is no window, version or paging option — those are usage errors that send nothing', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--date', '2026-09-27'], ['--version', 'v10'], ['--exp-version', 'v9'], ['--time', '7'], ['--limit', '1'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) {
        const r = await run(['compass', 'experience-score', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('experience-score: help says what it reads, what the codes are not, and what was not verified', () => {
    const h = experience.help;
    assert.match(h.split('\n')[0], /^dy compass experience-score — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /the page's version-switch call is not made/);
    assert.match(h, /their meanings are not established/);
    assert.match(h, /Nothing here identifies the shop/);
    assert.match(h, /Not verified/);
});

test('experience-score over HTTP: the same two requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const answers = platform();
    const ok = fakeFetch(({ url }) => answers({ url: url.href }));
    const a = await runHttp(['compass', 'experience-score', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => [c.method, new URL(c.url).pathname]), [['GET', PATHS.overview], ['GET', PATHS.trend]]);
    assert.equal(a.json().transport.kind, 'http');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttp(['compass', 'experience-score', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry, and the second request is not made');
    assert.equal(b.out, '');
});

// 首页补全 (`home-extras`, `home-notices`), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md §三十四 F14): the platform activity cards (display_type 2,
// a millisecond countdown, a link to a 营销活动 page), the banners (a JSON text schema), the new sail plan (phases, tasks, rewards; phase_code 4 after the 30 days), the friendly-merchant
// answer with camelCase flags next to snake_case lists, the CRM card (empty on the account), the guide's tasks and story card, the rank board of third-party accounts, and the important
// messages (page_size applied, create_time_gt compared in milliseconds, page_no echoed and ignored, total_count the rows of the page). Asserted: what is sent (the page's forms, signed as
// systemark), the strict reading, the page's own rules (shownByPage, the layout), what is withheld, the HTTP 406 handling, and that only registered reads go out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import {
    DISPLAY_TYPES, IDENTITIES, MESSAGE_LEVEL, PATHS, REQUESTS, activityTarget, maskLink, messageQuery, pageLayout, readApplyStatus, readBannerActivities, readCardContent, readCrm,
    readImportantMessages, readNewGuide, readNewSellerTasks, readPlan, readPlatformActivities, readPool, readQuality, readRank, specOf,
} from '../src/ark/home-extras.mjs';
import * as extrasCmd from '../src/commands/home-extras.mjs';
import * as noticesCmd from '../src/commands/home-notices.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, mismatch, ok, session, usage } from './support/http-harness.mjs';

const NOW_MS = NOW.getTime();           // Beijing 2026-10-08 14:35:50
const DAY = 86400 * 1000;
const ID_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ID_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SELLER = 'SELLERID0123456789abcdef';

// ── the simulated answers ──

const activityRow = (over = {}) => ({
    activity_id: 'ACT_A', activity_name: '活动甲', card_title: '报名活动甲', display_type: 2,
    content: { dynamic_texts: [{ text: '曝光最高提升', highlight_text: '50%' }, { text: '往期成交额提升', highlight_text: '43%' }], image_urls: ['https://img.example/a1', 'https://img.example/a2'] },
    countdown_end_time: NOW_MS + 5 * DAY + 3600 * 1000,
    action_button: { text: '去报名', link: `https://ark.example/app-promotion/activity/itemV2/${ID_A}/${ID_B}?step=0&source=Homepagecard`, action_type: 1 },
    ...over,
});
const PLATFORM = { platform_activities: [activityRow(), activityRow({ activity_id: 'ACT_B', activity_name: '活动乙', card_title: '报名活动乙', display_type: 2 })] };

const bannerSchema = ({ show = true, image = 'https://img.example/banner1', name = 'new-pc-background-img', link = { pc: `https://ark.example/app-promotion/activity/promotion-war-room/x?source=banner`, app: '' } } = {}) => JSON.stringify([{
    tagList: [{ tagImages: [], name: '' }], buttonColor: '', textColor: '',
    banners: [{ bannerName: name, bannerImages: image ? [{ url: image, width: 1356, height: 480, size: 1, name: 'x.png', fileKey: 'k' }] : [] }],
    activityInfo: { activityId: '-1', activityTitle: '', buttonDesc: '', isShowActivity: show, activityStatus: 2, startTime: 0, endTime: 0, buttonLink: JSON.stringify(link), activityLines: [], activityCountDown: { val: 0, unit: '', countdownFormat: '' } },
}]);
const BANNERS = { homepage_banner_activities: [
    { activity_id: '-1', activity_name: '横幅乙', schema_data_list: bannerSchema({ link: { pc: 'https://ark.example/app-system/new-sail-plan-activity', app: '' } }), order: 1 },
    { activity_id: '-1', activity_name: '横幅甲', schema_data_list: bannerSchema(), order: 0 },
] };

const tipText = '任务奖励以笔记流量卡发放，每张面额 500 曝光。';
const task = (over = {}) => ({
    strategy_id: 3001, title: '发布笔记任务', status: 'in_progress', progress: { current: 1, target: 2 }, optional_complete: false,
    reward: [{ type: 'note', amount: 2, countdown_time: -1 }], icon_url: 'https://img.example/t1',
    actions: [{ text: '去做任务', type: 'url', disabled: false, target: '/app-note/publish-item-select?source=newMerchantTask' }],
    bottom_hint: { text: '示例提示', type: 'code', target: 'postNote', ext: { title: '示例标题' } },
    ...over,
});
const planData = ({ phaseCode = 2, countdown = 7200, phases } = {}) => ({
    response: { success: true },
    meta: { phase_code: phaseCode, color_version: 2, total_claimed_note_quota: 500, pending_card_count: 1, title: '示例计划', subtitle: '三十天示例', countdown_time: countdown },
    phases: phases ?? [
        { stage_code: 'foundations', title: '笔记入门', locked: false, completed: false, current: true, task_section_header: { title: '任务激励', tip_title: '激励说明', tip_content: tipText },
            tasks: [task(), task({ strategy_id: 3002, title: '完成知识卡学习', status: 'not_started', progress: undefined, optional_complete: true, reward: [{ type: 'note', amount: 1, countdown_time: 3600 }], bottom_hint: undefined })] },
        { stage_code: 'advanced', title: '笔记进阶', locked: true, completed: false, current: false, task_section_header: { title: '任务激励', tip_title: '激励说明', tip_content: tipText }, tasks: [] },
        { stage_code: 'transition', title: '笔记转化', locked: true, completed: true, current: false, task_section_header: { title: '已获得', tip_title: '激励说明', tip_content: tipText, traffic_card_count: 2 }, tasks: [] },
    ],
});
const QUALITY = {
    forbiddenIndustryFlag: false, specialInviteSellerFlag: false, qualitySellerFlag: false, boostHitFlag: false, isQualitySellerBufferHit: false, b3_below_flag: true, gray: true, valid_date: '',
    quality_benefit_list: [{ benefit_code: 'PLATFORM_EXPERT', benefit_name: '平台专家', benefit_scope: '全部友好商家', benefit_summary: '专家服务', benefit_desc: '专家描述', icon_url: 'https://img.example/i1' }],
    activity_benefit_list: [{ benefit_code: 'MIXED_FUNDING_BENEFIT', benefit_name: '混资权益', benefit_scope: '满足条件的商家', benefit_summary: '', benefit_desc: '混资描述', path_text: '营销活动', path_url: '', icon_url: 'https://img.example/i2', show: true }],
};
const GUIDE_TASKS = {
    task_list: [{ task_type: 'OPEN_ACCOUNT', task_name: '开通财务账户', task_desc: '可绑卡', task_status: 'FINISHED', button_text: '已完成' }, { task_type: 'UPGRADE_PRO', task_name: '专业号认证', task_desc: '快速升级', task_status: 'TODO', button_text: '去做任务', button_url: '/app-x/y' }],
    can_publish: true, traffic_card_count: 2, today_publish_data: { seller_avatar_list: ['https://img.example/av1', 'https://img.example/av2'], published_seller_count: 1234 },
};
const CARD = { card_content: { title: '故事卡', quotes_title: '起点', quotes_section: [{ question: '担心？', quotes: [{ avatar: 'https://img.example/q', text: '示例引语' }] }], plan_card: { title: '计划', desc: '陪跑', action: { text: '示例按钮', variant: 'default', disabled: true } },
    cases: [{ uri: 'u1', avatar: 'a1', name: 'OTHER SELLER SHOP ONE', desc: 'd1', content: 'c1', subtitle: 's1' }, { uri: 'u2', avatar: 'a2', name: 'OTHER SELLER SHOP TWO', desc: 'd2', content: 'c2', subtitle: 's2' }] } };
const rankRow = (i) => ({
    userId: `RANKUSER${i}0123456789abcdef`, userNickname: `RANK NICK ${i}`, userAvatar: `https://img.example/rank${i}`, userFansNum: 1000 * i, rank: i,
    topDataMetrics: [{ metricKey: 'notePayGmvRange', metricName: '成交金额（元）', metricValue: '10万以上', highlight: true }, { metricKey: 'noteReadCntRange', metricName: '阅读数', metricValue: '1万-10万', highlight: false }],
});
const RANK = { dataList: [rankRow(1), rankRow(2), rankRow(3)], total: 200 };
const msgRow = (id, createdMs, over = {}) => ({
    id, subject: `主题 ${id}`, abstract_content: `摘要 ${id}`, create_time: createdMs, read_time: createdMs, status: 0, information_level: 100, category_id: 50, category_name: '营销活动', first_category_id: 0,
    msg_type_code: 'hawk-ark-apply', popup_type: 'image', popup_content: '<img src="https://img.example/pop">', category_icon: 'https://img.example/ci', body: '<p>BODY SECRET TEXT</p>',
    link: `https://ark.example/thor/activity/activity/item-mixed-capital/${ID_A}/${ID_B}?fullscreen=true&sellerId=${SELLER}`,
    msg_buttons: { external_buttons: [{ text: '立即查看', link: `https://ark.example/app-promotion/activity/item-mixed-capital/${ID_A}/${ID_B}?source=x`, action_type: 1 }], internal_buttons: [] },
    ...over,
});
const MESSAGES = [msgRow('M3', NOW_MS - 1 * DAY), msgRow('M2', NOW_MS - 2 * DAY), msgRow('M1', NOW_MS - 20 * DAY)];     // newest first

/** The platform. cfg.<name> overrides an answer (a function gets the request entry); cfg.messages is the stored list, filtered like the platform: level, create_time_gt in ms, page_size. */
function platform(cfg = {}) {
    const pick = (v, d, r) => (typeof v === 'function' ? v(r) : v ?? d);
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `GET ${PATHS.platformActivities}`) return ok(pick(cfg.platform, PLATFORM, r));
        if (key === `GET ${PATHS.banners}`) return ok(pick(cfg.banners, BANNERS, r));
        if (key === `POST ${PATHS.plan}`) return ok(pick(cfg.plan, planData(), r));
        if (key === `POST ${PATHS.pool}`) return ok(pick(cfg.pool, { result: { success: true, code: 0 }, item_in_pool: false }, r));
        if (key === `POST ${PATHS.applyStatus}`) return ok(pick(cfg.applyStatus, { in_enter_process: false }, r));
        if (key === `POST ${PATHS.newGuide}`) return ok(pick(cfg.newGuide, { show: false }, r));
        if (key === `POST ${PATHS.crm}`) return ok(pick(cfg.crm, { response: { success: true }, buttons: [] }, r));
        if (key === `POST ${PATHS.quality}`) return ok(pick(cfg.quality, QUALITY, r));
        if (key === `POST ${PATHS.newSellerTask}`) return ok(pick(cfg.newSellerTask, GUIDE_TASKS, r));
        if (key === `POST ${PATHS.cardContent}`) return ok(pick(cfg.cardContent, CARD, r));
        if (key === `POST ${PATHS.rank}`) return ok(pick(cfg.rank, RANK, r));
        if (key === `GET ${PATHS.importantMessages}`) {
            if (cfg.messagesAnswer) return ok(pick(cfg.messagesAnswer, null, r));
            const q = r.query;
            const level = Number(q.information_levels);
            const gt = Number(q.create_time_gt);
            const size = Number(q.page_size);
            const rows = (cfg.messages ?? MESSAGES).filter((m) => m.information_level === level && m.create_time > gt).slice(0, size);
            return ok({ page_no: 1, page_size: size, total_count: rows.length, total_page: rows.length ? 1 : 0, ...(rows.length ? { msgs: rows } : {}) });
        }
        throw new Error(`unexpected request ${key}`);
    };
}

/** A harness whose transport records the (request, opts) pair — the app each request is signed as. `statusFor(pathname)` may return an HTTP status to answer with instead. */
function harness(handler, { statusFor = () => 200 } = {}) {
    const seen = [];
    const calls = [];
    const notes = [];
    const inner = new HttpTransport({
        session, note: () => {},
        send: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
            seen.push(entry);
            const status = statusFor(u.pathname);
            if (status !== 200) return { statusCode: status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ code: -1, success: false }) };
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        },
    });
    const transport = { request: (request, opts) => { calls.push({ method: request.method, url: request.url, app: opts?.app }); return inner.request(request, opts); }, close() {} };
    const ctx = { env: {}, now: () => NOW, note: (m) => notes.push(m), transportFactory: () => transport };
    return { ctx, seen, calls, notes };
}
async function runExtras(opts, cfg = {}, h = harness(platform(cfg))) {
    const out = await extrasCmd.run(opts, h.ctx);
    return { out, h, r: out.result };
}
async function runNotices(opts, cfg = {}, h = harness(platform(cfg))) {
    const out = await noticesCmd.run(opts, h.ctx);
    return { out, h, r: out.result };
}
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);

// ════════ requests ════════

test('the requests are the page\'s forms: methods, paths, queries and bodies, each frozen; specOf hands out fresh objects', () => {
    assert.deepEqual(REQUESTS.platformActivities, { method: 'GET', path: '/api/edith/get_seller_ark_home_platform_activities', query: { source: 'PC' } });
    assert.deepEqual(REQUESTS.banners, { method: 'GET', path: '/edith/api/seller/get_homepage_banner_activities', query: { source: 'PC' } });
    assert.deepEqual(REQUESTS.plan, { method: 'POST', path: '/api/edith/get_new_sail_plan_task_info', body: { channel: 'pc' } });
    assert.equal('popups' in REQUESTS, false, 'the popup queue is not a request of this tool: whether a read counts as an exposure could not be confirmed');
    assert.deepEqual(REQUESTS.pool, { method: 'POST', path: '/api/edith/seller/checkinpool', body: { pool_config_id: 27302 } });
    assert.deepEqual(REQUESTS.applyStatus, { method: 'POST', path: '/edith/api/seller/query_merchant_apply_status' });
    assert.equal('body' in REQUESTS.applyStatus, false, 'query_merchant_apply_status is a POST with no body at all');
    assert.deepEqual(REQUESTS.newGuide.body, {});
    assert.deepEqual(REQUESTS.crm.body, {});
    assert.deepEqual(REQUESTS.quality.body, {});
    assert.deepEqual(REQUESTS.newSellerTask.body, {});
    assert.deepEqual(REQUESTS.cardContent.body, { channel: 'PC' });
    assert.deepEqual(REQUESTS.rank.body, { noteType: 0, sortBy: 4, isSelf: false, pageNo: 1, pageSize: 3 });
    assert.deepEqual(REQUESTS.importantMessages, { method: 'GET', path: '/api/edith/open/message/v2/important-msgs' });
    for (const r of Object.values(REQUESTS)) assert.ok(Object.isFrozen(r));
    const a = specOf('plan');
    a.body.channel = 'x';
    assert.deepEqual(specOf('plan').body, { channel: 'pc' });
    assert.throws(() => specOf('nope'), /no such request: nope/);
});

test('every request is a GET or a registered read query — and the cards\' actions and the shell\'s unconfirmed calls are not', () => {
    for (const [name, r] of Object.entries(REQUESTS)) {
        const body = r.body === undefined ? null : JSON.stringify(r.body);
        assert.equal(isReadRequest(r.method, r.path, body), true, `${name}: ${r.method} ${r.path}`);
    }
    // the same checkinpool path with another pool, or no body, is not a read (the name says "check in": only the page's constant is let through)
    assert.equal(isReadRequest('POST', PATHS.pool, '{"pool_config_id":1}'), false);
    assert.equal(isReadRequest('POST', PATHS.pool, '{}'), false);
    assert.equal(isReadRequest('POST', PATHS.pool, null), false);
    assert.equal(isReadRequest('POST', PATHS.pool, JSON.stringify({ pool_config_id: 27302, item_ids: [1] })), false, 'the body is exactly the page\'s constant: an extra key is another request');
    assert.equal(isReadRequest('POST', PATHS.pool, '{"pool_config_id":27302}', '?pool_config_id=1'), false, 'and there is no query string');
    for (const p of [
        '/api/edith/seller/incentive/claim_activity_traffic_card', '/api/edith/seller/star_partner/claim_activity_traffic_card', '/api/edith/open/message/msg/read', '/api/edith/open/message/msgs/read',
        '/api/edith/home/get_shop_score', '/api/edith/message/query_pop_window', '/api/edith/message/query_pop_window_am', '/api/edith/deliver/resource/data', '/api/edith/ark/ai/list_quick_point',
        '/api/edith/seller/info/v2', '/api/edith/query/selleram/info', '/api/edith/cs/im_token',
    ]) assert.equal(isReadRequest('POST', p, '{}'), false, p);
    // all are signed as the home page's frontend unless the table says otherwise: the commands name the app
    for (const p of [PATHS.platformActivities, PATHS.banners, PATHS.plan, PATHS.applyStatus, PATHS.newGuide, PATHS.quality, PATHS.newSellerTask]) assert.equal(profileForPath(p).appId, 'systemark', p);
});

// ════════ the pure readers ════════

test('platform activities: the page\'s rows with its countdown rounding, its layout enum and its show rule (a row with an id, the first two)', () => {
    const r = readPlatformActivities({ platform_activities: [activityRow(), activityRow({ activity_id: 'ACT_B' }), activityRow({ activity_id: 'ACT_C' }), activityRow({ activity_id: undefined, activity_name: '无ID' })] }, { nowMs: NOW_MS });
    assert.equal(r.count, 4);
    assert.equal(r.shownByPage, 2);
    assert.deepEqual(r.rows.map((x) => x.shownByPage), [true, true, false, false]);
    assert.match(r.rows[2].notShownBecause, /beyond the first 2/);
    assert.match(r.rows[3].notShownBecause, /no activity_id/);
    const a = r.rows[0];
    assert.equal(a.layout, 'SPLIT_IMAGE_TEXT');
    assert.equal(a.countdown.daysLeft, 6, '5 days and an hour: the page rounds up (ceil)');
    assert.equal(a.countdown.endMs, NOW_MS + 5 * DAY + 3600 * 1000);
    assert.match(a.countdown.endsAt, /^2026-10-13 15:35:50$/);
    assert.deepEqual(a.texts, [{ text: '曝光最高提升', highlight: '50%' }, { text: '往期成交额提升', highlight: '43%' }]);
    assert.equal(a.imageCount, 2);
    assert.deepEqual(a.button.target, { page: 'itemV2', activityId: ID_A, subActivityId: ID_B });
    assert.equal(a.button.actionType, 1);
    assert.deepEqual(DISPLAY_TYPES, { 1: 'WHOLE_IMAGE', 2: 'SPLIT_IMAGE_TEXT' });
});

test('platform activities: no countdown is null (not 0), a past one is 0 days; a whole-image card needs no texts; an unknown display type has no layout name', () => {
    const rows = readPlatformActivities({ platform_activities: [
        activityRow({ countdown_end_time: undefined }),
        activityRow({ activity_id: 'P', countdown_end_time: NOW_MS - 1000 }),
        activityRow({ activity_id: 'W', display_type: 1, content: { main_image_url: 'https://img.example/main' } }),
        activityRow({ activity_id: 'U', display_type: 9, content: undefined }),
    ] }, { nowMs: NOW_MS }).rows;
    assert.equal(rows[0].countdown, null);
    assert.equal(rows[1].countdown.daysLeft, 0);
    assert.equal(rows[2].layout, 'WHOLE_IMAGE');
    assert.equal(rows[2].imageCount, 1);
    assert.deepEqual(rows[2].texts, []);
    assert.equal(rows[3].layout, null);
    assert.equal(rows[3].displayType, 9);
});

test('platform activities: a missing list, a row without its title or button, a split card without its content, a string countdown are SCHEMA_MISMATCH; an unseen field is named', () => {
    const bad = (data, re) => assert.throws(() => readPlatformActivities(data, { nowMs: NOW_MS }), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad({}, /platform_activities/);
    bad({ platform_activities: null }, /platform_activities/);
    bad({ platform_activities: [null] });
    bad({ platform_activities: [activityRow({ card_title: undefined })] }, /card_title/);
    bad({ platform_activities: [activityRow({ action_button: undefined })] }, /action_button/);
    bad({ platform_activities: [activityRow({ content: undefined })] }, /content/);
    bad({ platform_activities: [activityRow({ content: { image_urls: [] } })] }, /dynamic_texts/);
    bad({ platform_activities: [activityRow({ countdown_end_time: '1700000000000' })] }, /countdown_end_time/);
    bad({ platform_activities: [activityRow({ display_type: '2' })] }, /display_type/);
    const r = readPlatformActivities({ platform_activities: [activityRow({ novelty: 1 })] }, { nowMs: NOW_MS });
    assert.deepEqual(r.rows[0].extraFields, ['novelty']);
    assert.equal(readPlatformActivities({ platform_activities: [] }, { nowMs: NOW_MS }).count, 0, 'a present empty list is an empty result');
});

test('links: an account id parameter is masked, an activity link is parsed into its ids, anything else is left alone', () => {
    assert.equal(maskLink(`https://x.example/a?sellerId=${SELLER}&b=1`), 'https://x.example/a?sellerId=<id withheld>&b=1');
    assert.equal(maskLink(`https://x.example/a?b=1&seller_id=${SELLER}#h`), 'https://x.example/a?b=1&seller_id=<id withheld>#h');
    assert.equal(maskLink('https://x.example/a?item_id=ITEM1'), 'https://x.example/a?item_id=ITEM1');
    assert.equal(maskLink(null), null);
    assert.deepEqual(activityTarget(`https://ark.example/thor/activity/activity/item-mixed-capital/${ID_A}/${ID_B}?fullscreen=true`), { page: 'item-mixed-capital', activityId: ID_A, subActivityId: ID_B });
    assert.equal(activityTarget('https://ark.example/app-system/new-sail-plan-activity'), null);
    assert.equal(activityTarget(undefined), null);
});

test('banners: sorted by order as the page does; shown only with isShowActivity and the named image; the links are the pc one', () => {
    const r = readBannerActivities(BANNERS);
    assert.deepEqual(r.rows.map((x) => [x.activityName, x.order, x.shownByPage]), [['横幅甲', 0, true], ['横幅乙', 1, true]]);
    assert.equal(r.rows[0].pcLink, 'https://ark.example/app-promotion/activity/promotion-war-room/x?source=banner');
    assert.equal(r.rows[0].pcTarget, null);
    assert.equal(r.rows[0].hasAppLink, false);
    assert.deepEqual(r.rows[0].bannerNames, ['new-pc-background-img']);
    const hidden = readBannerActivities({ homepage_banner_activities: [
        { activity_id: '1', activity_name: 'a', order: 0, schema_data_list: bannerSchema({ show: false }) },
        { activity_id: '2', activity_name: 'b', order: 1, schema_data_list: bannerSchema({ name: 'other-img' }) },
        { activity_id: '3', activity_name: 'c', order: 2, schema_data_list: bannerSchema({ image: '' }) },
        { activity_id: '4', activity_name: 'd', order: 3, schema_data_list: '' },
        { activity_id: '5', activity_name: 'e', order: 4, schema_data_list: '[]' },
    ] });
    assert.deepEqual(hidden.rows.map((x) => x.shownByPage), [false, false, false, false, false]);
    assert.match(hidden.rows[0].notShownBecause, /isShowActivity/);
    assert.match(hidden.rows[1].notShownBecause, /new-pc-background-img/);
    assert.match(hidden.rows[2].notShownBecause, /new-pc-background-img/);
    assert.match(hidden.rows[3].notShownBecause, /no schema_data_list/);
    assert.match(hidden.rows[4].notShownBecause, /empty/);
    assert.equal(hidden.shownByPage, 0);
});

test('banners: a missing list, a schema that is not JSON, one that is not a list, a row without its order are SCHEMA_MISMATCH', () => {
    const bad = (data, re) => assert.throws(() => readBannerActivities(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad({});
    bad({ homepage_banner_activities: [{ activity_id: '1', activity_name: 'a', order: 0, schema_data_list: '{not json' }] }, /not JSON/);
    bad({ homepage_banner_activities: [{ activity_id: '1', activity_name: 'a', order: 0, schema_data_list: '{"a":1}' }] }, /not a list/);
    bad({ homepage_banner_activities: [{ activity_id: '1', activity_name: 'a', schema_data_list: '[]' }] }, /order/);
    bad({ homepage_banner_activities: [{ activity_id: '1', activity_name: 'a', order: 0, schema_data_list: '[{"banners":[]}]' }] }, /activityInfo/);
    const badLink = JSON.stringify([{ banners: [{ bannerName: 'new-pc-background-img', bannerImages: [{ url: 'https://img.example/b' }] }], activityInfo: { isShowActivity: true, buttonLink: 'not json' } }]);
    bad({ homepage_banner_activities: [{ activity_id: '1', activity_name: 'a', order: 0, schema_data_list: badLink }] }, /buttonLink/);
});

test('the plan: phase 2 with phases is a plan seller; the tasks carry their status, progress, rewards (a count of cards), countdowns in seconds', () => {
    const r = readPlan(planData(), { nowMs: NOW_MS });
    assert.equal(r.isNewSailPlanTask, true);
    assert.deepEqual(r.meta, {
        title: '示例计划', subtitle: '三十天示例', phaseCode: 2, phase: 'InProgress', phaseKnownToPage: true, countdownSeconds: 7200, countdownEndsAt: '2026-10-08 16:35:50',
        totalClaimedNoteQuota: 500, pendingCardCount: 1, colorVersion: 2, extraFields: [],
    });
    assert.deepEqual(r.phases.map((p) => [p.stageCode, p.stageName, p.locked, p.completed, p.current]), [['foundations', 'Intro', false, false, true], ['advanced', 'Intermediate', true, false, false], ['transition', 'Conversion', true, true, false]]);
    assert.deepEqual(r.currentStages, ['foundations']);
    assert.equal(r.phases[2].sectionHeader.trafficCardCount, 2);
    assert.equal(r.phases[0].sectionHeader.tip, tipText);
    const [t1, t2] = r.phases[0].tasks;
    assert.deepEqual([t1.strategyId, t1.status, t1.statusKnown, t1.progress, t1.rewards], [3001, 'in_progress', true, { current: 1, target: 2 }, [{ type: 'note', amount: 2, countdownSeconds: null }]]);
    assert.deepEqual(t1.actions, [{ text: '去做任务', type: 'url', disabled: false, target: '/app-note/publish-item-select?source=newMerchantTask' }]);
    assert.deepEqual(t1.bottomHint, { text: '示例提示', type: 'code', target: 'postNote' });
    assert.equal(t2.progress, null, 'no progress object is not a 0/0');
    assert.deepEqual(t2.rewards, [{ type: 'note', amount: 1, countdownSeconds: 3600 }]);
    assert.equal(t2.bottomHint, null);
    assert.equal(t2.optionalComplete, true);
});

test('the plan: which phases make a plan seller is the page\'s rule — 2 with phases, or 3; 1, 4, and 2 without phases are not; an unknown phase or stage or status is named, not dropped', () => {
    const task = (phaseCode, phases) => readPlan(planData({ phaseCode, phases }), { nowMs: NOW_MS });
    assert.equal(task(2).isNewSailPlanTask, true);
    assert.equal(task(3).isNewSailPlanTask, true);
    assert.equal(task(1).isNewSailPlanTask, false);
    assert.equal(task(4).isNewSailPlanTask, false);
    assert.equal(task(2, []).isNewSailPlanTask, false);
    const four = task(4);
    assert.deepEqual([four.meta.phase, four.meta.phaseKnownToPage, four.meta.phaseCode], [null, false, 4]);
    const odd = task(2, [{ stage_code: 'bonus', title: 't', locked: false, completed: false, current: true, task_section_header: { title: 'x' }, tasks: [task_(), task_({ status: 'paused' })] }]);
    assert.equal(odd.phases[0].stageName, null);
    assert.deepEqual(odd.phases[0].tasks.map((x) => x.statusKnown), [true, false]);
    function task_(over) { return { strategy_id: 1, title: 't', status: 'completed', actions: [], ...over }; }
});

test('the plan: no countdown is null, a countdown of 0 or -1 is none; the platform saying response.success false is a PLATFORM_ERROR, a missing one SCHEMA_MISMATCH', () => {
    assert.equal(readPlan(planData({ countdown: 0 }), { nowMs: NOW_MS }).meta.countdownEndsAt, null);
    assert.equal(readPlan(planData({ countdown: 1 }), { nowMs: NOW_MS }).meta.countdownEndsAt, '2026-10-08 14:35:51');
    assert.equal(readPlan(planData({ countdown: -1 }), { nowMs: NOW_MS }).meta.countdownEndsAt, null);
    const noCountdown = planData();
    delete noCountdown.meta.countdown_time;
    assert.equal(readPlan(noCountdown, { nowMs: NOW_MS }).meta.countdownSeconds, null);
    const refused = { ...planData(), response: { success: false, msg: '计划已结束' } };
    assert.throws(() => readPlan(refused, { nowMs: NOW_MS }), (e) => e.code === 'PLATFORM_ERROR' && /计划已结束/.test(e.message) && e.platformStated === true);
    const noResponse = planData();
    delete noResponse.response;
    assert.throws(() => readPlan(noResponse, { nowMs: NOW_MS }), (e) => mismatch(e) && /response/.test(e.message));
    const bad = (mut, re) => { const d = planData(); mut(d); assert.throws(() => readPlan(d, { nowMs: NOW_MS }), (e) => mismatch(e) && re.test(e.message)); };
    bad((d) => { delete d.meta; }, /meta/);
    bad((d) => { d.meta.phase_code = '2'; }, /phase_code/);
    bad((d) => { delete d.phases; }, /phases/);
    bad((d) => { delete d.phases[0].tasks; }, /tasks/);
    bad((d) => { delete d.phases[0].stage_code; }, /stage_code/);
    bad((d) => { d.phases[0].locked = 'no'; }, /locked/);
    bad((d) => { d.phases[0].tasks[0].progress = { current: 1 }; }, /target/);
    bad((d) => { delete d.phases[0].tasks[0].actions; }, /actions/);
    bad((d) => { d.phases[0].tasks[0].reward[0].amount = '2'; }, /amount/);
});

test('the layout is the page\'s: default for anyone who is not a plan seller, the plan layouts otherwise, the platform activity card only for a plan seller whose pool check said yes', () => {
    const plan = (phaseCode, phases) => readPlan(planData({ phaseCode, phases }), { nowMs: NOW_MS });
    const none = pageLayout({ plan: plan(4) });
    assert.equal(none.mode, 'default');
    assert.equal(none.cards.homePlatformActivity, true);
    assert.equal(none.cards.promoBanner, true);
    assert.equal(none.cards.newSailPlan, false);
    assert.equal(none.cards.joinGroupCard, false);
    assert.equal(none.newSellerGuideInstead, null);
    const running = pageLayout({ plan: plan(2), pool: { itemInPool: true } });
    assert.equal(running.mode, 'planInProgress');
    assert.deepEqual([running.cards.newSailPlan, running.cards.joinGroupCard, running.cards.homePlatformActivity, running.cards.promoBanner, running.cards.officialSupport], [true, true, true, false, false]);
    const notInPool = pageLayout({ plan: plan(2), pool: { itemInPool: false } });
    assert.equal(notInPool.cards.homePlatformActivity, false);
    assert.equal(notInPool.poolKnown, true);
    const unknown = pageLayout({ plan: plan(2), pool: null });
    assert.equal(unknown.cards.homePlatformActivity, false);
    assert.equal(unknown.poolKnown, false);
    const done = pageLayout({ plan: plan(3), pool: { itemInPool: true }, newGuide: false });
    assert.equal(done.mode, 'planCompleted');
    assert.deepEqual([done.cards.officialSupport, done.cards.joinGroupCard, done.cards.homePlatformActivity], [true, false, true]);
    assert.equal(done.newSellerGuideInstead, false);
    assert.equal(pageLayout({ plan: plan(4), newGuide: true }).newSellerGuideInstead, true);
});

test('the pool check, the audit banner, the guide flag, the CRM card: strict, and no contact is returned', () => {
    assert.deepEqual(readPool({ result: { success: true, code: 0 }, item_in_pool: true }), { poolConfigId: 27302, itemInPool: true, resultCode: 0 });
    assert.throws(() => readPool({ result: { success: false, code: 5 }, item_in_pool: false }), (e) => e.code === 'PLATFORM_ERROR');
    assert.throws(() => readPool({ result: { success: true }, item_in_pool: 'no' }), mismatch);
    assert.throws(() => readPool({ item_in_pool: true }), mismatch);


    assert.deepEqual(readApplyStatus({ in_enter_process: false }), { inEnterProcess: false, enterProcessStatus: null, banner: null, extraFields: [] });
    assert.match(readApplyStatus({ in_enter_process: true, enter_process_status: 'AUDIT_REJECT' }).banner.text, /未通过/);
    assert.match(readApplyStatus({ in_enter_process: true, enter_process_status: 'TO_SP_AUDIT' }).banner.text, /审核中/);
    assert.equal(readApplyStatus({ in_enter_process: true, enter_process_status: 'OTHER' }).banner, null, 'any other status hides the banner, as the page does');
    assert.throws(() => readApplyStatus({}), mismatch);
    assert.deepEqual(readNewGuide({ show: true }), { show: true, extraFields: [] });
    assert.throws(() => readNewGuide({ show: 'yes' }), mismatch);

    const crm = readCrm({ response: { success: true }, buttons: [{ text: 'MANAGER NAME HERE', ext: { avatar: 'https://img.example/m', desc: 'MANAGER DESC', url: 'https://img.example/qr', key: 'k' } }] });
    assert.deepEqual([crm.buttonCount, crm.cardShownByPage, crm.fields, crm.extFields], [1, true, ['ext', 'text'], ['avatar', 'desc', 'key', 'url']]);
    assert.doesNotMatch(JSON.stringify(crm), /MANAGER|img\.example/);
    assert.equal(readCrm({ response: { success: true }, buttons: [] }).cardShownByPage, false);
    assert.throws(() => readCrm({ response: { success: true } }), mismatch);
    assert.throws(() => readCrm({ buttons: [] }), (e) => mismatch(e) && /response/.test(e.message));
});

test('the friendly-merchant answer: the camelCase flags and snake_case lists are read as the wire has them; identity is the page\'s mapping; the lists are whitelisted', () => {
    const r = readQuality(QUALITY);
    assert.deepEqual(r.pageIdentity, { code: 2, name: 'NonFriendly', isFriendlyMerchant: false, source: r.pageIdentity.source });
    assert.deepEqual(r.flags, { forbiddenIndustry: false, specialInviteSeller: false, qualitySeller: false, boostHit: false, qualitySellerBufferHit: false, b3Below: true, gray: true });
    assert.equal(r.validDate, null);
    assert.deepEqual(r.qualityBenefits[0], { code: 'PLATFORM_EXPERT', name: '平台专家', scope: '全部友好商家', summary: '专家服务', desc: '专家描述', pathText: null, pathUrl: null, show: null, hasIcon: true });
    assert.equal(r.activityBenefits[0].show, true);
    assert.doesNotMatch(JSON.stringify(r), /img\.example/);
    const id = (over) => readQuality({ ...QUALITY, ...over }).pageIdentity;
    assert.deepEqual([id({ qualitySellerFlag: true }).code, id({ qualitySellerFlag: true }).isFriendlyMerchant], [3, true]);
    assert.deepEqual([id({ specialInviteSellerFlag: true }).code, id({ specialInviteSellerFlag: true }).isFriendlyMerchant], [4, true]);
    assert.equal(id({ forbiddenIndustryFlag: true, qualitySellerFlag: true, specialInviteSellerFlag: true }).code, 1, 'forbidden wins');
    assert.equal(id({ specialInviteSellerFlag: true, qualitySellerFlag: true }).code, 4, 'an invited seller is 4 before 3');
    assert.deepEqual(IDENTITIES, { 1: 'Forbidden', 2: 'NonFriendly', 3: 'Friendly', 4: 'InvitedFriendly', 5: 'B3Below' });
    // the flags the earlier answer did not have are absent (null), not false
    const old = { ...QUALITY };
    for (const k of ['isQualitySellerBufferHit', 'b3_below_flag', 'gray', 'valid_date']) delete old[k];
    const o = readQuality(old);
    assert.deepEqual([o.flags.qualitySellerBufferHit, o.flags.b3Below, o.flags.gray, o.validDate], [null, null, null, null]);
    const bad = (over, re) => assert.throws(() => readQuality({ ...QUALITY, ...over }), (e) => mismatch(e) && re.test(e.message));
    bad({ qualitySellerFlag: undefined }, /qualitySellerFlag/);
    bad({ forbiddenIndustryFlag: 0 }, /forbiddenIndustryFlag/);
    bad({ quality_benefit_list: undefined }, /quality_benefit_list/);
    bad({ activity_benefit_list: [{ benefit_name: 'x' }] }, /benefit_code/);
});

test('the guide: tasks with their status, the card count; the other sellers\' avatars and stories are counted, not shown', () => {
    const t = readNewSellerTasks(GUIDE_TASKS);
    assert.deepEqual(t.tasks.map((x) => [x.type, x.status, x.statusKnown, x.hasButtonUrl]), [['OPEN_ACCOUNT', 'FINISHED', true, false], ['UPGRADE_PRO', 'TODO', true, true]]);
    assert.deepEqual([t.canPublish, t.trafficCardCount], [true, 2]);
    assert.deepEqual(t.todayPublish, { publishedSellerCount: 1234, avatarCount: 2, usedByPage: false });
    assert.doesNotMatch(JSON.stringify(t), /img\.example/);
    assert.equal(readNewSellerTasks({ ...GUIDE_TASKS, task_list: [{ ...GUIDE_TASKS.task_list[0], task_status: 'ODD' }] }).tasks[0].statusKnown, false);
    assert.equal(readNewSellerTasks({ ...GUIDE_TASKS, today_publish_data: undefined }).todayPublish, null);
    for (const [over, re] of [[{ task_list: undefined }, /task_list/], [{ can_publish: undefined }, /can_publish/], [{ traffic_card_count: '2' }, /traffic_card_count/], [{ task_list: [{ task_name: 'x', task_status: 'TODO' }] }, /task_type/], [{ task_list: [{ task_type: 'T', task_name: 'x' }] }, /task_status/]]) {
        assert.throws(() => readNewSellerTasks({ ...GUIDE_TASKS, ...over }), (e) => mismatch(e) && re.test(e.message));
    }
    const c = readCardContent(CARD);
    assert.equal(c.caseCount, 2);
    assert.deepEqual(c.caseFields, ['avatar', 'content', 'desc', 'name', 'subtitle', 'uri']);
    assert.equal(c.quoteGroups, 1);
    assert.deepEqual(c.planCard, { title: '计划', desc: '陪跑', action: { text: '示例按钮', disabled: true } });
    assert.doesNotMatch(JSON.stringify(c), /OTHER SELLER|示例引语|img\.example/);
    assert.throws(() => readCardContent({}), mismatch);
    assert.throws(() => readCardContent({ response: { success: false, msg: 'no' }, card_content: {} }), (e) => e.code === 'PLATFORM_ERROR');
});

test('the rank board: counts, ranks and the metric dictionary only; no account, nickname, avatar or fan count', () => {
    const r = readRank(RANK, { pageSize: 3 });
    assert.deepEqual([r.total, r.read, r.withinPageSize, r.ranks, r.ranksConsecutiveFromOne], [200, 3, true, [1, 2, 3], true]);
    assert.deepEqual(r.metrics, [{ key: 'notePayGmvRange', name: '成交金额（元）' }, { key: 'noteReadCntRange', name: '阅读数' }]);
    assert.deepEqual(r.rowFields, ['rank,topDataMetrics,userAvatar,userFansNum,userId,userNickname']);
    assert.equal(r.board.sortName, '成交榜');
    assert.doesNotMatch(JSON.stringify(r), /RANKUSER|RANK NICK|img\.example|3000/);
    assert.equal(readRank({ ...RANK, dataList: [rankRow(1), rankRow(3)] }, { pageSize: 3 }).ranksConsecutiveFromOne, false);
    assert.equal(readRank({ dataList: [], total: 0 }, { pageSize: 3 }).read, 0);
    for (const [data, re] of [[{ total: 1 }, /dataList/], [{ dataList: [] }, /total/], [{ dataList: [{ userId: 'u', rank: 1 }], total: 1 }, /topDataMetrics/], [{ dataList: [{ userId: 'u', topDataMetrics: [] }], total: 1 }, /rank/]]) {
        assert.throws(() => readRank(data, { pageSize: 3 }), (e) => mismatch(e) && re.test(e.message));
    }
});

// ════════ the important messages ════════

test('the message query: the page\'s own form is level 100, page size 1 and the bound in SECONDS; --days sends the bound in MILLISECONDS', () => {
    assert.deepEqual(messageQuery({ nowMs: NOW_MS }), { information_levels: '100', page_size: 1, create_time_gt: Math.floor((NOW_MS - 7 * DAY) / 1000) });
    assert.deepEqual(messageQuery({ nowMs: NOW_MS, limit: 20, days: 30 }), { information_levels: '100', page_size: 20, create_time_gt: NOW_MS - 30 * DAY });
    assert.equal(MESSAGE_LEVEL, '100');
});

test('important messages: rows, unread by the page\'s rule, links masked and parsed, body and popup content withheld; the checks all hold', () => {
    const query = messageQuery({ nowMs: NOW_MS, limit: 20, days: 30 });
    const r = readImportantMessages({ page_no: 1, page_size: 20, total_count: 2, total_page: 1, msgs: [msgRow('M3', NOW_MS - DAY), msgRow('M2', NOW_MS - 2 * DAY, { status: 1 })] }, { query, nowMs: NOW_MS, days: 30 });
    assert.equal(r.messages.length, 2);
    assert.deepEqual(r.messages.map((m) => [m.id, m.unread, m.status]), [['M3', true, 0], ['M2', false, 1]]);
    assert.equal(r.unread, 1);
    assert.equal(r.messages[0].link.includes(SELLER), false);
    assert.match(r.messages[0].link, /sellerId=<id withheld>/);
    assert.deepEqual(r.messages[0].target, { page: 'item-mixed-capital', activityId: ID_A, subActivityId: ID_B });
    assert.deepEqual(r.messages[0].buttons[0].target, { page: 'item-mixed-capital', activityId: ID_A, subActivityId: ID_B });
    assert.equal(r.messages[0].category.name, '营销活动');
    assert.doesNotMatch(JSON.stringify(r), /BODY SECRET|img\.example|SELLERID0123/);
    assert.deepEqual(Object.values(r.checks).map((c) => c.agree), [true, true, true, true, true, true]);
    assert.deepEqual(r.problems, []);
    assert.equal(r.complete, true, 'fewer rows than asked for');
    assert.equal(r.totalCountIsRowsOnPage, true);
    assert.deepEqual(r.window, { form: 'milliseconds', sent: query.create_time_gt, unit: 'milliseconds (what the platform compares)', days: 30, rowsOutsideWindow: 0 });
});

test('important messages: a full page is not complete; nothing is the platform leaving the list key out with a count of 0; a count above 0 without the list is SCHEMA_MISMATCH', () => {
    const query = messageQuery({ nowMs: NOW_MS, limit: 1 });
    const one = readImportantMessages({ page_no: 1, page_size: 1, total_count: 1, total_page: 1, msgs: [msgRow('M3', NOW_MS - DAY)] }, { query, nowMs: NOW_MS });
    assert.equal(one.complete, false);
    const none = readImportantMessages({ page_no: 1, page_size: 1, total_count: 0, total_page: 0 }, { query, nowMs: NOW_MS });
    assert.deepEqual([none.messages.length, none.complete, none.problems], [0, true, []]);
    assert.throws(() => readImportantMessages({ page_no: 1, page_size: 1, total_count: 2, total_page: 1 }, { query, nowMs: NOW_MS }), (e) => mismatch(e) && /no msgs/.test(e.message));
    assert.throws(() => readImportantMessages({ page_no: 1, page_size: 1, total_count: 0, total_page: 0, msgs: null }, { query, nowMs: NOW_MS }), mismatch);
    assert.throws(() => readImportantMessages({ page_size: 1, total_count: 0, total_page: 0 }, { query, nowMs: NOW_MS }), (e) => mismatch(e) && /page_no/.test(e.message));
    assert.throws(() => readImportantMessages({ page_no: 1, page_size: 1, total_count: 1, total_page: 1, msgs: [msgRow('M', NOW_MS, { status: 2 })] }, { query, nowMs: NOW_MS }), (e) => mismatch(e) && /status/.test(e.message));
    assert.throws(() => readImportantMessages({ page_no: 1, page_size: 1, total_count: 1, total_page: 1, msgs: [msgRow('M', NOW_MS, { subject: undefined })] }, { query, nowMs: NOW_MS }), (e) => mismatch(e) && /subject/.test(e.message));
});

test('important messages: every row is held to what was asked — the level, the page size, the order, the ids, and the millisecond bound', () => {
    const q = (limit, days) => messageQuery({ nowMs: NOW_MS, limit, days });
    const read = (msgs, query, days = null, over = {}) => readImportantMessages({ page_no: 1, page_size: query.page_size, total_count: msgs.length, total_page: 1, msgs, ...over }, { query, nowMs: NOW_MS, days });
    const level = read([msgRow('A', NOW_MS - DAY, { information_level: 1 })], q(5, null));
    assert.equal(level.checks.levelIsTheAskedOne.agree, false);
    assert.match(level.problems[0], /information level 100/);
    assert.equal(read([msgRow('A', NOW_MS - DAY), msgRow('B', NOW_MS - 2 * DAY)], q(1, null), null, { page_size: 1 }).checks.withinAskedPageSize.agree, false);
    assert.equal(read([msgRow('A', NOW_MS - DAY)], q(5, null), null, { page_size: 9 }).checks.pageEcho.agree, false);
    assert.equal(read([msgRow('A', NOW_MS - 3 * DAY), msgRow('B', NOW_MS - 1 * DAY)], q(5, null)).checks.newestFirst.agree, false);
    assert.equal(read([msgRow('A', NOW_MS - DAY), msgRow('A', NOW_MS - 2 * DAY)], q(5, null)).checks.idsUnique.agree, false);
    // --days: a row older than the bound means the platform did not apply it
    const windowed = read([msgRow('A', NOW_MS - DAY), msgRow('B', NOW_MS - 20 * DAY)], q(5, 7), 7);
    assert.equal(windowed.checks.windowApplied.agree, false);
    assert.equal(windowed.window.rowsOutsideWindow, 1);
    assert.match(windowed.problems[0], /not newer than the asked window/);
    // without --days the page's seconds bound excludes nothing: rows older than its nominal seven days are counted, not a failure
    const pageForm = read([msgRow('A', NOW_MS - DAY), msgRow('B', NOW_MS - 20 * DAY)], q(5, null));
    assert.deepEqual(pageForm.problems, []);
    assert.equal(pageForm.window.form, 'page');
    assert.equal(pageForm.window.rowsOlderThanNominalWindow, 1);
    assert.match(pageForm.window.effect, /none/);
    assert.equal('windowApplied' in pageForm.checks, false);
});

// ── the reading's edges (from the mutation check: each is a behaviour a change to the reader would have broken) ──

test('edges: a link that is not a string is no activity (an array of one link is not it either); tied banner orders keep the platform\'s order; a row without a button link has none', () => {
    const link = `https://ark.example/app-promotion/activity/itemV2/${ID_A}/${ID_B}?step=0`;
    assert.equal(activityTarget([link]), null);
    assert.equal(activityTarget({ toString: () => link }), null);
    const row = (name, order, schema) => ({ activity_id: '-1', activity_name: name, order, schema_data_list: schema ?? bannerSchema() });
    const tied = readBannerActivities({ homepage_banner_activities: [row('X', 0), row('Y', 0), row('Z', 0), row('W', -1)] });
    assert.deepEqual(tied.rows.map((r) => r.activityName), ['W', 'X', 'Y', 'Z']);
    const noLink = JSON.stringify([{ banners: [{ bannerName: 'new-pc-background-img', bannerImages: [{ url: 'https://img.example/b' }] }], activityInfo: { isShowActivity: true } }]);
    const r = readBannerActivities({ homepage_banner_activities: [row('N', 0, noLink)] }).rows[0];
    assert.deepEqual([r.pcLink, r.pcTarget, r.hasAppLink, r.shownByPage], [null, null, false, true]);
    const empties = readBannerActivities({ homepage_banner_activities: [row('E', 0, ''), row('F', 1, '[]')] }).rows;
    assert.deepEqual(empties.map((x) => x.schemaEntries), [0, 0]);
    const appLink = readBannerActivities({ homepage_banner_activities: [row('A', 0, bannerSchema({ link: { pc: 'https://ark.example/p', app: 'xhsdiscover://x' } }))] }).rows[0];
    assert.deepEqual([appLink.pcLink, appLink.hasAppLink], ['https://ark.example/p', true]);
});

test('edges: dictionary lookups never see Object.prototype; an empty string is not a status, a type, an id or an account', () => {
    const phases = [{ stage_code: 'constructor', title: 't', locked: false, completed: false, current: true, task_section_header: { title: 'x' }, tasks: [] }];
    assert.equal(readPlan(planData({ phases }), { nowMs: NOW_MS }).phases[0].stageName, null);
    assert.equal(readPlan({ ...planData(), meta: { ...planData().meta, phase_code: 0 } }, { nowMs: NOW_MS }).meta.phaseKnownToPage, false);
    assert.equal(readApplyStatus({ in_enter_process: true, enter_process_status: 'toString' }).banner, null);
    assert.equal(readPlatformActivities({ platform_activities: [activityRow({ display_type: 7 })] }, { nowMs: NOW_MS }).rows[0].layout, null);
    const emptyStatus = planData();
    emptyStatus.phases[0].tasks[0].status = '';
    assert.throws(() => readPlan(emptyStatus, { nowMs: NOW_MS }), (e) => mismatch(e) && /status/.test(e.message));
    assert.throws(() => readNewSellerTasks({ ...GUIDE_TASKS, task_list: [{ ...GUIDE_TASKS.task_list[0], task_type: '' }] }), (e) => mismatch(e) && /task_type/.test(e.message));
    assert.throws(() => readRank({ dataList: [{ ...rankRow(1), userId: '' }], total: 1 }, { pageSize: 3 }), (e) => mismatch(e) && /userId/.test(e.message));
    const q = messageQuery({ nowMs: NOW_MS, limit: 5 });
    assert.throws(() => readImportantMessages({ page_no: 1, page_size: 5, total_count: 1, total_page: 1, msgs: [msgRow('', NOW_MS - DAY)] }, { query: q, nowMs: NOW_MS }), (e) => mismatch(e) && /\.id/.test(e.message));
});

test('edges: optional parts that are absent are null, not an error and not zero — a plan without color_version, a reward countdown of 0, a benefit link, a valid date, a card without its sections, a message without buttons', () => {
    const noColor = planData();
    delete noColor.meta.color_version;
    assert.equal(readPlan(noColor, { nowMs: NOW_MS }).meta.colorVersion, null);
    const zero = planData();
    zero.phases[0].tasks[0].reward[0].countdown_time = 0;
    assert.equal(readPlan(zero, { nowMs: NOW_MS }).phases[0].tasks[0].rewards[0].countdownSeconds, null);
    const q = readQuality({ ...QUALITY, valid_date: '2026-12-31', quality_benefit_list: [{ ...QUALITY.quality_benefit_list[0], path_url: 'https://ark.example/x?sellerId=ABC' }] });
    assert.equal(q.validDate, '2026-12-31');
    assert.equal(q.qualityBenefits[0].pathUrl, 'https://ark.example/x?sellerId=<id withheld>');
    const bare = readCardContent({ card_content: { title: 't' } });
    assert.deepEqual([bare.quoteGroups, bare.planCard, bare.caseCount, bare.caseFields], [null, null, null, []]);
    const query = messageQuery({ nowMs: NOW_MS, limit: 5 });
    const read = (m) => readImportantMessages({ page_no: 1, page_size: 5, total_count: 1, total_page: 1, msgs: [m] }, { query, nowMs: NOW_MS }).messages[0];
    const noButtons = msgRow('A', NOW_MS - DAY);
    delete noButtons.msg_buttons;
    assert.deepEqual(read(noButtons).buttons, []);
    assert.deepEqual(read({ ...noButtons, msg_buttons: null }).buttons, []);
    assert.deepEqual(read({ ...noButtons, msg_buttons: { external_buttons: [{ text: '看看' }], internal_buttons: [{ text: '内部', link: '/app-x/y' }] } }).buttons,
        [{ text: '看看', link: null, target: null, internal: false }, { text: '内部', link: '/app-x/y', target: null, internal: true }]);
});

test('edges: equal creation times are in order (a tie is not out of order); the platform\'s refusal of the pool check says so; the crm rows are marked as never seen', () => {
    const query = messageQuery({ nowMs: NOW_MS, limit: 5 });
    const tied = readImportantMessages({ page_no: 1, page_size: 5, total_count: 2, total_page: 1, msgs: [msgRow('A', NOW_MS - DAY), msgRow('B', NOW_MS - DAY)] }, { query, nowMs: NOW_MS });
    assert.equal(tied.checks.newestFirst.agree, true);
    assert.throws(() => readPool({ result: { success: false, code: 3 }, item_in_pool: false }), (e) => e.code === 'PLATFORM_ERROR' && e.platformStated === true && e.responseReceived === true && /result\.success false/.test(e.message));
    const noCountdown = planData();
    delete noCountdown.phases[0].tasks[0].reward[0].countdown_time;
    assert.equal(readPlan(noCountdown, { nowMs: NOW_MS }).phases[0].tasks[0].rewards[0].countdownSeconds, null);
    assert.equal(readCrm({ response: { success: true }, buttons: [] }).rowShapeSeen, false);
});

test('the layouts are the page\'s three configurations, card by card', () => {
    const plan = (phaseCode) => readPlan(planData({ phaseCode }), { nowMs: NOW_MS });
    assert.deepEqual(pageLayout({ plan: plan(4) }).cards, {
        dataOverview: true, todoList: true, newSailPlan: false, homePlatformActivity: true, businessSuggestions: true, officialSupport: true, joinGroupCard: false, promoBanner: true, messageCenter: true,
    });
    assert.deepEqual(pageLayout({ plan: plan(2), pool: { itemInPool: false } }).cards, {
        dataOverview: true, todoList: true, newSailPlan: true, homePlatformActivity: false, businessSuggestions: false, officialSupport: false, joinGroupCard: true, promoBanner: false, messageCenter: true,
    });
    assert.deepEqual(pageLayout({ plan: plan(3), pool: { itemInPool: false } }).cards, {
        dataOverview: true, todoList: true, newSailPlan: true, homePlatformActivity: false, businessSuggestions: false, officialSupport: true, joinGroupCard: false, promoBanner: false, messageCenter: true,
    });
});

test('edges 2: what each reader says when the platform says no, when a part is missing, and its dictionary entries', () => {
    // the platform refusing is a platform error that was stated and answered
    const refused = { ...planData(), response: { success: false, msg: '结束' } };
    assert.throws(() => readPlan(refused, { nowMs: NOW_MS }), (e) => e.code === 'PLATFORM_ERROR' && e.responseReceived === true && e.platformStated === true);
    // a banner row with no schema key at all, or null, is a banner that is not shown (the page's `|| "{}"`)
    const rows = readBannerActivities({ homepage_banner_activities: [
        { activity_id: '1', activity_name: 'a', order: 0 }, { activity_id: '2', activity_name: 'b', order: 1, schema_data_list: null },
        { activity_id: '3', activity_name: 'c', order: 2, schema_data_list: bannerSchema({ image: '' }) }, { activity_id: '4', activity_name: 'd', order: 3, schema_data_list: bannerSchema() },
    ] }).rows;
    assert.deepEqual(rows.map((x) => x.shownByPage), [false, false, false, true]);
    assert.deepEqual(rows.slice(2).map((x) => x.hasPageImage), [false, true]);
    // the page's phase enum
    assert.deepEqual([1, 2, 3].map((c) => readPlan(planData({ phaseCode: c }), { nowMs: NOW_MS }).meta.phase), ['NotStarted', 'InProgress', 'Completed']);
    // a benefit with no link has none; a link has its account parameter masked (see above)
    assert.equal(readQuality(QUALITY).activityBenefits[0].pathUrl, null);
    // the story cards' field names are the union over the cards, not the first one's
    const odd = readCardContent({ card_content: { cases: [{ name: 'a', uri: 'u' }, { name: 'b', extra: 1 }] } });
    assert.deepEqual(odd.caseFields, ['extra', 'name', 'uri']);
    // the board is the datacenter page's 成交榜 over all note types
    const rank = readRank(RANK, { pageSize: 3 });
    assert.deepEqual([rank.board.sortBy, rank.board.noteType], [REQUESTS.rank.body.sortBy, REQUESTS.rank.body.noteType]);
    assert.deepEqual([rank.board.sortBy, rank.board.noteType], [4, 0]);
});

test('edges 3: absent amounts and quotas are null (not an error, not 0); an empty stage, task status or metric key is refused; the window\'s boundary is exclusive', () => {
    const d = planData();
    delete d.phases[0].tasks[0].reward[0].amount;
    delete d.meta.total_claimed_note_quota;
    delete d.meta.pending_card_count;
    const r = readPlan(d, { nowMs: NOW_MS });
    assert.equal(r.phases[0].tasks[0].rewards[0].amount, null);
    assert.deepEqual([r.meta.totalClaimedNoteQuota, r.meta.pendingCardCount], [null, null]);
    const stage = planData();
    stage.phases[0].stage_code = '';
    assert.throws(() => readPlan(stage, { nowMs: NOW_MS }), (e) => mismatch(e) && /stage_code/.test(e.message));
    assert.throws(() => readNewSellerTasks({ ...GUIDE_TASKS, task_list: [{ ...GUIDE_TASKS.task_list[0], task_status: '' }] }), (e) => mismatch(e) && /task_status/.test(e.message));
    const metric = { ...rankRow(1), topDataMetrics: [{ metricKey: '', metricName: 'x', metricValue: 'y', highlight: false }] };
    assert.throws(() => readRank({ dataList: [metric], total: 1 }, { pageSize: 3 }), (e) => mismatch(e) && /metricKey/.test(e.message));
    // a message created exactly at the bound is not newer than it (the platform's "gt"): counted as outside, in both forms
    const q7 = messageQuery({ nowMs: NOW_MS, limit: 5 });
    const atNominal = readImportantMessages({ page_no: 1, page_size: 5, total_count: 2, total_page: 1, msgs: [msgRow('A', NOW_MS - 1000), msgRow('B', NOW_MS - 7 * DAY)] }, { query: q7, nowMs: NOW_MS });
    assert.equal(atNominal.window.rowsOlderThanNominalWindow, 1);
    const q3 = messageQuery({ nowMs: NOW_MS, limit: 5, days: 3 });
    const atBound = readImportantMessages({ page_no: 1, page_size: 5, total_count: 2, total_page: 1, msgs: [msgRow('A', NOW_MS - 1000), msgRow('B', NOW_MS - 3 * DAY)] }, { query: q3, nowMs: NOW_MS, days: 3 });
    assert.equal(atBound.window.rowsOutsideWindow, 1);
    assert.equal(atBound.checks.windowApplied.agree, false);
    // nothing came back: the bound was not checked against anything
    const none = readImportantMessages({ page_no: 1, page_size: 5, total_count: 0, total_page: 0 }, { query: q3, nowMs: NOW_MS, days: 3 });
    assert.deepEqual([none.checks.windowApplied.agree, none.checks.windowApplied.verified], [true, false]);
    // the page's own layouts have no literal for the activity card: the pool check decides
    assert.equal(pageLayout({ plan: readPlan(planData(), { nowMs: NOW_MS }), pool: { itemInPool: true } }).cards.homePlatformActivity, true);
});

test('edges 4: a number is a finite number; a button link that is JSON but not an object is refused; one phase is a plan; a message link may be absent, null or empty; one row verifies the bound', () => {
    assert.throws(() => readPlatformActivities({ platform_activities: [activityRow({ countdown_end_time: Infinity })] }, { nowMs: NOW_MS }), (e) => mismatch(e) && /countdown_end_time/.test(e.message));
    const arrayLink = JSON.stringify([{ banners: [{ bannerName: 'new-pc-background-img', bannerImages: [{ url: 'https://img.example/b' }] }], activityInfo: { isShowActivity: true, buttonLink: '[1,2]' } }]);
    assert.throws(() => readBannerActivities({ homepage_banner_activities: [{ activity_id: '1', activity_name: 'a', order: 0, schema_data_list: arrayLink }] }), (e) => mismatch(e) && /buttonLink \(parsed\) is not an object/.test(e.message));
    const onePhase = planData({ phases: [{ stage_code: 'foundations', title: 't', locked: false, completed: false, current: true, task_section_header: { title: 'x' }, tasks: [] }] });
    assert.equal(readPlan(onePhase, { nowMs: NOW_MS }).isNewSailPlanTask, true);
    const query = messageQuery({ nowMs: NOW_MS, limit: 5 });
    const link = (m) => readImportantMessages({ page_no: 1, page_size: 5, total_count: 1, total_page: 1, msgs: [m] }, { query, nowMs: NOW_MS }).messages[0];
    const base = msgRow('A', NOW_MS - DAY);
    const noLink = { ...base };
    delete noLink.link;
    assert.equal(link(noLink).link, null);
    assert.equal(link({ ...base, link: null }).link, null);
    assert.equal(link({ ...base, link: '' }).link, null);
    assert.equal(link({ ...base, link: '/app-x/y' }).link, '/app-x/y');
    const q1 = messageQuery({ nowMs: NOW_MS, limit: 5, days: 7 });
    const one = readImportantMessages({ page_no: 1, page_size: 5, total_count: 1, total_page: 1, msgs: [msgRow('A', NOW_MS - DAY)] }, { query: q1, nowMs: NOW_MS, days: 7 });
    assert.deepEqual([one.checks.windowApplied.agree, one.checks.windowApplied.verified], [true, true]);
});

test('edges 5: an activity id is a text; a countdown of one millisecond is one day left and one second is a countdown; a benefit needs a code and says whether it has an icon', () => {
    assert.throws(() => readPlatformActivities({ platform_activities: [activityRow({ activity_id: 12345 })] }, { nowMs: NOW_MS }), (e) => mismatch(e) && /activity_id/.test(e.message));
    const soon = readPlatformActivities({ platform_activities: [activityRow({ countdown_end_time: NOW_MS + 1 }), activityRow({ activity_id: 'B', countdown_end_time: NOW_MS })] }, { nowMs: NOW_MS }).rows;
    assert.deepEqual(soon.map((r) => r.countdown.daysLeft), [1, 0]);
    const one = planData();
    one.phases[0].tasks[0].reward[0].countdown_time = 1;
    assert.equal(readPlan(one, { nowMs: NOW_MS }).phases[0].tasks[0].rewards[0].countdownSeconds, 1);
    const benefit = (over) => readQuality({ ...QUALITY, quality_benefit_list: [{ ...QUALITY.quality_benefit_list[0], ...over }] }).qualityBenefits[0];
    assert.throws(() => benefit({ benefit_code: '' }), (e) => mismatch(e) && /benefit_code/.test(e.message));
    assert.equal(benefit({}).hasIcon, true);
    assert.equal(benefit({ icon_url: '' }).hasIcon, false);
    assert.equal(benefit({ icon_url: undefined }).hasIcon, false);
});

// ════════ the commands ════════

test('home-extras --view all on a seller whose plan has ended (phase 4): ten reads in the page\'s forms, signed as systemark; the pool is not asked, as the page does', async () => {
    const { r, h } = await runExtras({}, { plan: planData({ phaseCode: 4, countdown: 0 }) });
    assert.deepEqual(paths(h), [
        `GET ${PATHS.platformActivities}`, `GET ${PATHS.banners}`, `POST ${PATHS.plan}`, `POST ${PATHS.newGuide}`, `POST ${PATHS.quality}`, `POST ${PATHS.applyStatus}`,
        `POST ${PATHS.crm}`, `POST ${PATHS.newSellerTask}`, `POST ${PATHS.cardContent}`, `POST ${PATHS.rank}`,
    ]);
    for (const c of h.calls) assert.equal(c.app, 'systemark', c.url);
    const bySpec = Object.fromEntries(h.seen.map((s) => [s.pathname, s]));
    assert.deepEqual(bySpec[PATHS.platformActivities].query, { source: 'PC' });
    assert.equal(bySpec[PATHS.platformActivities].rawBody, null);
    assert.deepEqual(bySpec[PATHS.banners].query, { source: 'PC' });
    assert.deepEqual(bySpec[PATHS.plan].body, { channel: 'pc' });
    assert.equal(bySpec[PATHS.applyStatus].rawBody, null, 'the audit-status read has no body');
    assert.deepEqual(bySpec[PATHS.newGuide].body, {});
    assert.deepEqual(bySpec[PATHS.rank].body, REQUESTS.rank.body);
    assert.deepEqual(bySpec[PATHS.cardContent].body, { channel: 'PC' });
    for (const s of h.seen) assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
    assert.equal(r.view, 'all');
    assert.equal(r.complete, true);
    assert.deepEqual(r.problems, []);
    assert.equal(r.requests.length, 10);
    assert.equal(r.plan.isNewSailPlanTask, false);
    assert.equal(r.plan.layout.newSellerGuideInstead, false, 'in the all view the guide flag is known');
});

test('home-extras: a seller whose plan is over (phase 4) is reported as it is — no known phase, the default layout, the pool not asked', async () => {
    const { r, h } = await runExtras({ view: 'plan' }, { plan: planData({ phaseCode: 4, countdown: 0 }) });
    assert.deepEqual(paths(h), [`POST ${PATHS.plan}`]);
    assert.equal(r.plan.meta.phaseCode, 4);
    assert.equal(r.plan.meta.phaseKnownToPage, false);
    assert.equal(r.plan.isNewSailPlanTask, false);
    assert.equal(r.plan.pool.asked, false);
    assert.equal(r.plan.popups.asked, false, 'the popup queue is never read by this tool');
    assert.equal(r.plan.layout.mode, 'default');
    assert.match(r.observations.join('\n'), /phase_code 4 is not in the page's enum/);
});

test('home-extras: a plan seller also gets the pool check (the page\'s constant pool); the popup queue is never read; the layout follows the page\'s rule', async () => {
    const running = await runExtras({ view: 'plan' }, { pool: { result: { success: true, code: 0 }, item_in_pool: true } });
    assert.deepEqual(paths(running.h), [`POST ${PATHS.plan}`, `POST ${PATHS.pool}`]);
    assert.deepEqual(running.h.seen[1].body, { pool_config_id: 27302 });
    assert.equal(running.r.plan.pool.itemInPool, true);
    assert.equal(running.r.plan.popups.asked, false);
    assert.equal(running.r.plan.layout.mode, 'planInProgress');
    assert.equal(running.r.plan.layout.cards.homePlatformActivity, true);
    const done = await runExtras({ view: 'plan' }, { plan: planData({ phaseCode: 3 }) });
    assert.equal(done.r.plan.layout.mode, 'planCompleted');
    assert.equal(done.r.plan.layout.cards.homePlatformActivity, false, 'the pool said no');
});

test('home-extras --view activities / benefits / status / guide / rank each read only their own endpoints; the guide flag is asked once', async () => {
    const expected = {
        activities: [`GET ${PATHS.platformActivities}`, `GET ${PATHS.banners}`],
        benefits: [`POST ${PATHS.quality}`],
        status: [`POST ${PATHS.applyStatus}`, `POST ${PATHS.newGuide}`, `POST ${PATHS.crm}`],
        guide: [`POST ${PATHS.newGuide}`, `POST ${PATHS.newSellerTask}`, `POST ${PATHS.cardContent}`],
        rank: [`POST ${PATHS.rank}`],
        plan: [`POST ${PATHS.plan}`, `POST ${PATHS.pool}`],
    };
    for (const [view, want] of Object.entries(expected)) {
        const { r, h } = await runExtras({ view });
        assert.deepEqual(paths(h), want, view);
        assert.ok(r[view], `${view} is in the result`);
        assert.equal(Object.keys(r).filter((k) => ['activities', 'plan', 'benefits', 'status', 'guide', 'rank'].includes(k)).length, 1, view);
    }
    const all = await runExtras({});
    assert.equal(paths(all.h).filter((p) => p === `POST ${PATHS.newGuide}`).length, 1);
});

test('home-extras: what the result says — the page\'s rule per card, the units, the observations; nothing of a third party', async () => {
    const { r, out } = await runExtras({}, { crm: { response: { success: true }, buttons: [{ text: 'MANAGER NAME HERE', ext: { avatar: 'https://img.example/m', desc: 'D', url: 'https://img.example/qr', key: 'k' } }] } });
    assert.equal(r.activities.platform.shownByPage, 2);
    assert.equal(r.activities.banners.shownByPage, 2);
    assert.equal(r.benefits.pageIdentity.name, 'NonFriendly');
    assert.deepEqual(r.status.applyStatus, { inEnterProcess: false, enterProcessStatus: null, banner: null, extraFields: [] });
    assert.equal(r.status.newGuide.show, false);
    assert.equal(r.status.crm.buttonCount, 1);
    assert.equal(r.guide.shownByPage, false);
    assert.equal(r.guide.tasks.tasks.length, 2);
    assert.equal(r.rank.read, 3);
    assert.match(r.units.plan, /seconds/);
    assert.match(r.units.plan, /500 曝光/);
    assert.equal(out.sensitive, false);
    const text = JSON.stringify(r);
    for (const secret of ['MANAGER NAME HERE', 'RANKUSER', 'RANK NICK', 'OTHER SELLER SHOP', 'img.example', '示例引语']) assert.equal(text.includes(secret), false, secret);
});

test('home-extras --raw returns the platform\'s answers and marks the result sensitive, with a warning', async () => {
    const { r, out, h } = await runExtras({ view: 'rank', raw: true });
    assert.equal(out.sensitive, true);
    assert.deepEqual(r.raw.rank, RANK);
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('home-extras over HTTP: an endpoint that wants the page\'s signature (406) is reported as refused, the others are still read, the run is incomplete — and any other failure stops it', async () => {
    const forced = new Set([PATHS.newGuide, PATHS.quality, PATHS.rank]);
    const h = harness(platform(), { statusFor: (p) => (forced.has(p) ? 406 : 200) });
    const { r } = await runExtras({ transport: 'http' }, {}, h);
    assert.equal(r.complete, false);
    assert.deepEqual(r.refused.map((x) => x.request).sort(), [`POST ${PATHS.newGuide}`, `POST ${PATHS.quality}`, `POST ${PATHS.rank}`].sort());
    assert.equal(r.benefits.read, false);
    assert.equal(r.benefits.refused.httpStatus, 406);
    assert.equal(r.rank.read, false);
    assert.equal(r.status.newGuide.read, false);
    assert.equal(r.status.applyStatus.inEnterProcess, false, 'the accepted ones of the same view are read');
    assert.equal(r.guide.shownByPage, null, 'the flag is unknown, not false');
    assert.equal(r.guide.tasks.tasks.length, 2);
    assert.equal(r.plan.layout.newSellerGuideInstead, null);
    assert.equal(r.problems.length, 3);
    assert.ok(h.notes.some((n) => /\[INCOMPLETE\] 3 read\(s\) were refused/.test(n)));
    // the same 406 over the page transport is not a "page signature" matter: it is an error
    const p = harness(platform(), { statusFor: (path) => (path === PATHS.quality ? 406 : 200) });
    await assert.rejects(() => extrasCmd.run({ view: 'benefits', transport: 'page' }, p.ctx), (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === 406);
    // a server error over HTTP stops the run
    const s = harness(platform(), { statusFor: (path) => (path === PATHS.quality ? 500 : 200) });
    await assert.rejects(() => extrasCmd.run({ view: 'benefits', transport: 'http' }, s.ctx), (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === 500);
    // and a login stop is a login stop
    const l = harness(platform(), { statusFor: () => 401 });
    await assert.rejects(() => extrasCmd.run({ view: 'activities', transport: 'http' }, l.ctx), (e) => e.exitCode === 77);
});

test('home-extras: a changed answer is SCHEMA_MISMATCH through the command, and bad options are refused before anything is sent', async () => {
    const h = harness(platform({ platform: { platform_activities: undefined } }));
    await assert.rejects(() => extrasCmd.run({ view: 'activities' }, h.ctx), mismatch);
    const bad = harness(platform());
    await assert.rejects(() => extrasCmd.run({ view: 'everything' }, bad.ctx), usage);
    assert.equal(bad.seen.length, 0);
});

test('home-notices (the page\'s own request): the newest important message, the level and size asked, the bound in seconds as the page sends it', async () => {
    const { r, h } = await runNotices({});
    assert.deepEqual(paths(h), [`GET ${PATHS.importantMessages}`]);
    assert.deepEqual(h.seen[0].query, { information_levels: '100', page_size: '1', create_time_gt: String(Math.floor((NOW_MS - 7 * DAY) / 1000)) });
    assert.equal(h.seen[0].rawBody, null);
    assert.equal(h.calls[0].app, 'systemark');
    assert.deepEqual(r.asked, { informationLevel: 100, limit: 1, pageForm: true });
    assert.equal(r.read, 1);
    assert.equal(r.messages[0].id, 'M3');
    assert.equal(r.messages[0].createdTs, Math.floor((NOW_MS - DAY) / 1000));
    assert.equal(r.window.form, 'page');
    assert.match(r.scope, /newest important message/);
    assert.equal(r.complete, false, 'a full page may have more behind it');
    assert.ok(!h.notes.some((n) => /INCOMPLETE/.test(n)), 'the default run is the page\'s request, not a listing: no incomplete warning');
    assert.deepEqual(r.problems, []);
    assert.match(r.notes.join('\n'), /seconds.*milliseconds/);
});

test('home-notices --limit and --days: the listing is held to the bound in milliseconds and to the level; an ignored bound would be a problem', async () => {
    const { r, h } = await runNotices({ limit: '20', days: '7' });
    assert.deepEqual(h.seen[0].query, { information_levels: '100', page_size: '20', create_time_gt: String(NOW_MS - 7 * DAY) });
    assert.deepEqual(r.messages.map((m) => m.id), ['M3', 'M2'], 'M1 is 20 days old: the platform leaves it out');
    assert.equal(r.complete, true);
    assert.equal(r.checks.windowApplied.agree, true);
    assert.deepEqual(r.asked, { informationLevel: 100, limit: 20, days: 7 });
    // a platform that ignores the bound hands back the old row: the check says so and the note says it on stderr
    const ignoring = harness(platform({ messagesAnswer: () => ({ page_no: 1, page_size: 20, total_count: 3, total_page: 1, msgs: MESSAGES }) }));
    const bad = await runNotices({ limit: '20', days: '7' }, {}, ignoring);
    assert.equal(bad.r.checks.windowApplied.agree, false);
    assert.equal(bad.r.problems.length, 1);
    assert.ok(ignoring.notes.some((n) => /\[CHECK\].*not newer than the asked window/.test(n)));
    // a full listing page says it may be incomplete when --limit was given
    const full = await runNotices({ limit: '2' });
    assert.equal(full.r.complete, false);
    assert.ok(full.h.notes.some((n) => /\[INCOMPLETE\] 2 message/.test(n)));
});

test('home-notices: no message is an empty result (the platform leaves the list key out); --raw returns the answer and marks it sensitive; bad options are usage errors', async () => {
    const { r } = await runNotices({ days: '1' });
    assert.deepEqual([r.read, r.complete, r.messages], [0, true, []]);
    assert.equal(r.reported.totalCount, 0);
    const raw = await runNotices({ raw: true });
    assert.equal(raw.out.sensitive, true);
    assert.match(raw.r.raw.msgs[0].body, /BODY SECRET/);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
    const plain = await runNotices({});
    assert.equal(plain.out.sensitive, false);
    assert.doesNotMatch(JSON.stringify(plain.r), /BODY SECRET/);
    for (const o of [{ limit: '0' }, { limit: 'x' }, { limit: '51' }, { days: '0' }, { days: '91' }, { days: '1.5' }]) {
        const h = harness(platform());
        await assert.rejects(() => noticesCmd.run(o, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
});

test('home-notices over HTTP: accepted unsigned and identical to the page\'s answer', async () => {
    const page = await runNotices({ limit: '20', days: '30' });
    const http = await runNotices({ limit: '20', days: '30', transport: 'http' });
    assert.deepEqual(http.r.messages, page.r.messages);
    assert.deepEqual(http.r.checks, page.r.checks);
    assert.equal(http.r.complete, page.r.complete);
});

test('home-extras: the observations name what the page\'s enums do not know (display type, plan stage, plan task status, guide task status); asOf is Beijing time', async () => {
    const phases = [{ stage_code: 'bonus', title: 't', locked: false, completed: false, current: true, task_section_header: { title: 'x' },
        tasks: [{ strategy_id: 9, title: 'x', status: 'paused', actions: [] }] }];
    const { r } = await runExtras({}, {
        platform: { platform_activities: [activityRow({ display_type: 9, content: {} })] },
        plan: planData({ phaseCode: 2, phases }),
        newSellerTask: { ...GUIDE_TASKS, task_list: [{ task_type: 'ODD_TASK', task_name: 'x', task_status: 'STUCK' }] },
    });
    const obs = r.observations.join('\n');
    assert.match(obs, /platform activity ACT_A: display_type 9 is not in the page's enum/);
    assert.match(obs, /plan stage "bonus" is not in the page's enum/);
    assert.match(obs, /plan task 9: status "paused" is not in the page's enum/);
    assert.match(obs, /guide task ODD_TASK: status "STUCK" is not in the page's enum/);
    assert.equal(r.asOf, '2026-10-08 14:35:50');
    const known = (await runExtras({})).r;
    assert.deepEqual(known.observations, []);
});

test('home-extras: a refused card names the request that was refused (not another); an empty --view is a usage error, not "all"', async () => {
    const h = harness(platform(), { statusFor: (p) => ([PATHS.newGuide, PATHS.quality].includes(p) ? 406 : 200) });
    const { r } = await runExtras({ transport: 'http', view: 'benefits' }, {}, h);
    assert.equal(r.benefits.refused.request, `POST ${PATHS.quality}`);
    const g = harness(platform(), { statusFor: (p) => ([PATHS.newGuide, PATHS.quality].includes(p) ? 406 : 200) });
    const all = (await runExtras({ transport: 'http' }, {}, g)).r;
    assert.equal(all.status.newGuide.refused.request, `POST ${PATHS.newGuide}`);
    assert.equal(all.benefits.refused.request, `POST ${PATHS.quality}`);
    const bad = harness(platform());
    await assert.rejects(() => extrasCmd.run({ view: '' }, bad.ctx), usage);
    assert.equal(bad.seen.length, 0);
});

test('home-notices: the limits are inclusive (50 and 90 are allowed), the scope says what was asked, asOf is Beijing time, --raw warns only when there is something raw and is sensitive only then', async () => {
    const top = await runNotices({ limit: '50', days: '90' });
    assert.equal(top.h.seen[0].query.page_size, '50');
    assert.equal(top.r.asOf, '2026-10-08 14:35:50');
    assert.match(top.r.scope, /newest 50 important message\(s\) newer than 90 day\(s\)/);
    assert.match((await runNotices({ limit: '5' })).r.scope, /^the newest 5 important message\(s\)$/);
    assert.match((await runNotices({ days: '3' })).r.scope, /^the newest 1 important message\(s\) newer than 3 day\(s\)$/);
    assert.match((await runNotices({})).r.scope, /page's own request/);
    // a run that is not --raw does not warn about raw content, however many messages it read
    const plain = await runNotices({ limit: '5' });
    assert.ok(plain.r.read > 0);
    assert.ok(!plain.h.notes.some((n) => /\[RAW\]/.test(n)));
    // --raw with nothing to return: no warning, not sensitive
    const empty = await runNotices({ days: '1', raw: true });
    assert.equal(empty.r.read, 0);
    assert.ok(!empty.h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.equal(empty.out.sensitive, false);
});

test('through the CLI: both commands are listed, bad options exit 2 without touching the browser, and the helps say what is not done', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['home-extras', '--view', 'x'], ['home-notices', '--limit', '0'], ['home-notices', '--days', '999']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        assert.equal(chrome.count(), 0);
        const list = (await cli(['--help'], {})).stdout;
        assert.match(list, /\n  home-extras /);
        assert.match(list, /\n  home-notices /);
        const h = await cli(['home-extras', '--help'], {});
        assert.equal(h.code, 0);
        assert.match(h.stdout, /--view/);
        assert.match(h.stdout, /406/);
        const n = await cli(['home-notices', '--help'], {});
        assert.match(n.stdout, /MILLISECONDS/);
    } finally {
        await chrome.close();
    }
});

test('the sources: neither command sends through anything but readPlatform (comments aside) — no write helper, no raw transport call', async () => {
    const { readFile } = await import('node:fs/promises');
    for (const f of ['src/commands/home-extras.mjs', 'src/commands/home-notices.mjs']) {
        const code = (await readFile(new URL(`../${f}`, import.meta.url), 'utf8')).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
        assert.doesNotMatch(code, /writePlatform|transport\.request|callPlatform|probeRead|\.request\(/, f);
        assert.match(code, /readPlatform\(/, f);
        assert.doesNotMatch(code, /claim_activity_traffic_card|open\/message\/msg\/read|msgs\/read/, f);
    }
});

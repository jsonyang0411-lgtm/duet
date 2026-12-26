// 首页补全 (home-extras, home-notices), read only: the cards of /app-system/home that src/ark/home.mjs does not cover — 平台活动, 首页横幅, 新帆计划, 新商引导, 入驻审核, 加入社群,
// 友好（优质）商家权益, 优秀账号榜 and the 重要消息 list. Pure: the requests the page sends (captured 2026-09-28 .. 10-09, and read live 2026-10-13 with the guarded `xhs probe`) and a
// strict reading of each answer. Everything here is what the page's code (systemark `index` chunk, modules 52045 / 28256 / 38355; sellerark chunk 1019, module 90091; the legacy ark
// layout for important-msgs) does with the answer, and nothing is a verdict of this tool:
//
//   * the home page first renders the DEFAULT layout (rL) and requests every card's data; once newSailPlan/fetchNewSailPlanTaskInfo and checkinpool have answered it switches to
//     the plan layout (rT while the plan runs, rA once it is completed) — `pageLayout` repeats that decision from the page's code. A seller whose plan phase is not 2 (with phases) or 3
//     is not a "new sail plan task" seller and keeps the default layout: platform activities, banners, advice, official support, message centre;
//   * the platform's own words define the units: the plan's reward is 笔记流量卡 "每张面额 500 曝光" (the tip text), the card shows 累计奖励 N 曝光; a task's reward.amount is a count of
//     流量卡; countdown_time is SECONDS (the page adds countdown_time * 1000 to Date.now()), -1 is no countdown; countdown_end_time of an activity is a millisecond epoch;
//   * open/message/v2/important-msgs (probed 2026-10-13): page_size is applied; create_time_gt is compared in MILLISECONDS — the page sends seconds, so the page's 7-day window
//     excludes nothing (a message 5 days old came back for a 1-day bound in seconds, and was excluded for the same bound in ms); page_no is echoed but not applied (page 2 answered
//     page 1's row); total_count is the number of rows on the page, not a total (1 for page_size 1, 3 for page_size 20 over the same three messages).
//
// Never sent: the cards' actions (claim_activity_traffic_card, star_partner/claim_activity_traffic_card: 领取), the popups' buttons, anything the cards link to, reading a message
// (open/message/msg/read, msgs/read: marks it read). Not registered although the home page asks them, because their page code is not in the downloaded bundles (the shell's):
// home/get_shop_score, message/query_pop_window(_am), deliver/resource/data, search/pagekeyword, agentplatform/ark/mio/showbanner (its own parameter is skip_fatigue_check: the
// platform counts the showings), mio/homepage/guide-config, ark/ai/list_quick_point; and rocking/tob/resource/plan/batch/get is on another host (www.xiaohongshu.com).
// Never returned: an avatar, the CRM card's contact (text, avatar, description, QR code), the third-party accounts of the rank board and the seller stories of the guide.

import { XhsError } from '../errors.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const stamp = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

export const EXTRAS_APP = 'systemark';
const SOURCE = 'PC';
export const POOL_CONFIG_ID = 27302;
export const MESSAGE_LEVEL = '100';
export const PAGE_WINDOW_DAYS = 7;
const DAY_MS = 86400 * 1000;

/** Every request of these commands, as the page sends it (method, path, query, body). `body: undefined` is a POST with no body at all. */
export const REQUESTS = Object.freeze({
    platformActivities: Object.freeze({ method: 'GET', path: '/api/edith/get_seller_ark_home_platform_activities', query: Object.freeze({ source: SOURCE }) }),
    banners: Object.freeze({ method: 'GET', path: '/edith/api/seller/get_homepage_banner_activities', query: Object.freeze({ source: SOURCE }) }),
    plan: Object.freeze({ method: 'POST', path: '/api/edith/get_new_sail_plan_task_info', body: Object.freeze({ channel: 'pc' }) }),
    pool: Object.freeze({ method: 'POST', path: '/api/edith/seller/checkinpool', body: Object.freeze({ pool_config_id: POOL_CONFIG_ID }) }),
    applyStatus: Object.freeze({ method: 'POST', path: '/edith/api/seller/query_merchant_apply_status' }),
    newGuide: Object.freeze({ method: 'POST', path: '/edith/api/seller/query_hit_new_guide', body: Object.freeze({}) }),
    crm: Object.freeze({ method: 'POST', path: '/api/edith/seller/query_seller_crm_result', body: Object.freeze({}) }),
    quality: Object.freeze({ method: 'POST', path: '/edith/api/seller/query_quality_merchant_type', body: Object.freeze({}) }),
    newSellerTask: Object.freeze({ method: 'POST', path: '/edith/api/seller/query_new_seller_task', body: Object.freeze({}) }),
    cardContent: Object.freeze({ method: 'POST', path: '/api/edith/seller/get_new_sail_plan_card_content', body: Object.freeze({ channel: 'PC' }) }),
    rank: Object.freeze({ method: 'POST', path: '/api/edith/business/data/note/user/rank/v2/list', body: Object.freeze({ noteType: 0, sortBy: 4, isSelf: false, pageNo: 1, pageSize: 3 }) }),
    importantMessages: Object.freeze({ method: 'GET', path: '/api/edith/open/message/v2/important-msgs' }),
});
export const PATHS = Object.freeze(Object.fromEntries(Object.entries(REQUESTS).map(([k, v]) => [k, v.path])));

/** A request's spec for `req(site, path, spec)`: a fresh body object (the frozen ones stay untouched). */
export function specOf(name) {
    const r = REQUESTS[name];
    if (!r) throw new Error(`no such request: ${name}`);
    return { method: r.method, ...(r.query ? { query: { ...r.query } } : {}), ...(r.body !== undefined ? { body: { ...r.body } } : {}) };
}

// ── small readers ──

function text(v, what, { empty = true } = {}) {
    if (typeof v !== 'string' || (!empty && v === '')) throw changed(`${what} is ${v === undefined ? 'missing' : `not ${empty ? 'a text' : 'a non-empty text'}`}`);
    return v;
}
function int(v, what) {
    if (!Number.isInteger(v)) throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not an integer`);
    return v;
}
function num(v, what) {
    if (!isFiniteNumber(v)) throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not a number`);
    return v;
}
function bool(v, what) {
    if (typeof v !== 'boolean') throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not a boolean`);
    return v;
}
function list(v, what) {
    if (!Array.isArray(v)) throw changed(`${what} is ${v === undefined ? 'missing' : 'not a list'}; a missing list is not an empty result`);
    return v;
}
function obj(v, what) {
    if (!isObject(v)) throw changed(`${what} is ${v === undefined ? 'missing' : 'not an object'}`);
    return v;
}
const optText = (v, what) => (v === undefined || v === null ? null : text(v, what));
const optBool = (v, what) => (v === undefined || v === null ? null : bool(v, what));
const extraKeys = (o, known) => Object.keys(o).filter((k) => !known.includes(k)).sort();
/** A dictionary lookup that never sees Object.prototype (a platform value of "constructor" or "toString" is not a name in the table). */
const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : null);

/** An id a link carries for the account itself is not returned (the home page's own convention): sellerId and the like. */
const ACCOUNT_PARAM = /([?&;](?:seller_?id|v_?seller_?id|user_?id|advertiser_?id|shop_?id|store_?id)=)[^&#]*/gi;
export const maskLink = (link) => (typeof link === 'string' ? link.replace(ACCOUNT_PARAM, '$1<id withheld>') : link);

/**
 * The activity a campaign link opens: /app-promotion/activity/<page>/<activityId>/<subActivityId> (the 营销活动 pages; /thor/activity/activity/… is the same page behind the app shell).
 * The ids are the platform's activity ids (24 hex), the keys `xhs activity --activity-id … --sub-activity-id …` takes. null when the link is not of that form.
 */
const ACTIVITY_LINK = /\/(?:app-promotion|thor)\/activity\/(?:activity\/)?([A-Za-z0-9_-]+)\/([0-9a-f]{24})\/([0-9a-f]{24})(?:[/?#]|$)/;
export function activityTarget(link) {
    if (typeof link !== 'string') return null;
    const m = ACTIVITY_LINK.exec(link);
    return m ? { page: m[1], activityId: m[2], subActivityId: m[3] } : null;
}

/** `data.response` of the answers that carry the platform's own {success, msg}: false is the platform saying no (the page throws on it for the card content). */
function checkResponse(data, what, { required }) {
    const r = data.response;
    if (r === undefined) {
        if (required) throw changed(`${what}: the answer has no response.success (seen on every answer of this endpoint)`);
        return null;
    }
    obj(r, `${what}.response`);
    const ok = bool(r.success, `${what}.response.success`);
    if (!ok) throw new XhsError('PLATFORM_ERROR', `${what} answered response.success false${typeof r.msg === 'string' && r.msg ? `: ${r.msg}` : ''}`, { platformStated: true, responseReceived: true });
    return ok;
}

// ── 平台活动 (HomePlatformActivity) ──

/** display_type of a platform activity card: the page's enum aM (whole image 1, image + text 2). */
export const DISPLAY_TYPES = Object.freeze({ 1: 'WHOLE_IMAGE', 2: 'SPLIT_IMAGE_TEXT' });
const PAGE_SHOWS_ACTIVITIES = 2;      // .filter(has activityId).slice(0, 2)

export function readPlatformActivities(data, { nowMs }) {
    obj(data, '首页 platform activities: the answer\'s data');
    const rows = list(data.platform_activities, '首页 platform_activities');
    const known = ['activity_id', 'activity_name', 'card_title', 'display_type', 'content', 'countdown_end_time', 'action_button'];
    let withIdSoFar = 0;
    const out = rows.map((a, i) => {
        const where = `platform_activities[${i}]`;
        obj(a, where);
        const rawId = a.activity_id;
        if (rawId !== undefined && rawId !== null) text(rawId, `${where}.activity_id`);
        const id = typeof rawId === 'string' && rawId !== '' ? rawId : null;
        const displayType = int(a.display_type, `${where}.display_type`);
        // the split image + text card (type 2, the only one seen) reads content.dynamic_texts and content.image_urls; the whole-image card (type 1) reads content.main_image_url
        const split = displayType === 2;
        const content = split ? obj(a.content, `${where}.content`) : (isObject(a.content) ? a.content : {});
        const texts = (split ? list(content.dynamic_texts, `${where}.content.dynamic_texts`) : (Array.isArray(content.dynamic_texts) ? content.dynamic_texts : [])).map((t, j) => {
            obj(t, `${where}.content.dynamic_texts[${j}]`);
            return { text: text(t.text, `${where}.content.dynamic_texts[${j}].text`), highlight: optText(t.highlight_text, `${where}.content.dynamic_texts[${j}].highlight_text`) };
        });
        const images = split ? list(content.image_urls, `${where}.content.image_urls`) : (Array.isArray(content.image_urls) ? content.image_urls : []);
        images.forEach((u, j) => text(u, `${where}.content.image_urls[${j}]`));
        const button = obj(a.action_button, `${where}.action_button`);
        let countdown = null;
        if (a.countdown_end_time !== undefined && a.countdown_end_time !== null) {
            const end = num(a.countdown_end_time, `${where}.countdown_end_time`);
            // as the page: days left = ceil((end - now) / 1 day), 0 when it is past
            countdown = { endMs: end, endsAt: stamp(end), daysLeft: end - nowMs <= 0 ? 0 : Math.ceil((end - nowMs) / DAY_MS) };
        }
        let shown = false;
        let why = null;
        if (id === null) why = 'no activity_id (the page drops it)';
        else if (withIdSoFar >= PAGE_SHOWS_ACTIVITIES) why = `beyond the first ${PAGE_SHOWS_ACTIVITIES} the page shows`;
        else shown = true;
        if (id !== null) withIdSoFar += 1;
        const extra = extraKeys(a, known);
        return {
            activityId: id,
            activityName: text(a.activity_name, `${where}.activity_name`),
            cardTitle: text(a.card_title, `${where}.card_title`),
            displayType,
            layout: own(DISPLAY_TYPES, displayType),
            countdown,
            texts,
            imageCount: images.length + (typeof content.main_image_url === 'string' && content.main_image_url !== '' ? 1 : 0),
            button: {
                text: text(button.text, `${where}.action_button.text`), actionType: int(button.action_type, `${where}.action_button.action_type`),
                link: maskLink(text(button.link, `${where}.action_button.link`)), target: activityTarget(button.link),
            },
            shownByPage: shown,
            ...(why ? { notShownBecause: why } : {}),
            ...(extra.length ? { extraFields: extra } : {}),
        };
    });
    return { count: out.length, shownByPage: out.filter((r) => r.shownByPage).length, rows: out };
}

// ── 首页横幅 (PromoBanner) ──

const BANNER_IMAGE_NAME = 'new-pc-background-img';

export function readBannerActivities(data) {
    obj(data, '首页 banners: the answer\'s data');
    const rows = list(data.homepage_banner_activities, '首页 homepage_banner_activities');
    const out = rows.map((r, i) => {
        const where = `homepage_banner_activities[${i}]`;
        obj(r, where);
        const schemaText = r.schema_data_list === undefined || r.schema_data_list === null ? '' : text(r.schema_data_list, `${where}.schema_data_list`);
        const row = {
            activityId: text(r.activity_id, `${where}.activity_id`),
            activityName: text(r.activity_name, `${where}.activity_name`),
            order: num(r.order, `${where}.order`),
        };
        // the page: JSON.parse(schemaDataList || "{}"); not a non-empty list → the banner is not shown; shown needs activityInfo.isShowActivity and the named image
        if (schemaText === '') return { ...row, schemaEntries: 0, shownByPage: false, notShownBecause: 'no schema_data_list', extraFields: extraKeys(r, ['activity_id', 'activity_name', 'order', 'schema_data_list']) };
        let parsed;
        try {
            parsed = JSON.parse(schemaText);
        } catch {
            throw changed(`${where}.schema_data_list is not JSON text (${schemaText.length} characters)`);
        }
        list(parsed, `${where}.schema_data_list (parsed)`);
        if (parsed.length === 0) return { ...row, schemaEntries: 0, shownByPage: false, notShownBecause: 'empty schema_data_list', extraFields: extraKeys(r, ['activity_id', 'activity_name', 'order', 'schema_data_list']) };
        const first = obj(parsed[0], `${where}.schema_data_list[0]`);
        const info = obj(first.activityInfo, `${where}.schema_data_list[0].activityInfo`);
        const banners = list(first.banners, `${where}.schema_data_list[0].banners`).map((b, j) => {
            obj(b, `${where}.schema_data_list[0].banners[${j}]`);
            return { name: text(b.bannerName, `${where}.schema_data_list[0].banners[${j}].bannerName`), images: list(b.bannerImages, `${where}.schema_data_list[0].banners[${j}].bannerImages`) };
        });
        const named = banners.find((b) => b.name === BANNER_IMAGE_NAME);
        const image = named && named.images[0] && isObject(named.images[0]) && typeof named.images[0].url === 'string' ? named.images[0].url : '';
        let buttonLink = null;
        if (typeof info.buttonLink === 'string' && info.buttonLink !== '') {
            try {
                buttonLink = obj(JSON.parse(info.buttonLink), `${where}.schema_data_list[0].activityInfo.buttonLink (parsed)`);
            } catch (e) {
                if (e instanceof XhsError) throw e;
                throw changed(`${where}.schema_data_list[0].activityInfo.buttonLink is not JSON text`);
            }
        }
        const isShow = optBool(info.isShowActivity, `${where}.schema_data_list[0].activityInfo.isShowActivity`) === true;
        const shown = isShow && image !== '';
        return {
            ...row,
            schemaEntries: parsed.length,
            isShowActivity: isShow,
            activityStatus: isFiniteNumber(info.activityStatus) ? info.activityStatus : null,
            bannerNames: banners.map((b) => b.name),
            hasPageImage: image !== '',
            pcLink: buttonLink && typeof buttonLink.pc === 'string' && buttonLink.pc !== '' ? maskLink(buttonLink.pc) : null,
            pcTarget: buttonLink ? activityTarget(buttonLink.pc) : null,
            hasAppLink: Boolean(buttonLink && typeof buttonLink.app === 'string' && buttonLink.app !== ''),
            shownByPage: shown,
            ...(shown ? {} : { notShownBecause: !isShow ? 'activityInfo.isShowActivity is not true' : `no image named ${BANNER_IMAGE_NAME}` }),
            extraFields: extraKeys(r, ['activity_id', 'activity_name', 'order', 'schema_data_list']),
        };
    });
    const sorted = [...out].sort((a, b) => a.order - b.order);   // the page sorts by order (Array.prototype.sort is stable: ties keep the platform's order)
    return { count: sorted.length, shownByPage: sorted.filter((r) => r.shownByPage).length, rows: sorted };
}

// ── 新帆计划 ──

/** The page's enums (index chunk module 28256): PhaseCode, StageCode, TaskStatus. Phase 4 is not in the page's enum (seen 2026-10-13 after the 30 days). */
export const PHASE_CODES = Object.freeze({ 1: 'NotStarted', 2: 'InProgress', 3: 'Completed' });
export const STAGE_CODES = Object.freeze({ foundations: 'Intro', advanced: 'Intermediate', transition: 'Conversion' });
export const TASK_STATUSES = Object.freeze(['completed', 'in_progress', 'not_started']);

function readTask(t, where) {
    obj(t, where);
    const status = text(t.status, `${where}.status`, { empty: false });
    let progress = null;
    if (t.progress !== undefined && t.progress !== null) {
        obj(t.progress, `${where}.progress`);
        progress = { current: num(t.progress.current, `${where}.progress.current`), target: num(t.progress.target, `${where}.progress.target`) };
    }
    const rewards = t.reward === undefined || t.reward === null ? null : list(t.reward, `${where}.reward`).map((r, j) => {
        obj(r, `${where}.reward[${j}]`);
        const cd = r.countdown_time === undefined || r.countdown_time === null ? null : num(r.countdown_time, `${where}.reward[${j}].countdown_time`);
        return {
            type: text(r.type, `${where}.reward[${j}].type`),
            amount: r.amount === undefined || r.amount === null ? null : num(r.amount, `${where}.reward[${j}].amount`),
            countdownSeconds: cd === null || cd <= 0 ? null : cd,
        };
    });
    const actions = list(t.actions, `${where}.actions`).map((a, j) => {
        obj(a, `${where}.actions[${j}]`);
        return {
            text: text(a.text, `${where}.actions[${j}].text`), type: text(a.type, `${where}.actions[${j}].type`),
            disabled: optBool(a.disabled, `${where}.actions[${j}].disabled`), target: maskLink(text(a.target, `${where}.actions[${j}].target`)),
        };
    });
    let bottomHint = null;
    if (t.bottom_hint !== undefined && t.bottom_hint !== null) {
        obj(t.bottom_hint, `${where}.bottom_hint`);
        bottomHint = { text: text(t.bottom_hint.text, `${where}.bottom_hint.text`), type: optText(t.bottom_hint.type, `${where}.bottom_hint.type`), target: optText(t.bottom_hint.target, `${where}.bottom_hint.target`) };
    }
    const known = ['strategy_id', 'title', 'status', 'actions', 'progress', 'reward', 'bottom_hint', 'optional_complete', 'icon_url', 'description', 'tag'];
    return {
        strategyId: num(t.strategy_id, `${where}.strategy_id`),
        title: text(t.title, `${where}.title`),
        description: optText(t.description, `${where}.description`),
        status,
        statusKnown: TASK_STATUSES.includes(status),
        optionalComplete: optBool(t.optional_complete, `${where}.optional_complete`),
        progress,
        rewards,
        actions,
        bottomHint,
        ...(extraKeys(t, known).length ? { extraFields: extraKeys(t, known) } : {}),
    };
}

export function readPlan(data, { nowMs }) {
    obj(data, '首页 new sail plan: the answer\'s data');
    checkResponse(data, '首页 get_new_sail_plan_task_info', { required: true });
    const meta = obj(data.meta, '首页 new sail plan meta');
    const phaseCode = int(meta.phase_code, 'meta.phase_code');
    const countdown = meta.countdown_time === undefined || meta.countdown_time === null ? null : num(meta.countdown_time, 'meta.countdown_time');
    const phases = list(data.phases, '首页 new sail plan phases').map((p, i) => {
        const where = `phases[${i}]`;
        obj(p, where);
        const header = obj(p.task_section_header, `${where}.task_section_header`);
        const stageCode = text(p.stage_code, `${where}.stage_code`, { empty: false });
        return {
            stageCode,
            stageName: own(STAGE_CODES, stageCode),
            title: text(p.title, `${where}.title`),
            locked: bool(p.locked, `${where}.locked`),
            completed: bool(p.completed, `${where}.completed`),
            current: bool(p.current, `${where}.current`),
            sectionHeader: {
                title: text(header.title, `${where}.task_section_header.title`),
                tipTitle: optText(header.tip_title, `${where}.task_section_header.tip_title`),
                tip: optText(header.tip_content, `${where}.task_section_header.tip_content`),
                trafficCardCount: header.traffic_card_count === undefined || header.traffic_card_count === null ? null : num(header.traffic_card_count, `${where}.task_section_header.traffic_card_count`),
            },
            tasks: list(p.tasks, `${where}.tasks`).map((t, j) => readTask(t, `${where}.tasks[${j}]`)),
        };
    });
    const isTask = (phaseCode === 2 && phases.length > 0) || phaseCode === 3;
    const endsAt = countdown !== null && countdown > 0 ? stamp(nowMs + countdown * 1000) : null;
    return {
        meta: {
            title: optText(meta.title, 'meta.title'),
            subtitle: optText(meta.subtitle, 'meta.subtitle'),
            phaseCode,
            phase: own(PHASE_CODES, phaseCode),
            phaseKnownToPage: Object.hasOwn(PHASE_CODES, phaseCode),
            countdownSeconds: countdown,
            countdownEndsAt: endsAt,
            totalClaimedNoteQuota: meta.total_claimed_note_quota === undefined || meta.total_claimed_note_quota === null ? null : num(meta.total_claimed_note_quota, 'meta.total_claimed_note_quota'),
            pendingCardCount: meta.pending_card_count === undefined || meta.pending_card_count === null ? null : num(meta.pending_card_count, 'meta.pending_card_count'),
            colorVersion: meta.color_version === undefined || meta.color_version === null ? null : num(meta.color_version, 'meta.color_version'),
            extraFields: extraKeys(meta, ['title', 'subtitle', 'phase_code', 'countdown_time', 'total_claimed_note_quota', 'pending_card_count', 'color_version']),
        },
        isNewSailPlanTask: isTask,
        phases,
        currentStages: phases.filter((p) => p.current).map((p) => p.stageCode),
        extraFields: extraKeys(data, ['meta', 'phases', 'response']),
    };
}

/** POST checkinpool {pool_config_id: 27302}: itemInPool, the flag the page turns into "show the platform activity card". */
export function readPool(data) {
    obj(data, '首页 checkinpool: the answer\'s data');
    const result = obj(data.result, '首页 checkinpool result');
    if (!bool(result.success, 'checkinpool result.success')) throw new XhsError('PLATFORM_ERROR', `首页 checkinpool answered result.success false (code ${JSON.stringify(result.code)})`, { platformStated: true, responseReceived: true });
    return { poolConfigId: POOL_CONFIG_ID, itemInPool: bool(data.item_in_pool, 'checkinpool item_in_pool'), resultCode: isFiniteNumber(result.code) ? result.code : null };
}

/** The layouts of the home page's index component (module 52045): rL (default, also what it renders first), rT (plan in progress), rA (plan completed). */
const LAYOUTS = Object.freeze({
    default: Object.freeze({ dataOverview: true, todoList: true, newSailPlan: false, homePlatformActivity: true, businessSuggestions: true, officialSupport: true, joinGroupCard: false, promoBanner: true, messageCenter: true }),
    // homePlatformActivity is false in the page's literal and then replaced by `itemInPool === true` (pageLayout): null here says "the pool check decides"
    planInProgress: Object.freeze({ dataOverview: true, todoList: true, newSailPlan: true, homePlatformActivity: null, businessSuggestions: false, officialSupport: false, joinGroupCard: true, promoBanner: false, messageCenter: true }),
    planCompleted: Object.freeze({ dataOverview: true, todoList: true, newSailPlan: true, homePlatformActivity: null, businessSuggestions: false, officialSupport: true, joinGroupCard: false, promoBanner: false, messageCenter: true }),
});

/**
 * What the page's loadConfig decides, from the plan answer and the pool check: not a plan task → default; a plan task → plan layout with homePlatformActivity = (itemInPool === true);
 * a failed pool check keeps the plan layout's own value (false). `newGuide` true replaces the whole dashboard with the new-seller guide page.
 */
export function pageLayout({ plan, pool = null, newGuide = null }) {
    let mode = 'default';
    if (plan.isNewSailPlanTask) mode = plan.meta.phaseCode === 3 ? 'planCompleted' : 'planInProgress';
    const cards = { ...LAYOUTS[mode] };
    if (mode !== 'default') cards.homePlatformActivity = pool !== null && pool.itemInPool === true;
    return { mode, poolKnown: pool !== null, newSellerGuideInstead: newGuide === null ? null : newGuide === true, cards, source: 'page code: systemark index module 52045 (loadConfig, rL / rT / rA)' };
}

// ── 入驻审核 / 新商引导 / 加入社群 ──

/** enter_process_status of AuditBanner: TO_SP_AUDIT shows the info banner, AUDIT_REJECT the danger one with the edit link; anything else hides it. */
export const ENTER_PROCESS_STATUSES = Object.freeze({
    TO_SP_AUDIT: '开店申请正在审核中，审核通过可发布商品',
    AUDIT_REJECT: '开店申请未通过，请前往修改',
});
export function readApplyStatus(data) {
    obj(data, '首页 query_merchant_apply_status: the answer\'s data');
    const inProcess = bool(data.in_enter_process, 'in_enter_process');
    const status = data.enter_process_status === undefined || data.enter_process_status === null ? null : text(data.enter_process_status, 'enter_process_status');
    return {
        inEnterProcess: inProcess,
        enterProcessStatus: status,
        banner: inProcess && status !== null && Object.hasOwn(ENTER_PROCESS_STATUSES, status) ? { text: ENTER_PROCESS_STATUSES[status], source: 'page code AuditBanner' } : null,
        extraFields: extraKeys(data, ['in_enter_process', 'enter_process_status']),
    };
}

export function readNewGuide(data) {
    obj(data, '首页 query_hit_new_guide: the answer\'s data');
    return { show: bool(data.show, 'show'), extraFields: extraKeys(data, ['show']) };
}

/** The CRM card: buttons[0] with text and ext{avatar, desc, url, key} (the page's reading; no button has been seen). The contact itself is never returned. */
export function readCrm(data) {
    obj(data, '首页 query_seller_crm_result: the answer\'s data');
    checkResponse(data, '首页 query_seller_crm_result', { required: true });
    const buttons = list(data.buttons, '首页 query_seller_crm_result buttons');
    const first = buttons.length ? obj(buttons[0], 'buttons[0]') : null;
    return {
        buttonCount: buttons.length,
        cardShownByPage: first !== null,
        fields: first ? Object.keys(first).sort() : [],
        extFields: first && isObject(first.ext) ? Object.keys(first.ext).sort() : [],
        rowShapeSeen: false,
    };
}

// ── 友好（优质）商家 ──

/** identity of the page's friendlyMerchant store: forbiddenIndustryFlag ? 1 : specialInviteSellerFlag ? 4 : qualitySellerFlag ? 3 : 2; the enum also has 5 (B3Below) which this mapping never yields. */
export const IDENTITIES = Object.freeze({ 1: 'Forbidden', 2: 'NonFriendly', 3: 'Friendly', 4: 'InvitedFriendly', 5: 'B3Below' });

function readBenefits(rows, what) {
    return list(rows, what).map((b, i) => {
        const where = `${what}[${i}]`;
        obj(b, where);
        const known = ['benefit_code', 'benefit_name', 'benefit_scope', 'benefit_summary', 'benefit_desc', 'path_text', 'path_url', 'icon_url', 'show'];
        return {
            code: text(b.benefit_code, `${where}.benefit_code`, { empty: false }),
            name: text(b.benefit_name, `${where}.benefit_name`),
            scope: optText(b.benefit_scope, `${where}.benefit_scope`),
            summary: optText(b.benefit_summary, `${where}.benefit_summary`),
            desc: optText(b.benefit_desc, `${where}.benefit_desc`),
            pathText: optText(b.path_text, `${where}.path_text`),
            pathUrl: b.path_url === undefined || b.path_url === null || b.path_url === '' ? null : maskLink(text(b.path_url, `${where}.path_url`)),
            show: optBool(b.show, `${where}.show`),
            hasIcon: typeof b.icon_url === 'string' && b.icon_url !== '',
            ...(extraKeys(b, known).length ? { extraFields: extraKeys(b, known) } : {}),
        };
    });
}

export function readQuality(data) {
    obj(data, '首页 query_quality_merchant_type: the answer\'s data');
    // The answer mixes the two key spellings (camelCase flags next to snake_case lists): read them as the wire has them.
    const forbidden = bool(data.forbiddenIndustryFlag, 'forbiddenIndustryFlag');
    const invited = bool(data.specialInviteSellerFlag, 'specialInviteSellerFlag');
    const quality = bool(data.qualitySellerFlag, 'qualitySellerFlag');
    const identity = forbidden ? 1 : invited ? 4 : quality ? 3 : 2;
    const known = ['forbiddenIndustryFlag', 'specialInviteSellerFlag', 'qualitySellerFlag', 'boostHitFlag', 'isQualitySellerBufferHit', 'b3_below_flag', 'gray', 'valid_date', 'quality_benefit_list', 'activity_benefit_list'];
    return {
        flags: {
            forbiddenIndustry: forbidden, specialInviteSeller: invited, qualitySeller: quality,
            boostHit: optBool(data.boostHitFlag, 'boostHitFlag'),
            qualitySellerBufferHit: optBool(data.isQualitySellerBufferHit, 'isQualitySellerBufferHit'),
            b3Below: optBool(data.b3_below_flag, 'b3_below_flag'),
            gray: optBool(data.gray, 'gray'),
        },
        validDate: data.valid_date === undefined || data.valid_date === null || data.valid_date === '' ? null : text(data.valid_date, 'valid_date'),
        pageIdentity: { code: identity, name: IDENTITIES[identity], isFriendlyMerchant: identity === 3 || identity === 4, source: 'page code friendlyMerchant store (sellerark chunk 1019, module 90091)' },
        qualityBenefits: readBenefits(data.quality_benefit_list, 'quality_benefit_list'),
        activityBenefits: readBenefits(data.activity_benefit_list, 'activity_benefit_list'),
        extraFields: extraKeys(data, known),
    };
}

// ── 新商引导 ──

/** taskStatus of the guide's tasks: the page's enum rO. */
export const GUIDE_TASK_STATUSES = Object.freeze(['TODO', 'FINISHED', 'FAIL', 'PROCESSING']);
export function readNewSellerTasks(data) {
    obj(data, '首页 query_new_seller_task: the answer\'s data');
    const tasks = list(data.task_list, '首页 query_new_seller_task task_list').map((t, i) => {
        const where = `task_list[${i}]`;
        obj(t, where);
        const status = text(t.task_status, `${where}.task_status`, { empty: false });
        return {
            type: text(t.task_type, `${where}.task_type`, { empty: false }),
            name: text(t.task_name, `${where}.task_name`),
            desc: optText(t.task_desc, `${where}.task_desc`),
            status,
            statusKnown: GUIDE_TASK_STATUSES.includes(status),
            buttonText: optText(t.button_text, `${where}.button_text`),
            hasButtonUrl: typeof t.button_url === 'string' && t.button_url !== '',
            extraFields: extraKeys(t, ['task_type', 'task_name', 'task_desc', 'task_status', 'button_text', 'button_url']),
        };
    });
    let today = null;
    if (data.today_publish_data !== undefined && data.today_publish_data !== null) {
        obj(data.today_publish_data, 'today_publish_data');
        const avatars = data.today_publish_data.seller_avatar_list;
        today = {
            publishedSellerCount: data.today_publish_data.published_seller_count === undefined ? null : num(data.today_publish_data.published_seller_count, 'today_publish_data.published_seller_count'),
            avatarCount: Array.isArray(avatars) ? avatars.length : null,
            usedByPage: false,
        };
    }
    return {
        tasks,
        canPublish: bool(data.can_publish, 'can_publish'),
        trafficCardCount: num(data.traffic_card_count, 'traffic_card_count'),
        todayPublish: today,
        extraFields: extraKeys(data, ['task_list', 'can_publish', 'traffic_card_count', 'today_publish_data']),
    };
}

export function readCardContent(data) {
    obj(data, '首页 get_new_sail_plan_card_content: the answer\'s data');
    checkResponse(data, '首页 get_new_sail_plan_card_content', { required: false });
    const c = obj(data.card_content, 'card_content');
    const cases = c.cases === undefined || c.cases === null ? null : list(c.cases, 'card_content.cases');
    const quotes = c.quotes_section === undefined || c.quotes_section === null ? null : list(c.quotes_section, 'card_content.quotes_section');
    const plan = c.plan_card === undefined || c.plan_card === null ? null : obj(c.plan_card, 'card_content.plan_card');
    return {
        title: optText(c.title, 'card_content.title'),
        quotesTitle: optText(c.quotes_title, 'card_content.quotes_title'),
        quoteGroups: quotes === null ? null : quotes.length,
        planCard: plan === null ? null : {
            title: optText(plan.title, 'plan_card.title'), desc: optText(plan.desc, 'plan_card.desc'),
            action: isObject(plan.action) ? { text: optText(plan.action.text, 'plan_card.action.text'), disabled: optBool(plan.action.disabled, 'plan_card.action.disabled') } : null,
        },
        caseCount: cases === null ? null : cases.length,
        caseFields: cases ? [...new Set(cases.flatMap((x) => (isObject(x) ? Object.keys(x) : [])))].sort() : [],
        extraFields: extraKeys(c, ['title', 'quotes_title', 'quotes_section', 'plan_card', 'cases']),
    };
}

// ── 优秀账号榜 (MerchantCard; datacenter 市场 / 笔记榜 → 优秀账号 → 成交榜) ──

/** The datacenter page's tabs (module 47241): sortBy 4 is 成交榜 ("近7日，通过商品笔记成交最多的笔记或账号"), noteType 0 全部; the rows of this tab are accounts. */
export const RANK_BOARD = Object.freeze({ tab: 'userList (优秀账号)', sortBy: 4, sortName: '成交榜', noteType: 0, noteTypeName: '全部', window: '近7日 (the page\'s tooltip)', source: 'page code datacenterark chunk 8960 module 47241' });

export function readRank(data, { pageSize }) {
    obj(data, '首页 note user rank: the answer\'s data');
    const rows = list(data.dataList, '首页 note user rank dataList');
    const total = int(data.total, 'note user rank total');
    const metrics = new Map();
    const ranks = [];
    const fieldSets = new Set();
    rows.forEach((r, i) => {
        const where = `dataList[${i}]`;
        obj(r, where);
        ranks.push(int(r.rank, `${where}.rank`));
        text(r.userId, `${where}.userId`, { empty: false });
        fieldSets.add(Object.keys(r).sort().join(','));
        list(r.topDataMetrics, `${where}.topDataMetrics`).forEach((m, j) => {
            obj(m, `${where}.topDataMetrics[${j}]`);
            const key = text(m.metricKey, `${where}.topDataMetrics[${j}].metricKey`, { empty: false });
            const name = text(m.metricName, `${where}.topDataMetrics[${j}].metricName`);
            text(m.metricValue, `${where}.topDataMetrics[${j}].metricValue`);
            if (!metrics.has(key)) metrics.set(key, name);
        });
    });
    return {
        board: RANK_BOARD,
        asked: { pageSize },
        total,
        read: rows.length,
        withinPageSize: rows.length <= pageSize,
        ranks,
        ranksConsecutiveFromOne: ranks.every((r, i) => r === i + 1),
        metrics: [...metrics].map(([key, name]) => ({ key, name })),
        rowFields: [...fieldSets],
    };
}

// ── 重要消息 (home-notices) ──

/** The page's own request of the legacy layout (getImportantMessage): level 100, page size 1, createTimeGt = now - 7 days in SECONDS. `days` switches the bound to milliseconds, which is what the platform compares. */
export function messageQuery({ nowMs, limit = 1, days = null }) {
    if (days === null) return { information_levels: MESSAGE_LEVEL, page_size: limit, create_time_gt: Math.floor((nowMs - PAGE_WINDOW_DAYS * DAY_MS) / 1000) };
    return { information_levels: MESSAGE_LEVEL, page_size: limit, create_time_gt: nowMs - days * DAY_MS };
}

export function readImportantMessages(data, { query, nowMs, days = null }) {
    obj(data, '首页 important-msgs: the answer\'s data');
    const pageNo = int(data.page_no, 'important-msgs page_no');
    const pageSize = int(data.page_size, 'important-msgs page_size');
    const total = int(data.total_count, 'important-msgs total_count');
    const totalPage = int(data.total_page, 'important-msgs total_page');
    // the platform leaves the list key out when there is nothing (seen: total_count 0 and no msgs); a missing list with a count above 0 is a changed answer
    let rows;
    if (data.msgs === undefined) {
        if (total !== 0) throw changed(`important-msgs: total_count is ${total} but the answer has no msgs; a missing list is not an empty result`);
        rows = [];
    } else {
        rows = list(data.msgs, 'important-msgs msgs');
    }
    const known = ['id', 'subject', 'abstract_content', 'create_time', 'read_time', 'status', 'information_level', 'category_id', 'category_name', 'first_category_id', 'msg_type_code',
        'popup_type', 'popup_content', 'category_icon', 'body', 'link', 'msg_buttons'];
    const messages = rows.map((m, i) => {
        const where = `msgs[${i}]`;
        obj(m, where);
        const status = m.status;
        if (status !== 0 && status !== 1) throw changed(`${where}.status ${JSON.stringify(status)} is not 0 or 1`);
        const created = num(m.create_time, `${where}.create_time`);
        const buttons = [];
        if (m.msg_buttons !== undefined && m.msg_buttons !== null) {
            obj(m.msg_buttons, `${where}.msg_buttons`);
            for (const [kind, internal] of [['external_buttons', false], ['internal_buttons', true]]) {
                if (m.msg_buttons[kind] === undefined) continue;
                list(m.msg_buttons[kind], `${where}.msg_buttons.${kind}`).forEach((b, j) => {
                    obj(b, `${where}.msg_buttons.${kind}[${j}]`);
                    const link = b.link === undefined || b.link === null ? null : text(b.link, `${where}.msg_buttons.${kind}[${j}].link`);
                    buttons.push({ text: optText(b.text, `${where}.msg_buttons.${kind}[${j}].text`), link: link === null ? null : maskLink(link), target: activityTarget(link), internal });
                });
            }
        }
        return {
            id: text(m.id, `${where}.id`, { empty: false }),
            subject: text(m.subject, `${where}.subject`),
            summary: optText(m.abstract_content, `${where}.abstract_content`),
            category: { id: isFiniteNumber(m.category_id) ? m.category_id : null, name: optText(m.category_name, `${where}.category_name`) },
            level: int(m.information_level, `${where}.information_level`),
            type: optText(m.msg_type_code, `${where}.msg_type_code`),
            popupType: optText(m.popup_type, `${where}.popup_type`),
            createdMs: created,
            createdAt: stamp(created),
            status,
            unread: status === 0,
            link: m.link === undefined || m.link === null || m.link === '' ? null : maskLink(text(m.link, `${where}.link`)),
            target: activityTarget(m.link),
            buttons,
            ...(extraKeys(m, known).length ? { extraFields: extraKeys(m, known) } : {}),
        };
    });

    const problems = [];
    const checks = {};
    const tally = (name, agree, message, detail = {}) => { checks[name] = { agree, ...detail }; if (!agree) problems.push(message); };
    const askedLevel = Number(query.information_levels);
    const wrongLevel = messages.filter((m) => m.level !== askedLevel);
    tally('levelIsTheAskedOne', wrongLevel.length === 0, `${wrongLevel.length} message(s) are not of the asked information level ${askedLevel}`, { asked: askedLevel, rows: messages.length });
    tally('withinAskedPageSize', messages.length <= query.page_size, `${messages.length} messages came back for page_size ${query.page_size}`, { asked: query.page_size, rows: messages.length });
    tally('pageEcho', pageSize === query.page_size, `the answer's page_size is ${pageSize}, asked ${query.page_size}`, { asked: query.page_size, answered: pageSize, pageNo });
    tally('newestFirst', messages.every((m, i) => i === 0 || m.createdMs <= messages[i - 1].createdMs), 'the messages are not newest first (the page takes the first as the latest)');
    tally('idsUnique', new Set(messages.map((m) => m.id)).size === messages.length, 'a message id repeats');
    // The window. The platform compares create_time_gt in MILLISECONDS (measured 2026-10-13). The page sends SECONDS, which is below every message time: its seven days exclude nothing.
    // `days` (ms form) is the real bound, and every row is held to it.
    let window;
    if (days === null) {
        const nominal = nowMs - PAGE_WINDOW_DAYS * DAY_MS;
        window = {
            form: 'page', sent: query.create_time_gt, unit: 'seconds, as the page sends it', platformCompares: 'milliseconds (measured 2026-10-13: the same bound in ms excluded a message that the seconds value did not)',
            effect: 'none: the bound is below every message time', nominalDays: PAGE_WINDOW_DAYS, rowsOlderThanNominalWindow: messages.filter((m) => m.createdMs <= nominal).length,
        };
    } else {
        const bound = query.create_time_gt;
        const older = messages.filter((m) => m.createdMs <= bound);
        window = { form: 'milliseconds', sent: bound, unit: 'milliseconds (what the platform compares)', days, rowsOutsideWindow: older.length };
        tally('windowApplied', older.length === 0, `${older.length} message(s) are not newer than the asked window (create_time_gt ${bound} ms)`, { rows: messages.length, verified: messages.length > 0 });
    }
    return {
        messages,
        reported: { pageNo, pageSize, totalCount: total, totalPage },
        // measured 2026-10-13: total_count was 1 for page_size 1 and 3 for page_size 20 over the same three messages: it counts the rows of the page
        totalCountIsRowsOnPage: total === messages.length,
        complete: messages.length < query.page_size,
        window,
        unread: messages.filter((m) => m.unread).length,
        checks,
        problems,
        withheld: ['body', 'popup_content', 'category_icon', 'read_time'],
    };
}

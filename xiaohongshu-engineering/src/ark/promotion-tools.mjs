// 营销工具: the aggregate page /app-promotion/promotion-tools and the tools behind its cards — request builders, filter
// checks and row shapes. Pure: no browser, no network.
//
// Every request here copies one the pages really sent (captured 2026-09-29, docs/VALIDATION.md §二十二): the
// parameters, their order and their spelling. Where the platform's behaviour is not obvious it was probed with GETs and the
// finding is kept next to the code that depends on it:
//   * it IGNORES a display_status it does not know (99 answers exactly like no filter), so the status is checked before
//     sending and every returned row is checked against it;
//   * it answers an unknown id with an ok, empty or all-zero answer, never an error (coupon item_infos,
//     search-signup-target, query_marketing_activity_total_data / _analysis_data): the id is looked up first, or the
//     answer is not trusted;
//   * several lists leave the list field out when the total is 0 (activity_search, search-signup-target, pool-item's
//     not-registrable scene): a missing list is an empty result ONLY next to a total of 0 (listOrEmptyAtZero);
//   * money is in 分 for coupons and their item_infos, and in 元 for the enrolment pages (pool-item.price is a string
//     "129~129", product_sku.price a number) — the results say which.

import { XhsError, usageError } from '../errors.mjs';
import { beijingDayEnd, beijingDayStart, checkDate } from '../dates.mjs';
import { reportedTotal } from '../paging.mjs';
import { assertId } from './marketing.mjs';
import { UNVERIFIABLE, checkFieldFilter, filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';

// The filter report (what a filter check could and could not verify) lives in src/filter-report.mjs; these are re-exported for callers.
export { UNVERIFIABLE, checkFieldFilter, unverifiedFilters };

/** The launchers that sign these pages (src/sign.mjs SIGN_PROFILES). */
export const TOOL_APPS = Object.freeze({ promotionark: 'promotionark', share: 'ark-app-promotion', legacy: 'ark', activity: 'activityark' });

export const TOOL_PATHS = Object.freeze({
    toolList: 'edith:/mkt/tool_list',
    portalTools: 'edith:/mkt/portal/tools',
    activityTypes: 'edith:/mkt/activity_type_list',
    statusCount: 'edith:/mkt/query_activity_status_count',
    activitySearch: 'edith:/mkt/activity_search',
    activityInfo: 'edith:/mkt/query_marketing_activity_info',
    activityTotalData: 'edith:/mkt/query_marketing_activity_total_data',
    activityAnalysisData: 'edith:/mkt/query_marketing_activity_analysis_data',
    couponTemplates: 'edith:/coupon/templates/v2',
    couponChannels: 'edith:/coupon/promotion_channels',
    promotionGroups: 'edith:/promotion/groups',
    liveFlashGroups: 'edith:/live-flash/group',
    shareActivities: 'edith:/review/v2/activity_list',
    sellerInfo: 'edith:/seller/info/v2',
    searchSignupTarget: 'edith:/campaign/search-signup-target',
    productSku: 'edith:/campaign/product_sku',
});
export const couponItemInfosPath = (id) => `edith:/coupon/templates/${assertId(id, 'template-id')}/item_infos`;
export const poolItemPath = (subId) => `edith:/campaign/sub_activity/${assertId(subId, 'sub-activity-id')}/pool-item`;

// ── shared checks ──

/**
 * The list of an answer that leaves the list field out when there is nothing to list. Absent + a total of 0 is an empty
 * result (seen on the platform); absent next to any other total, or no usable total at all, is a changed answer.
 */
export function listOrEmptyAtZero(data, field, name, totalField = 'total') {
    if (data === null || data === undefined || typeof data !== 'object') {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without a data object; nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    const v = data[field];
    if (Array.isArray(v)) return v;
    if ((v === undefined || v === null) && reportedTotal(data[totalField]) === 0) return [];
    throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no "${field}" list${reportedTotal(data[totalField]) === null ? ' and no usable total' : ` although its total is ${data[totalField]}`}; a missing list is only empty next to a total of 0`,
        { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
}

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

const listArg = (v) => (v ?? []).flatMap((x) => String(x).split(',')).map((s) => s.trim()).filter(Boolean);

// ── the tool catalog (mkt/tool_list) and how each card's list is reached ──

/** manage_url → { host (null when it is the 千帆 site), path, query } . Repeated keys (from=…&from=…) are kept as a list. */
export function parseRoute(url) {
    if (typeof url !== 'string' || url === '') return null;
    let u;
    try { u = new URL(url, 'https://ark.xiaohongshu.com'); } catch { return null; }
    const query = {};
    for (const [k, v] of u.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
    return { host: u.host === 'ark.xiaohongshu.com' ? null : u.host, path: u.pathname, query };
}

/**
 * The card families found on 2026-09-29: which cards share a list interface and which have their own. `path` is the
 * card's manage page. A card whose page is not here comes back with family null — a new tool shows up as unclassified
 * instead of being folded into the wrong one.
 */
export const TOOL_FAMILIES = Object.freeze([
    { family: 'coupon-center', path: '/app-promotion/promotion-tools/coupon/home', shared: true, frontend: 'promotionark (+ the ark-app-circle list widget)', app: TOOL_APPS.promotionark,
        list: 'GET coupon/templates/v2 (promotion_channels, display_status, …)', detail: 'GET coupon/templates/v2?template_ids + GET coupon/templates/{id}/item_infos', data: 'GET mkt/query_marketing_activity_* (activity_biz_type=COUPON)',
        command: (t) => `coupons --tool ${t.tool_key}`, detailCommand: 'coupon --template-id <id> [--items] [--data]', evidence: 'rows (real data on the checked account)' },
    { family: 'promotion-groups', path: '/app-promotion/single-item-special-price/list', shared: true, frontend: 'promotionark', app: TOOL_APPS.promotionark,
        list: 'GET promotion/groups (promotion_type=100)', detail: 'not observed (needs a promotion to open)', data: 'not observed',
        command: (t) => `promotion-groups --tool ${t.tool_key}`, detailCommand: null, evidence: 'empty' },
    { family: 'promotion-groups', path: '/ark/promotion/group/seller_v2/discount', shared: true, frontend: 'ark (legacy /ark/promotion)', app: TOOL_APPS.legacy,
        list: 'GET promotion/groups (promotion_type=200 + cb_types)', detail: 'not observed', data: 'not observed',
        command: (t) => `promotion-groups --tool ${t.tool_key}`, detailCommand: null, evidence: 'empty' },
    { family: 'promotion-groups', path: '/ark/promotion/group/seller_v2/gift', shared: true, frontend: 'ark (legacy /ark/promotion)', app: TOOL_APPS.legacy,
        list: 'GET promotion/groups (promotion_type=200 + cb_types)', detail: 'not observed', data: 'not observed',
        command: (t) => `promotion-groups --tool ${t.tool_key}`, detailCommand: null, evidence: 'empty' },
    { family: 'live-flash', path: '/app-promotion/live-flash-sale', shared: false, frontend: 'promotionark (redirects to /app-promotion/live-seckill/manage)', app: TOOL_APPS.promotionark,
        list: 'GET live-flash/group', detail: 'not observed', data: 'not observed', command: () => 'live-flash', detailCommand: null, evidence: 'empty' },
    { family: 'share-gift', path: '/app-promotion/share/list', shared: false, frontend: 'ark-app-promotion', app: TOOL_APPS.share,
        list: 'GET review/v2/activity_list', detail: 'not observed', data: 'not observed', command: () => 'share-gift', detailCommand: null, evidence: 'empty' },
    { family: 'legacy-installment', path: '/ark/promotion/fenqi/index/2', shared: false, frontend: 'ark (legacy /ark/promotion; own /ark/api/v1 API)', app: TOOL_APPS.legacy,
        list: 'not observed: the page only asked for the agreement (ark/api/v1/promotion/installment/agreement), unsigned on the checked account', detail: 'not observed', data: 'not observed',
        command: () => null, detailCommand: null, evidence: 'none' },
]);

export function familyOf(routePath) {
    return TOOL_FAMILIES.find((f) => f.path === routePath) ?? null;
}

/** One tool card → the row a caller reads. `group` is the tool_groups entry it sits in. */
export function toolRow(tool, group) {
    const route = parseRoute(tool?.manage_url);
    const fam = route ? familyOf(route.path) : null;
    const channelText = route?.query?.channel;
    const channels = channelText === undefined ? [] : String([].concat(channelText)[0]).split(',').map((s) => s.trim()).filter(Boolean).map(Number).filter(Number.isInteger);
    return {
        tool_key: tool?.tool_key ?? null,
        tool_name: tool?.tool_name ?? null,
        group_code: group?.group_code ?? null,
        group_name: group?.group_name ?? null,
        configured: typeof tool?.configured === 'boolean' ? tool.configured : null,
        tag: tool?.tag || null,
        manage: route ? { path: route.path, query: route.query, ...(route.host ? { externalHost: route.host } : {}) } : null,
        channels,
        family: fam?.family ?? null,
        command: fam ? fam.command(tool) : null,
    };
}

/** mkt/tool_list's data.data → { groups: [{group_code, group_name, tools[]}], recommend[], families[] }. */
export function toolCatalog(payload) {
    const groups = Array.isArray(payload?.tool_groups) ? payload.tool_groups : null;
    if (groups === null) throw new XhsError('SCHEMA_MISMATCH', 'the tool list has no tool_groups; nothing was returned', { hint: 'The response shape may have changed.' });
    const rows = [];
    const outGroups = groups.map((g) => {
        if (!Array.isArray(g?.tools)) throw new XhsError('SCHEMA_MISMATCH', `tool group ${g?.group_code ?? '?'} has no tools list; nothing was returned`);
        const tools = g.tools.map((t) => toolRow(t, g));
        rows.push(...tools);
        return { group_code: g.group_code ?? null, group_name: g.group_name ?? null, order: g.order ?? null, tools };
    });
    const byFamily = new Map();
    for (const t of rows) {
        const key = t.family ?? '(unclassified)';
        byFamily.set(key, [...(byFamily.get(key) ?? []), t.tool_key]);
    }
    const families = [...byFamily].map(([family, tools]) => {
        const f = TOOL_FAMILIES.find((x) => x.family === family);
        return { family, tools, shared: tools.length > 1, frontend: f?.frontend ?? null, list: f?.list ?? null, detail: f?.detail ?? null, data: f?.data ?? null, evidence: f?.evidence ?? null, ...(f ? {} : { note: 'the manage page of these tools is not one this tool knows' }) };
    });
    const recommend = (Array.isArray(payload.recommend_tools) ? payload.recommend_tools : []).map((t) => pick(t, ['tool_key', 'tool_name', 'tag', 'sub_title']));
    return { groups: outGroups, recommend, families, toolCount: rows.length };
}

/** The tool with this key, or a usage error that lists the keys the platform knows. */
export function findTool(catalog, key) {
    const tool = catalog.groups.flatMap((g) => g.tools).find((t) => t.tool_key === key);
    if (!tool) {
        throw usageError(`--tool "${key}" is not a tool of the catalog`, `Tools: ${catalog.groups.flatMap((g) => g.tools).map((t) => t.tool_key).join(', ')}.`);
    }
    return tool;
}

// ── 优惠券 list (coupon/templates/v2) ──

/** display_status as the status tabs number them (mkt/query_activity_status_count?activity_type=COUPON). 3 and 4 are both "已结束". */
export const COUPON_STATUS = Object.freeze({ 1: '待领取', 2: '领取中', 3: '已结束', 4: '已结束' });

function intList(values, name) {
    return listArg(values).map((v) => {
        if (!/^\d+$/.test(v)) throw usageError(`--${name} takes integers (got "${v}")`);
        return Number(v);
    });
}

function dayRange(from, to, name) {
    if (from === undefined && to === undefined) return null;
    if (from === undefined || to === undefined) throw usageError(`give --${name}-from and --${name}-to together (a lone bound is not defined: the platform answered a lone start with no rows)`);
    checkDate(`${name}-from`, from);
    checkDate(`${name}-to`, to);
    if (from > to) throw usageError(`--${name}-from must not be after --${name}-to`);
    return { from, to, startTs: Math.floor(beijingDayStart(from) / 1000), endTs: Math.floor(beijingDayEnd(to) / 1000) };
}

/**
 * The coupon list filters of the 券管理 page, validated. Nothing is sent for one the platform would silently ignore:
 * an unknown status is not an error there, it removes the filter.
 */
export function couponFilters({ channel, status, name, templateId, claimFrom, claimTo, useFrom, useTo } = {}) {
    const channels = intList(channel, 'channel');
    let statusValue = null;
    if (status !== undefined) {
        if (!/^\d+$/.test(String(status)) || !(Number(status) in COUPON_STATUS)) {
            throw usageError(`--status must be one of ${Object.entries(COUPON_STATUS).map(([k, v]) => `${k} (${v})`).join(', ')}; the platform ignores any other value`);
        }
        statusValue = Number(status);
    }
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '' || name.length > 60)) throw usageError('--name takes a non-empty text of at most 60 characters');
    const templateIds = listArg(templateId).map((id) => assertId(id, 'template-id'));
    return {
        channels, status: statusValue, name: name === undefined ? '' : name.trim(), templateIds,
        claim: dayRange(claimFrom, claimTo, 'claim'), use: dayRange(useFrom, useTo, 'use'),
    };
}

export const hasCouponFilters = (f) => f.channels.length > 0 || f.status !== null || f.name !== '' || f.templateIds.length > 0 || f.claim !== null || f.use !== null;

/**
 * The query of one page. With no filter it is the 优惠券中心 page's request (page, page_size); with any filter it is the
 * 券管理 page's, whose keys come in this order and which always sends promotion_channels (empty when unset).
 */
export function couponListQuery(f, { page = 1, pageSize = 10 } = {}) {
    if (!hasCouponFilters(f)) return { page, page_size: pageSize };
    const q = { page, page_size: pageSize };
    if (f.name) q.activity_name = f.name;
    if (f.templateIds.length) q.template_ids = f.templateIds.join(',');
    q.promotion_channels = f.channels.join(',');
    if (f.status !== null) q.display_status = f.status;
    if (f.claim) { q.claim_start_ts_second = f.claim.startTs; q.claim_end_ts_second = f.claim.endTs; }
    if (f.use) { q.use_start_ts_second = f.use.startTs; q.use_end_ts_second = f.use.endTs; }
    return q;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const disjoint = (aStart, aEnd, bStart, bEnd) => aEnd < bStart || aStart > bEnd;

/** Every row of a coupon list must name itself: basic_info.template_id. A row without one is a changed answer, not a row to skip. */
export function assertCouponRows(rows, name = 'the coupon list') {
    rows.forEach((row, i) => {
        const id = row?.basic_info?.template_id;
        if (typeof id !== 'string' || id === '') {
            throw new XhsError('SCHEMA_MISMATCH', `${name}: row ${i + 1} has no basic_info.template_id; a coupon row that does not name itself cannot be listed or checked`,
                { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
        }
    });
    return rows;
}

/**
 * Check the rows of an answer against the filters that were sent, and REPORT what could be checked. A row that cannot satisfy a
 * filter means the platform did not apply it — and it does not always say so — so it is an error, not a smaller result.
 * The other half is honesty about what was not checked: an empty answer checks nothing (an ignored filter looks exactly like a
 * real empty result), a row without the field a filter is judged on is not checked on it, a coupon valid for N days after each
 * claim has no fixed use window, and a time window can only ever be held to "not entirely outside the asked window" (the
 * platform's overlap rule is not known). Returns one entry per filter that was asked (see UNVERIFIABLE and settle); [] when none was.
 */
export function checkCouponRows(rows, f) {
    assertCouponRows(rows);
    const entries = [];
    const add = (...args) => { const e = filterEntry(...args); entries.push(e); return e; };
    const status = f.status !== null ? add('status', f.status, 'basic_info.display_status equals the asked status') : null;
    const channel = f.channels.length ? add('channel', f.channels, 'basic_info.promotion_channel is one of the asked channels') : null;
    const ids = f.templateIds.length ? add('template-id', f.templateIds, 'basic_info.template_id is one of the asked ids') : null;
    const name = f.name ? add('name', f.name, 'activity_name or template_name contains the text (case-insensitive)') : null;
    const claim = f.claim ? add('claim window', { from: f.claim.from, to: f.claim.to }, "the coupon's claim window is not entirely outside the asked window (overlap itself is not verified)", 'disjoint-only') : null;
    const use = f.use ? add('use window', { from: f.use.from, to: f.use.to }, "the coupon's fixed use window is not entirely outside the asked window (overlap itself is not verified)", 'disjoint-only') : null;
    const bad = (what, row) => new XhsError('SCHEMA_MISMATCH', `the coupon list returned a row that does not satisfy ${what}; the platform did not apply that filter`,
        { hint: `Template ${row?.basic_info?.template_id ?? '?'}. Nothing was returned.` });
    for (const row of rows) {
        const b = row.basic_info;
        if (status) {
            if (Number.isInteger(b.display_status)) {
                if (b.display_status !== f.status) throw bad(`--status ${f.status}`, row);
                status.rows_checked += 1;
            } else unverifiedRow(status, 'field_missing', 'basic_info.display_status is absent');
        }
        if (channel) {
            if (Number.isInteger(b.promotion_channel)) {
                if (!f.channels.includes(b.promotion_channel)) throw bad(`--channel ${f.channels.join(',')}`, row);
                channel.rows_checked += 1;
            } else unverifiedRow(channel, 'field_missing', 'basic_info.promotion_channel is absent');
        }
        if (ids) {
            if (!f.templateIds.includes(b.template_id)) throw bad(`--template-id ${f.templateIds.join(',')}`, row);
            ids.rows_checked += 1;
        }
        if (name) {
            const names = [b.activity_name, b.template_name].filter((x) => typeof x === 'string');
            if (names.length === 0) unverifiedRow(name, 'field_missing', 'neither basic_info.activity_name nor basic_info.template_name is present');
            else {
                if (!names.join('\n').toLowerCase().includes(f.name.toLowerCase())) throw bad(`--name "${f.name}"`, row);
                name.rows_checked += 1;
            }
        }
        if (claim) {
            const cs = num(b.claim_time_config?.claim_start_ts_second);
            const ce = num(b.claim_time_config?.claim_end_ts_second);
            if (cs !== null && ce !== null) {
                if (disjoint(cs, ce, f.claim.startTs, f.claim.endTs)) throw bad('the claim window', row);
                claim.rows_checked += 1;
            } else if (b.long_time_valid === true) unverifiedRow(claim, 'long_time_valid');
            else unverifiedRow(claim, 'no_window', 'basic_info.claim_time_config has no usable claim_start_ts_second / claim_end_ts_second (absent or 0)');
        }
        if (use) {
            const cfg = b.use_time_config;
            const us = num(cfg?.use_start_ts_second);
            const ue = num(cfg?.use_end_ts_second);
            if (cfg?.use_time_type === 2) unverifiedRow(use, 'relative_use_window');
            else if (us !== null && ue !== null) {
                if (disjoint(us, ue, f.use.startTs, f.use.endTs)) throw bad('the use window', row);
                use.rows_checked += 1;
            } else if (b.long_time_valid === true) unverifiedRow(use, 'long_time_valid');
            else unverifiedRow(use, 'no_window', 'basic_info.use_time_config has no usable use_start_ts_second / use_end_ts_second (absent or 0)');
        }
    }
    return entries.map((e) => settle(e, rows.length));
}

/** The status tabs (mkt/query_activity_status_count): [{ status, desc, count }] — status '' is "all". */
export function statusCountRows(data, name = 'the status counts') {
    const first = data?.data?.[0];
    const list = first?.status_counts;
    if (!Array.isArray(list)) throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no status_counts list; nothing was returned`, { hint: 'The response shape may have changed.' });
    return list.map((s) => {
        if (typeof s?.count !== 'number') throw new XhsError('SCHEMA_MISMATCH', `${name}: status "${s?.status_desc}" has no numeric count; a missing count is not zero`);
        return { status: String(s.status_value ?? ''), desc: s.status_desc ?? null, count: s.count };
    });
}

/** coupon/promotion_channels → [{ group, channels: [{ channel, name, enabled, type }] }]. */
export function channelCatalogRows(data) {
    if (!Array.isArray(data?.groups)) throw new XhsError('SCHEMA_MISMATCH', 'the channel catalog has no groups list; nothing was returned', { hint: 'The response shape may have changed.' });
    return data.groups.map((g) => ({
        group: g.title ?? null,
        channels: (Array.isArray(g.indicators) ? g.indicators : []).map((i) => ({ channel: i.promotion_channel, name: i.promotion_channel_name ?? null, enabled: i.enable ?? null, type: i.promotion_channel_type ?? null })),
    }));
}

const CLAIM_LIMIT_FIELDS = ['day_stock', 'user_claim_total_amount', 'user_claim_day_amount', 'user_has_valid_coupon_amount', 'claimed_amount', 'total_stock'];

/**
 * One template for a caller: the coupon's own terms. Left out on purpose: the seller and sender ids, the creator and the
 * operator who ended it (names and ids of people), the department, the jump url — --raw returns the row whole.
 * Amounts are in 分 as the platform sends them (the *_fen fields).
 */
export function couponDetailRow(t) {
    const b = t?.basic_info ?? {};
    const d = t?.discount_info ?? {};
    const c = t?.create_info ?? {};
    return {
        template_id: b.template_id ?? null,
        template_name: b.template_name ?? null,
        activity_name: b.activity_name ?? null,
        coupon_type: b.coupon_type ?? null,
        display_status: b.display_status ?? null,
        display_status_desc: COUPON_STATUS[b.display_status] ?? null,
        promotion_channel: b.promotion_channel ?? null,
        promotion_channel_name: b.promotion_channel_name ?? null,
        item_id: b.item_id ?? null,
        long_time_valid: b.long_time_valid ?? null,
        claim_time: pick(b.claim_time_config, ['claim_start_ts_second', 'claim_end_ts_second']),
        use_time: pick(b.use_time_config, ['use_time_type', 'use_start_ts_second', 'use_end_ts_second', 'valid_seconds_after_claim']),
        claim_limit: { claim_member_limit_type: t?.claim_limit?.claim_member_limit_type ?? null, ...pick(t?.claim_limit?.claim_amount_info, CLAIM_LIMIT_FIELDS) },
        use_limit: { use_member_limit_type: t?.use_limit?.use_member_limit_type ?? null, product_use_limit_item_id: t?.use_limit?.product_use_limit?.item_id ?? null },
        discount: pick(d, ['discount_type', 'discount_amount_fen', 'threshold_amount_fen', 'cost_bearer', 'platform_bear_cost_ratio']),
        flags: pick({ ...b, high_risk: c.high_risk }, ['support_auto_renew', 'auto_renew_open', 'support_auto_remind', 'auto_remind_open', 'support_edit_item_limit', 'high_risk']),
        created: pick(c, ['create_ts_second', 'update_ts_second', 'finish_ts_second', 'create_path']),
    };
}

/** coupon/templates/{id}/item_infos → the covered items (prices in 分; images left out). */
export function couponItemRows(data) {
    if (!Array.isArray(data?.item_infos)) throw new XhsError('SCHEMA_MISMATCH', 'item_infos answer has no item_infos list; nothing was returned', { hint: 'The response shape may have changed.' });
    return data.item_infos.map((i) => pick(i, ['item_id', 'item_name', 'min_price', 'max_price', 'total_stock']));
}

// ── per-activity effect data (mkt/query_marketing_activity_*) ──

/** Marketing-data answers wrap their payload twice: { code, success, data: { success, code, data } }. The middle layer's data. */
export function innerData(data, name) {
    const inner = data?.data;
    if (inner === null || inner === undefined || typeof inner !== 'object' || Array.isArray(inner)) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without its inner data object; nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    return inner;
}

/**
 * query_marketing_activity_info's activity, or null when the platform has none under that id and type (it answers ok with no
 * inner data — also for an id of another type). The total/analysis answers cannot tell "unknown" from "all zero", so this
 * lookup comes first.
 */
export function activityInfoOrNull(data, name = 'the activity info') {
    if (data === null || data === undefined || typeof data !== 'object') {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without a data object; nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    if (data.data === undefined || data.data === null) {
        if (data.success === true) return null;
        throw new XhsError('SCHEMA_MISMATCH', `${name} answer has neither an activity nor a success flag; nothing was returned`);
    }
    return innerData(data, name);
}

export const activityInfoRow = (i) => pick(i, ['activity_id', 'activity_name', 'activity_biz_type', 'activity_biz_type_name', 'status', 'status_name', 'start_time', 'end_time', 'activity_time', 'tool_type', 'create_time']);

/**
 * A metric card: value and display_value are strings as sent; `unit` says what a count is of (单, 件, 人, 张). A MONEY card has
 * an empty unit and a display_value that starts with "¥": its value is in 元 — checked against a coupon whose terms are in 分
 * (a money card's value equals the used-coupon count × the coupon's discount_amount_fen / 100). `money_unit` marks those. Descriptions and breakdowns are left out.
 */
export const cardRow = (c) => ({
    ...pick(c, ['metric_key', 'metric_name', 'unit', 'value', 'display_value', 'order']),
    ...(typeof c?.display_value === 'string' && c.display_value.startsWith('¥') ? { money_unit: '元' } : {}),
});

export function cardRows(payload, name) {
    if (!Array.isArray(payload?.data_cards)) throw new XhsError('SCHEMA_MISMATCH', `${name} has no data_cards list; nothing was returned`, { hint: 'The response shape may have changed.' });
    return payload.data_cards.map(cardRow);
}

/** Trend series: { metric_key, title, days: { 'YYYY-MM-DD': [{ series_key, series_name, value }] } }. */
export function trendRows(payload, name) {
    if (!Array.isArray(payload?.data_trends)) throw new XhsError('SCHEMA_MISMATCH', `${name} has no data_trends list; nothing was returned`, { hint: 'The response shape may have changed.' });
    return payload.data_trends.map((t) => ({ metric_key: t.metric_key ?? null, title: t.title ?? null, days: t.trend_data ?? {} }));
}

export const activityDataQuery = ({ id, bizType = 'COUPON', range }) => (range === undefined
    ? { activity_id: assertId(id, 'template-id'), activity_biz_type: bizType }
    : { activity_id: assertId(id, 'template-id'), activity_biz_type: bizType, date_range: range });

// ── 促销 (mkt/activity_search) ──

export const PROMOTION_STATUSES = Object.freeze({ not_start: '未开始', stop: '已暂停', started: '进行中', end: '已结束' });

/** activity_search's query in the page's order and camelCase spelling; times are the start / end of a Beijing day in ms. */
export function promotionsQuery({ pageIdx, pageSize, item, activity, type, status, from, to }) {
    if (status !== undefined && !(status in PROMOTION_STATUSES)) throw usageError(`--status must be one of ${Object.keys(PROMOTION_STATUSES).join(', ')}`);
    if ((from === undefined) !== (to === undefined)) throw usageError('give --from and --to together');
    if (from !== undefined) { checkDate('from', from); checkDate('to', to); if (from > to) throw usageError('--from must not be after --to'); }
    const q = { pageIdx, pageSize };
    if (item) q.itemKey = item;
    if (activity) q.activityKey = activity;
    if (type) q.activityType = type;
    if (status) q.activityStatus = status;
    if (from !== undefined) { q.activityStartTime = beijingDayStart(from); q.activityEndTime = beijingDayEnd(to); }
    return q;
}

/** activity_type_list → [{ code, name }]. */
export function activityTypeRows(data) {
    if (!Array.isArray(data)) throw new XhsError('SCHEMA_MISMATCH', 'the activity type list is not a list; nothing was returned', { hint: 'The response shape may have changed.' });
    return data.map((t) => ({ code: t.activityTypeCode ?? null, name: t.activityTypeName ?? null }));
}

// ── promotion/groups: 单品特价, 满减/打折, 赠品 ──

/** Each tool's real request (2026-09-29): the app that sent it and the query, key order and all. */
export const GROUP_TOOLS = Object.freeze({
    single_price: { app: TOOL_APPS.promotionark, label: '单品特价', page: '/app-promotion/single-item-special-price/list',
        query: ({ page, perPage, keyword }) => ({ page, per_page: perPage, sku_keyword: keyword, target_query_type: 1, sort: '_id', new_promotion: true, promotion_type: 100 }) },
    full_discount: { app: TOOL_APPS.legacy, label: '满减/打折', page: '/ark/promotion/group/seller_v2/discount',
        query: ({ page, perPage, keyword }) => ({ sort: '_id', new_promotion: true, page, per_page: perPage, sku_keyword: keyword, promotion_type: 200,
            cb_types: '[{"conditionType":"1","benefitType":"5"},{"conditionType":"4","benefitType":"5"},{"conditionType":"5","benefitType":"1"}]' }) },
    gift: { app: TOOL_APPS.legacy, label: '赠品', page: '/ark/promotion/group/seller_v2/gift',
        query: ({ page, perPage, keyword }) => ({ sort: '_id', new_promotion: true, page, per_page: perPage, sku_keyword: keyword, promotion_type: 200,
            cb_types: '[{"conditionType":"1","benefitType":"7"},{"conditionType":"4","benefitType":"7"},{"conditionType":"5","benefitType":"7"},{"conditionType":"11","benefitType":"7"},{"conditionType":"9","benefitType":"7"}]' }) },
});

export function groupTool(key) {
    const tool = GROUP_TOOLS[key];
    if (!tool) throw usageError(`--tool must be one of ${Object.keys(GROUP_TOOLS).join(', ')} (got "${key}")`);
    return tool;
}

// ── 直播间秒杀 / 晒单有礼 ──

/** live-flash/group as the live-seckill/manage page asks (page_no from 1). status 4 is the page's default; its meaning is not documented. */
export const liveFlashQuery = ({ status = 4, page, pageSize }) => ({ status, page_no: page, page_size: pageSize, frontend_version: 1 });

/** review/v2/activity_list as the share page asks: page counts from 0 there. */
export const shareQuery = ({ sellerId, page, pageSize }) => ({ seller_id: sellerId, page: page - 1, page_size: pageSize });

// ── 活动报名: 可报名商品、已报名商品、SKU ──

export const SIGNUP_SCENES = Object.freeze({ registrable: 1, unregistrable: 2 });

/** pool-item's body as the itemV2 page sends it (registrable adds the 30-day sales sort; the counting calls do not). */
export function poolItemBody({ scene, page, perPage }) {
    const sceneType = SIGNUP_SCENES[scene];
    if (sceneType === undefined) throw usageError(`--view must be registrable, unregistrable or registered (got "${scene}")`);
    return sceneType === 1
        ? { page, per_page: perPage, scene_type: 1, item_status: 1, sort: 'goods_total_30d', direction: 'desc' }
        : { page, per_page: perPage, scene_type: 2, item_status: 1 };
}

/** search-signup-target's body as the activity-registeredV2 page sends it. */
export const signupTargetBody = ({ subActivityId, page, perPage }) => (
    { sub_activity_id: assertId(subActivityId, 'sub-activity-id'), page, per_page: perPage, target_status_list: [], keyword: '', keyword_type: 'sku' });

export const productSkuQuery = ({ itemId, subActivityId }) => ({ item_id: assertId(itemId, 'item-id'), sub_activity_id: assertId(subActivityId, 'sub-activity-id') });

/** A registrable item. price is the platform's text in 元, e.g. "129~129" — not 分, unlike coupons and the product list. */
export const poolItemRow = (i) => pick(i, ['item_id', 'item_name', 'item_short_title', 'price', 'stock', 'item_status', 'sign_up', 'can_cover', 'first_category_name', 'second_category_name', 'channel']);

/** An item's SKU for the enrolment: price and original_price are numbers in 元. */
export const enrolSkuRow = (s) => pick(s, ['sku_id', 'item_id', 'name', 'price', 'original_price', 'price_type', 'tax_type', 'price_tax', 'stock', 'available', 'buyable', 'sign_up', 'can_cover', 'is_channel']);

/** What a caller must know about the money in a result, by view. */
export const UNITS = Object.freeze({
    coupon: { amounts: '分', fields: 'discount.*_fen, item prices (min_price, max_price)', effect_data: '元 on the cards that have money_unit (display_value starts with ¥); other cards are counts or ratios' },
    signup: { amounts: '元', fields: 'price (text like "129~129" on items, number on SKUs), original_price' },
});

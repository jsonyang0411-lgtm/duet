// 乘风 campaigns and reports: list, detail, report, status. Pure: request bodies and read-back.
//
// From the ads-cf bundle (推广管理 module 34937 builds the list body; 47331 wraps the calls) and live reads
// (2026-09-28, an account without campaigns, so no row has been seen yet):
//   POST campaign/list {page:{pageIndex,pageSize}, columns[], marketingTargetList[], creationType?, startTime,
//        endTime, [searchType]: value, …} → data {dataList[], totalCount, totalPage, pageNum, pageSize, totalData}
//        startTime / endTime are required (without them: 10005 系统错误); columns are required (10002
//        列表页未指定查询列); creationType 3 = R2计划 (简单投), omitted for 标准投.
//   POST r2/ad/detail {campaignId} → data {detailData}; an unknown id answers 100163 不支持该计划查询.
//   POST data/report {startDate, endDate, webModule, dataSource, timeUnit, dataPattern, columns[], filters?,
//        sorts?, pageNum, pageSize} → data {totalData (JSON text), dataList[{dataValueJson}], dataUpdateTime, page}
//        简单投 (webModule roi2_report_page) accepts dataSource account / spu; campaign is refused
//        (100001 未知的数据查询组合).
//   POST campaign/update/status {actionType: 1 启用 | 2 暂停 | 3 删除, campaignIds[]}; list rows carry
//        campaignEnable 1 / 0. Never sent by this tool against a real campaign yet.
//   campaignFilterState (list filter, bundle enum ek): 0 所有未删除状态 (the page's default), 1 有效, 2 暂停,
//        3 处于暂停时段, 4 计划未开始, 5 计划已结束, 6 计划预算不足, 7 账户日预算不足, 8 现金余额不足, 9 已删除.
//        A deletion is only confirmed when the campaign is gone from the default list AND listed under 9.

import { XhsError, usageError } from '../errors.mjs';
import { checkDate } from '../dates.mjs';

export const CAMPAIGN_PATHS = Object.freeze({
    list: 'ad:/campaign/list', r2Detail: 'ad:/r2/ad/detail', report: 'ad:/data/report', status: 'ad:/campaign/update/status',
});

/** 简单投 = r2 (creationType 3), 标准投 = standard. marketingTargetList per promotion kind (bundle $Q / _Q). */
export const CAMPAIGN_KIND = Object.freeze({
    r2: { creationType: 3, targets: { goods: [3], live: [8] } },
    standard: { creationType: undefined, targets: { goods: [3, 4, 15], live: [8, 22, 14] } },
});

/** The 简单投 manage list's own setting columns (bundle eR, minus the UI-only ones) and a first set of metrics. */
export const DEFAULT_COLUMNS = Object.freeze([
    'campaignFilterState', 'combineAuditStatus', 'newCustomerFlag', 'diagnosisResult', 'constraintValue', 'campaignDayBudget',
    'qcpxFlag', 'campaignCreateTime', 'fee', 'impression', 'click', 'ctr',
]);

export const SEARCH_TYPES = Object.freeze({ id: 'id', name: 'name', spu: 'ecomBizSpuId', live: 'liveUserId' });

export const CAMPAIGN_FILTER_STATE = Object.freeze({
    '所有未删除状态': 0, '有效': 1, '暂停': 2, '处于暂停时段': 3, '计划未开始': 4, '计划已结束': 5,
    '计划预算不足': 6, '账户日预算不足': 7, '现金余额不足': 8, '已删除': 9,
});

export const STATUS_ACTION = Object.freeze({ resume: 1, pause: 2, delete: 3 });


export function campaignListBody({ kind = 'r2', promote = 'all', pageNo = 1, pageSize = 20, columns = DEFAULT_COLUMNS, start, end, search, searchType = 'id', filterState }) {
    const k = CAMPAIGN_KIND[kind];
    if (!k) throw usageError('--kind must be r2 or standard');
    const targets = promote === 'all' ? [...k.targets.goods, ...k.targets.live] : k.targets[promote];
    if (!targets) throw usageError('--promote must be goods, live or all');
    const body = {
        page: { pageIndex: pageNo, pageSize },
        columns: [...columns],
        marketingTargetList: targets,
        creationType: k.creationType,
        startTime: checkDate('start', start),
        endTime: checkDate('end', end),
        campaignFilterState: filterState,
    };
    if (body.endTime < body.startTime) throw usageError('--end is before --start');
    if (filterState !== undefined && !Object.values(CAMPAIGN_FILTER_STATE).includes(filterState)) throw usageError(`unknown campaignFilterState ${filterState}`);
    if (search !== undefined && search !== '') {
        const key = SEARCH_TYPES[searchType];
        if (!key) throw usageError(`--search-type must be one of ${Object.keys(SEARCH_TYPES).join(', ')}`);
        body[key] = key === 'id' ? Number(search) : String(search);
        if (key === 'id' && !Number.isSafeInteger(body[key])) throw usageError('a campaign id must be an integer');
    }
    return JSON.parse(JSON.stringify(body));
}

/**
 * The report pages of 推广数据 (and the 首页 cards) and the data sources each answers. `data/report` is ONE endpoint: the page is the `webModule`, the tab is the `dataSource`, and the
 * platform answers a pair it does not know with code 100001 「未知的数据查询组合」. The matrix below is what the platform answered on 2026-10-15 to a summary query of the last 7 days on an
 * account with no spend (VALIDATION F49: every combination listed answered code 0 with an empty or zero body; every combination NOT listed for a module answered 100001) — a pair here is
 * "the platform accepts it", not "a row of it was seen". `page` is the 千帆 page that asks it (its tab names are in `tabs`: the page's own 数据源 enumerations, module 55001).
 */
export const REPORT_MODULES = Object.freeze({
    roi2_report_page: {
        key: 'simple', label: '简单投报表', page: '/app-ad/ad/increment-promotion-report', sources: ['account', 'note', 'spu', 'live_user', 'live_room'],
        tabs: { account: '账户', note: '笔记', spu: '商品', live_user: '主播', live_room: '直播间' },
    },
    base_report_page: {
        key: 'standard', label: '标准投报表', page: '/app-ad/ad/base-data', sources: ['account', 'campaign', 'creativity', 'note', 'keyword', 'live_room', 'spu', 'shop'],
        tabs: { shop: '店铺', account: '广告账户', campaign: '广告计划', creativity: '广告创意', note: '笔记', keyword: '关键词', live_room: '直播间', spu: '商品' },
    },
    shop_hosting_report: { key: 'storewide', label: '店铺托管数据报表', page: '/app-ad/ad/shop-promotion-report', sources: ['account', 'spu', 'note'] },
    overall_report_page: { key: 'overall', label: '整体数据报表（商品维度）', page: '/app-ad/ad/overall-data-report', sources: ['spu'], note: 'the page that asks it was not confirmed: overall_data_report_page answered 100001 for every source tried' },
    overall_report_roi2_page: { key: 'overall-simple', label: '整体数据报表·简单投', page: '/app-ad/ad/overall-data-report', sources: ['spu'] },
    overall_report_roi1_page: { key: 'overall-standard', label: '整体数据报表·标准投', page: '/app-ad/ad/overall-data-report', sources: ['spu'] },
    live_report_page: { key: 'live', label: '直播分析', page: '/app-ad/ad/live-data', sources: ['live_room'] },
    // the 首页 数据概览 cards (ark-data-home): each asks `fee` of the account
    front: { key: 'front', label: '数据概览·标准投消费', page: '/app-ad/ark-data-home', sources: ['account'] },
    roi2_front: { key: 'roi2-front', label: '数据概览·简单投消费', page: '/app-ad/ark-data-home', sources: ['account'] },
    overall_front: { key: 'overall-front', label: '数据概览·推广汇总消费', page: '/app-ad/ark-data-home', sources: ['account'] },
    shop_hosting: { key: 'shop-hosting', label: '数据概览·店铺托管消费', page: '/app-ad/ark-data-home', sources: ['account'] },
    qcpx_overview_page: { key: 'qcpx', label: '智能优惠券概览', page: null, sources: ['account'] },
    shop_hosting_promotion_page: { key: 'storewide-campaign', label: '店铺托管·计划', page: null, sources: ['campaign', 'spu'] },
    explore_report_page: { key: 'explore', label: '一键起量报表', page: null, sources: ['campaign'] },
    livequick_report_page: { key: 'livequick', label: '直播快投报表', page: null, sources: ['campaign'] },
    roi2_campaign_detail_report: { key: 'roi2-campaign', label: '简单投·计划详情', page: null, sources: ['campaign'] },
    campaign_detail_report: { key: 'campaign', label: '计划详情', page: null, sources: ['campaign'] },
    search_window_all: { key: 'window-all', label: '橱窗全部', page: null, sources: ['search_window'] },
    search_window_no_bid: { key: 'window-no-bid', label: '橱窗品牌流量', page: null, sources: ['search_window'] },
    search_window_bid: { key: 'window-bid', label: '品牌产品词流量', page: null, sources: ['search_window'] },
});

/** The page names `ad-report --page` takes → the webModule (the four a seller opens: 简单投, 标准投, 店铺托管, 直播). */
export const REPORT_PAGE_NAMES = Object.freeze(Object.fromEntries(
    Object.entries(REPORT_MODULES).filter(([, m]) => ['simple', 'standard', 'storewide', 'overall', 'live'].includes(m.key)).map(([webModule, m]) => [m.key, webModule]),
));

export const REPORT_SOURCES = Object.freeze([...new Set(Object.values(REPORT_MODULES).flatMap((m) => m.sources))]);
export const REPORT_PATTERNS = Object.freeze(['summary', 'table', 'line_chart']);
const FILTER_COLUMN = /^[A-Za-z][A-Za-z0-9_]*$/;

/** `--filter column=v1,v2` → the page's {column, operator: 'in', values} (an object form is refused by the platform: code -1, 2026-10-15). */
export function reportFilter(text) {
    const m = /^([A-Za-z][A-Za-z0-9_]*)=(.+)$/.exec(String(text));
    if (!m) throw usageError(`--filter is column=value[,value] (got "${text}")`);
    const values = m[2].split(',').map((x) => x.trim()).filter(Boolean);
    if (values.length === 0) throw usageError(`--filter ${m[1]} has no value`);
    return { column: m[1], operator: 'in', values };
}

export function reportBody({ source = 'account', start, end, unit = 'DAY', pattern = 'summary', columns = ['fee', 'impression', 'click'], webModule = 'roi2_report_page', pageNo = 1, pageSize = 20, sort, filters }) {
    const known = REPORT_MODULES[webModule];
    const allowed = known ? known.sources : REPORT_SOURCES;
    if (!allowed.includes(source)) {
        throw usageError(`--source must be one of ${allowed.join(', ')}${known ? ` for ${known.label} (${webModule})` : ''}`,
            known ? 'The platform answers any other pair with code 100001 「未知的数据查询组合」 (checked 2026-10-15).' : '');
    }
    if (!REPORT_PATTERNS.includes(pattern)) throw usageError(`--pattern must be one of ${REPORT_PATTERNS.join(', ')}`);
    if (!['DAY', 'HOUR', 'SUMMARY'].includes(unit)) throw usageError('--unit must be DAY, HOUR or SUMMARY (the page\'s 分日 / 分时 / 汇总)');
    if (checkDate('end', end) < checkDate('start', start)) throw usageError('--end is before --start');
    if (!Array.isArray(columns) || columns.length === 0 || columns.some((c) => typeof c !== 'string' || !FILTER_COLUMN.test(c))) throw usageError('--columns are metric keys (letters and digits), at least one');
    if (!/^[a-z][a-z0-9_]*$/.test(webModule)) throw usageError(`--web-module "${webModule}" is not a report module name`);
    const body = { startDate: start, endDate: end, webModule, dataSource: source, timeUnit: unit, dataPattern: pattern, columns: [...columns], pageNum: pageNo, pageSize };
    if (sort) {
        const [column, dir = 'desc'] = String(sort).split(':');
        if (!['asc', 'desc'].includes(dir)) throw usageError(`--sort is column or column:asc / column:desc (got "${sort}")`);
        body.sorts = [{ sort: dir, column }];
    }
    if (filters !== undefined && filters.length) {
        for (const f of filters) if (!f || !FILTER_COLUMN.test(f.column ?? '') || f.operator !== 'in' || !Array.isArray(f.values) || f.values.length === 0) throw usageError('a report filter is {column, operator: "in", values: [..]}');
        body.filters = filters.map((f) => ({ column: f.column, operator: f.operator, values: [...f.values] }));
    }
    return body;
}

/**
 * A report answer → totals and rows as objects (both come back as JSON text). A missing `dataList` is a changed answer (an absent list is not an empty report): SCHEMA_MISMATCH. A report
 * of a pattern that is not a table has no total count of rows to hold the list to, so `complete` is reported only for what the page says.
 */
export function readReport(data) {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new XhsError('SCHEMA_MISMATCH', 'the data/report answer has no data object; nothing was returned', { hint: 'The response shape may have changed — capture the page and compare.' });
    if (!Array.isArray(data.dataList)) throw new XhsError('SCHEMA_MISMATCH', 'the data/report answer has no dataList; a missing list is not an empty report', { hint: 'The response shape may have changed — capture the page and compare.' });
    const problems = [];
    const parse = (t, what) => {
        if (t === undefined || t === null || t === '') return null;
        if (typeof t !== 'string') return t;
        try { return JSON.parse(t); } catch { problems.push(`${what} is not JSON text`); return null; }
    };
    const rows = data.dataList.map((r, i) => parse(r?.dataValueJson ?? r, `dataList[${i}]`));
    const count = data.page && typeof data.page.totalCount === 'number' ? data.page.totalCount : null;
    return {
        dataUpdateTime: data.dataUpdateTime ?? null,
        page: data.page ?? null,
        totals: parse(data.totalData, 'totalData'),
        rows,
        problems,
        rowCount: count,
    };
}

export function statusBody(action, ids) {
    const actionType = STATUS_ACTION[action];
    if (!actionType) throw usageError(`--action must be one of ${Object.keys(STATUS_ACTION).join(', ')}`);
    return { actionType, campaignIds: ids.map(Number) };
}

/**
 * What a list read says about one campaign for a status action. `rows` is the list answer for that id.
 * @returns {{ found: boolean, enabled: 0|1|null, stray: boolean }}  stray: the id filter was not applied.
 */
export function campaignState(id, rows) {
    const mine = rows.filter((r) => String(r.campaignId) === String(id));
    const stray = rows.length > mine.length;
    if (mine.length === 0) return { found: false, enabled: null, stray };
    const e = mine[0].campaignEnable;
    return { found: true, enabled: e === 1 || e === true ? 1 : e === 0 || e === false ? 0 : null, stray };
}

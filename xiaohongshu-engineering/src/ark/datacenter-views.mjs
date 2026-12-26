// 数据中心 named views: for each page of 交易 / 流量 / 搜索 / 服务 (captured 2026-09-29) and of 商品 / 笔记 / 直播 / 市集 / 店铺 / 市场 (captured 2026-10-08), the blocks it loads and how it
// asks for them — the requests the page itself sent (one capture per page; test/fixtures/datacenter-page-requests.json holds them with ids masked, and test/datacenter-views.test.mjs
// holds every view to them). A few pages read endpoints of their own instead of the block gateway (实时商品, 店铺主页's funnel, 市场): an ENDPOINT section
// (src/ark/datacenter-endpoints.mjs). Pure: it builds requests, it sends nothing.
//
// A VIEW is one page (or tab) — `trade-data --view deal` is the 成交分析 page's default load. A SECTION is one request of the page: one to three blocks the page asks for TOGETHER (the
// overall block and its trend go in one request: `?type=<first key>`, the body carrying `type` as well — the page's form for more than one block, and for one block it asks
// through the same helper: `typeInBody`). The trend is a second block of a request
// or a request of its own, read only with --trend: it is the largest part of an answer (a metric × a day). A TABLE section is one paged block: `size` is the page's own, `order` its
// own default sort, `paged: false` a list the page asks for whole.
//
// Only what a page sends by default is a view; the drill-downs a click opens (a carrier tab's account list, a note's detail) are not, and `xhs data --block … --filter …` reads any of
// them. What each view does not cover is in `gaps`.
//
// Rows: `rowsPolicy: 'withheld'` for a list whose rows may carry personal data (a customer-service case has the buyer's rating text and the agent's name) or were never seen in the account
// (its rows are empty here): the rows come back only with --raw, and the result is marked sensitive.

import { usageError } from '../errors.mjs';
import { calendarFilter, dateFilter, modeOf } from './datacenter-semantics.mjs';
import { ENDPOINTS, RANK, REALTIME_CARDS, REALTIME_CHARTS, REALTIME_SORTS, homepageBody, itemCategoriesQuery, rankBody, realtimeQuery, realtimeTrendQuery } from './datacenter-endpoints.mjs';

const PAGE_MAX = 200;                     // the largest size a page sends (sellerDistributorList: 200)

/** One block of a section. `filter` is what the page puts in its filterMap besides the date; `extra` any further top-level field of the element (chartType, label). */
const el = (block, type, filter = {}, more = {}) => ({ block, type, filter, ...more });
const single = (block, filter, more) => el(block, 'single_data', filter, more);
const trendOf = (block, filter, more) => el(block, 'time_line', filter, { trend: true, ...more });

/**
 * A table section: one paged (or whole-list) block. `pagingInFilter`: the page repeats its paging and sort inside the filterMap too (pageNo, pageSize, orderField, sortType — the note
 * lists do). `fixedDate`: the filter is the page's whole filterMap, date included, and the run's --date does not touch it (the account lists asked for `{dateType: 3}` whatever the page
 * shows). `statisticsDate: 'absent'`: this block answers without a statistics date (the live item and anchor lists).
 */
const table = (name, label, block, type, filter, { size = null, max = PAGE_MAX, order = null, orderShape = 'orderBy', rowsPolicy = 'shown', withheldReason, needs, seen = true, countBy, pagingInFilter = false, typeInBody = false, fixedDate = false, statisticsDate } = {}) => ({
    name, label, needs, kind: 'table', typeInBody, elements: [el(block, type, filter, { rowsPolicy, withheldReason, countBy, fixedDate, statisticsDate })],
    // pagingInFilter: 'page+sort' (pageNo, pageSize, orderField, sortType — the note lists) or 'page' (pageNo, pageSize only — the 商品排行)
    table: { paged: size !== null, size, max, order, orderShape, seen, pagingInFilter: pagingInFilter === true ? 'page+sort' : pagingInFilter },
});
/**
 * A summary section: one request with one to three blocks. `split: '<filter key>'`: one request PER element (see the 市集 carriers). `aggregate`: the page asks several blocks and names
 * the ONE block they are answered as ({aggregateType, blockKey, blockName} go in requestBody.conditions; `type` is the answered block's type) — the 总览 page's 服务雷达.
 */
const summary = (name, label, elements, opts = {}) => ({ name, label, kind: 'summary', elements, ...opts });
/** An endpoint section: one request to an endpoint of the page's own (ENDPOINTS), with `table` when it is a paged list. */
const endpoint = (name, label, key, opts = {}) => ({ name, label, kind: 'endpoint', endpoint: key, elements: [], ...opts });

const MANAGE = ['全部', '自营', '带货'];
const CARRIER = ['全部', '笔记', '直播', '商卡'];
const REFUND_TYPE = ['全部', '未发货仅退款', '已发货仅退款', '退货退款'];

const PEER = Object.freeze({
    platformName: '客服行业优秀趋势数据',
    reading: 'inferred',
    note: 'The platform names this block 客服行业优秀趋势数据 (industry-excellent trend). Its answer does not say which peer group it is drawn from or which statistic it is (its counts are fractional — a number of conversations with decimals — so it is an average or a derived figure, not one shop). It is read as a benchmark by its name only: that is an inference, and nothing here uses it to judge the shop.',
});

const OWN = ['全部', '自营', '带货'];

/**
 * The category picks of a list the page filters by its category cascader (商品排行, 商品评价): the first and second level names, checked against the page's own options (GET
 * business_data/item/catagory, read first) and then on every row (the rows carry both names). A second level needs its first.
 */
const CATEGORY_PARAMS = Object.freeze({
    category: { key: 'firstCategoryName', free: true, label: '一级类目（页面类目选项里的名字）', rowEquals: 'firstCategoryName' },
    subcategory: { key: 'secondCategoryName', free: true, label: '二级类目（要同时给 --category）', rowEquals: 'secondCategoryName', requires: 'category' },
});
const CATEGORY_SELECT = Object.freeze({
    param: 'category', section: 'categories', idField: 'name', what: '类目选项', noun: 'category', list: 'category options',
    sub: { param: 'subcategory', field: 'children' },
    rule: 'the category is one of the page\'s category options (and the second level one of its children); every row carries the names asked',
});
const categoriesSection = () => endpoint('categories', '商品类目选项（类目筛选的可选值）', 'itemCategories', { needs: 'category' });

/** The 服务雷达's four rows, in the page's order (物流, 售后, 商品评价, 客服): each row's name is the service metric whose figure (data), maximum and industry mean it carries. */
const RADAR_ROWS = Object.freeze({
    by: 'name', columns: ['data', 'max', 'avgCategory'],
    metrics: Object.freeze({ '支付-发货时长': 'avgPackageShipMinusPayDuration', 平均退款成功时长: 'avgRefundSuccessDuration', 商品评价平均分: 'avgReviewScore', 三分钟回复率: 'replyInThreeMinsRate' }),
});
const RADAR_PEER = Object.freeze({
    platformName: '服务雷达：行业均值（avgCategory）、超越同行（rankBeyond）、排名（rankNum）',
    reading: 'inferred',
    note: 'The radar sets each service figure beside an industry mean, a share of peers it beats and a rank. The answer does not say which peers, how many, or how the rank and the radar position are computed; max (最大) is not the largest figure (3 of 4 rows hold a figure above it). They are the platform\'s figures, read by their names only — an inference — and nothing here uses them to judge the shop.',
});

const WITHHELD_BUYER = 'the rows carry the buyer\'s id and profile (buyerID, userBasic) beside each package and SKU line; --raw returns them and marks the result sensitive';
const WITHHELD_UNSEEN = 'no row of this list was ever returned for the account (it is empty), so its columns were never seen with values and may carry personal data; --raw returns the rows and marks the result sensitive';

export const COMMANDS = Object.freeze({
    'trade-data': {
        title: '交易', default: 'deal',
        views: {
            deal: {
                label: '成交分析', page: '/app-datacenter/business-overview', dates: 'rolling', date: 'recent_7',
                sections: [
                    summary('overall', '商家经营数据总览', [single('sellerCarrierChannelOverall', { sellerManageType: 'all' })]),
                    summary('trend', '经营数据趋势', [trendOf('sellerCarrierChannelTrend', { sellerManageType: 'all' }, { extra: { chartType: 2, label: 'payGmv' }, summary: 'sellerCarrierChannelOverall' })], { optional: 'trend' }),
                    summary('carriers', '载体构成', [single('sellerDealCarrierOverall')]),
                    table('accounts', '账号构成', 'sellerDealAccountList', 'flat_table', { newCarrierNameGroup: 'all' }, { size: 5, order: { field: 'payGmv', dir: 'desc' } }),
                    summary('crowd', '人群构成（首购 / 复购）', [
                        single('sellerTrdPopCompOverallV2', { cycle: 2, newCarrierNameGroup: '全部' }),
                        trendOf('sellerTrdPopCompTrendV2', { cycle: 2, newCarrierNameGroup: '全部' }),
                    ]),
                ],
                gaps: ['载体构成里点开某个载体的账号列表（sellerDealCarrierAccountList，账号无数据）', '人群构成的首购周期与成交载体选择器（页面默认 cycle 2、载体「全部」）', '人群画像与页面上的经营建议'],
            },
            account: {
                label: '账号分析', page: '/app-datacenter/business-account', dates: 'rolling', date: 'recent_7',
                params: { 'manage-type': { key: 'sellerManageType', values: ['自营', '带货'], label: '账号类型' }, account: { key: 'accountUserId', free: true, label: '账号' } },
                select: {
                    param: 'account', section: 'accounts', idField: 'accountUserId', what: '账号列表', noun: 'account', list: 'account list', scope: 'for the chosen 账号类型',
                    rule: 'the id is in the account list of the chosen 账号类型; the account blocks answer figures without echoing it',
                },
                sections: [
                    table('accounts', '账号列表', 'sellerDealAccountList', 'flat_table', { sellerManageType: '自营', newCarrierNameGroup: 'all' }),
                    summary('overall', '全部账号（或所选账号）总览', [single('sellerDealSingleAccountOverall', { accountUserId: '' }), trendOf('sellerDealSingleAccountTrend', { accountUserId: '' })]),
                    summary('carriers', '所选账号的载体构成', [single('sellerDealSingleAccountCarrierOverall', { accountUserId: '' })], { needs: 'account' }),
                    table('notes', '所选账号的发现（笔记）构成', 'sellerDealSingleAccountDiscoveryList', 'flat_table', { accountUserId: '' }, { size: 5, needs: 'account', seen: false }),
                    table('items', '所选账号的商品构成', 'sellerDealSingleAccountItemList', 'flat_table', { accountUserId: '', newCarrierNameGroup: '全部' }, { size: 5, needs: 'account' }),
                ],
                gaps: ['账号列表不分页（页面整表请求）', '发现（笔记）构成列表账号无数据'],
            },
            cps: {
                label: '买手（分销）数据', page: '/app-datacenter/business-cps', dates: 'rolling', date: 'recent_7',
                sections: [
                    summary('overall', '买手数据总览', [single('sellerDistributorDataOverall'), trendOf('sellerDistributorDataTrend')]),
                    summary('carriers', '按载体', [single('sellerDistributorDataByCarrierType')], { typeInBody: true }),
                    table('distributors', '买手列表', 'sellerDistributorList', 'flat_table', {}, { size: 10, order: { field: 'payGmv', dir: 'desc' } }),
                ],
                gaps: ['买手列表的导出与筛选'],
            },
            orders: {
                label: '订单明细', page: '/app-datacenter/business-order', dates: 'rolling', date: 'recent_1',
                sections: [
                    table('detail', '订单明细', 'sellerCarrierChannelDetailListV2', 'tree_table', { packageIds: '', newItemIds: '', accountIdName: '', carrierPageId: '' },
                        { size: 10, rowsPolicy: 'withheld', withheldReason: WITHHELD_BUYER, countBy: 'leaves' }),
                ],
                gaps: ['订单明细的行（包裹行，下挂 SKU 行）带买家 ID 与买家资料，默认不输出（--raw）；页面默认的 recent_1 在账号无订单的日子是空表，行结构用 recent_30 读到', '按包裹号、商品、账号、载体页的筛选不做'],
            },
            refund: {
                label: '退款分析（退款时间口径）', page: '/app-datacenter/business-refund', dates: 'rolling', date: 'recent_7',
                sections: [
                    summary('overall', '退款概览', [single('sellerRefundOverallSumData', { sellerManageType: 'all' }), trendOf('sellerRefundOverallSumDataTrend', { sellerManageType: 'all' })]),
                    summary('carriers', '载体构成', [single('sellerRefundCarrierOverall')]),
                    table('accounts', '账号构成', 'sellerRefundAccountList', 'flat_table', { newCarrierNameGroup: 'all' }, { size: 5, order: { field: 'refundPayGmv', dir: 'desc' } }),
                    table('categories', '品类构成', 'sellerRefundCategoryDataListV2', 'tree_table', {}, { order: { field: 'refundPayGmv', dir: 'desc' } }),
                    table('reasons', '退款原因', 'sellerRefundReasonDataList', 'flat_table', { newCarrierNameGroup: 'all' }, { size: 5, order: [{ field: 'refundPayGmv', dir: 'desc' }, { field: 'onlyRefundUserNum', dir: 'desc' }] }),
                ],
                gaps: ['载体标签里点开的账号列表（sellerRefundCarrierAccountList，账号无数据）', '品类筛选与商品明细'],
            },
            'refund-pay': {
                label: '退款分析（支付时间口径）', page: '/app-datacenter/business-refund', dates: 'rolling', date: 'recent_7',
                // the rows of every block echo the three picks (the business mode as accountManageType): each is checked on every row that carries it
                params: {
                    'manage-type': { key: 'sellerManageType', values: MANAGE, label: '账号类型', rowEquals: 'accountManageType' },
                    carrier: { key: 'newCarrierNameGroup', values: CARRIER, label: '载体', rowEquals: 'newCarrierNameGroup' },
                    'refund-type': { key: 'refundAfterSaleType', values: REFUND_TYPE, label: '退款类型', rowEquals: 'refundAfterSaleType' },
                },
                sections: [
                    summary('overall', '退款概览（支付时间）', [
                        single('sellerRefundOverallSumDataByPayTime', { sellerManageType: '全部', newCarrierNameGroup: '全部' }),
                        trendOf('sellerRefundOverallSumDataTrendByPayTime', { sellerManageType: '全部', newCarrierNameGroup: '全部' }),
                    ]),
                    table('timing', '退款时间分布', 'sellerRefundTimeTypeListByPayTime', 'flat_table', { sellerManageType: '全部', newCarrierNameGroup: '全部', refundAfterSaleType: '全部' }),
                    table('accounts', '账号构成', 'sellerRefundAccountListByPayTime', 'flat_table', { sellerManageType: '全部', newCarrierNameGroup: '全部', refundAfterSaleType: '全部' },
                        { size: 5, order: { field: 'payRefundRate', dir: 'desc' } }),
                    table('reasons', '退款原因', 'sellerRefundReasonDataListByPayTime', 'flat_table', { sellerManageType: '全部', newCarrierNameGroup: '全部', refundAfterSaleType: '全部' },
                        { size: 10, order: { field: 'payRefundRate', dir: 'desc' } }),
                    table('items', '商品构成', 'sellerRefundItemList', 'flat_table', { sellerManageType: '全部', newCarrierNameGroup: '全部', refundAfterSaleType: '全部' },
                        { size: 10, order: { field: 'payRefundRate', dir: 'desc' } }),
                ],
                gaps: ['笔记 / 直播载体标签的发现与直播列表（sellerRefundDiscoveryListByPayTime，账号无数据）', '账号构成页面另有 size 100 不排序的整表请求（导出用）'],
            },
        },
    },
    'traffic-data': {
        title: '流量', default: 'overview',
        views: {
            overview: {
                label: '流量总览', page: '/app-datacenter/flow-overview', dates: 'rolling', date: 'recent_30',
                sections: [
                    summary('overall', '流量总览', [single('arkSellerOverallSumData'), trendOf('arkSellerOverallSumDataTrend')]),
                    summary('channels', '成交金额的载体构成', [single('sellerCarrierGmvOverallV2'), trendOf('sellerCarrierGmvTrendV2')]),
                    table('carriers', '载体列表', 'sellerCarrierDataListV2', 'flat_table', { newCarrierName: 'all', newCarrierNameGroup: 'all' }, { size: 20, order: { field: 'goodsUv', dir: 'desc' } }),
                ],
                gaps: ['页面还问的 seller2TabStatus（市集资格判断：店铺分、品质分与退款率门槛）不是流量数据，不读', '流量来源与各载体的下钻页'],
            },
        },
    },
    'search-data': {
        title: '搜索', default: 'overview',
        views: {
            overview: {
                label: '搜索总览', page: '/app-datacenter/search-overview', dates: 'rolling', date: 'recent_7',
                sections: [
                    summary('overall', '搜索总览', [single('sellerSearchOverallV2'), trendOf('sellerSearchTrendV2')]),
                    summary('carrier', '笔记载体的搜索数据', [single('sellerSearchCarrierOverallV2', { newCarrierNameGroup: '笔记' }), trendOf('sellerSearchCarrierTrendV2', { newCarrierNameGroup: '笔记' })]),
                    table('notes', '笔记列表', 'sellerSearchCarrierListV2', 'flat_table', { newCarrierNameGroup: '笔记', sellerManageType: 'all', carrierIdOrName: '', itemFilterValue: '' },
                        { size: 10, order: { field: 'carrierNewGoodsImpUv', dir: 'desc' }, seen: false }),
                ],
                gaps: ['作者列表（sellerSearchCarrierUserListV2 自营 / 带货，账号无数据）', '笔记列表的行结构账号无数据', '直播与商品卡载体标签'],
            },
            words: {
                label: '搜索词', page: '/app-datacenter/search-overview/words', dates: 'rolling', date: 'recent_7',
                params: { word: { key: 'searchWord', free: true, label: '搜索词', rowField: 'searchWord' } },
                sections: [
                    table('words', '搜索词列表', 'sellerSearchQueryListV2', 'flat_table', { newCarrierNameGroup: 'all', searchWord: '' }, { size: 10, order: { field: 'carrierNewGoodsImpUv', dir: 'desc' } }),
                ],
                gaps: ['搜索词的载体筛选与明细'],
            },
        },
    },
    'service-data': {
        title: '服务', default: 'comment',
        views: {
            comment: {
                label: '评价数据', page: '/app-datacenter/comment-overview', dates: 'rolling', date: 'recent_7',
                params: { item: { key: 'idOrName', free: true, label: '商品 ID 或名称（商品评价）', rowFields: ['itemId'] }, ...CATEGORY_PARAMS },
                select: CATEGORY_SELECT,
                sections: [
                    summary('overall', '评价总览', [single('commentDataOverall'), trendOf('commentDataTrend')]),
                    table('labels', '差评标签', 'commentDetailList', 'flat_table', { commentType: '差评', labelType: '' }, { order: { field: 'labelCnt', dir: 'desc' }, orderShape: 'sort', seen: false }),
                    categoriesSection(),
                    table('items', '商品评价', 'itemCommentDetailListV2', 'flat_table', { idOrName: '', firstCategoryName: '', secondCategoryName: '' }, { size: 10, order: { field: 'negativeCommentCnt', dir: 'desc' } }),
                ],
                gaps: ['差评标签列表账号无数据', '好评与中评标签', '商品评价的行只带商品 ID：按名称搜时行上核对不了（列为未核验）'],
            },
            aftersale: {
                label: '售后数据', page: '/app-datacenter/after-sale', dates: 'rolling', date: 'recent_7',
                sections: [summary('overall', '售后总览', [single('afterSaleOverall'), trendOf('afterSaleTrend')])],
                gaps: ['售后工作台的处理与导出不在这里（见 aftersales 系列命令）'],
            },
            logistics: {
                label: '物流数据', page: '/app-datacenter/logistics-data', dates: 'rolling', date: 'recent_7',
                sections: [
                    summary('overall', '物流总览', [single('sellerExpressOverall'), trendOf('sellerExpressTrend')]),
                    table('companies', '快递公司', 'sellerExpressCompanyList', 'flat_table', {}, { size: 99 }),
                ],
                gaps: ['页面另问的订单页 fulfillment/order/page 用于快递公司名称对照，不属于数据块'],
            },
            customer: {
                label: '客服数据', page: '/app-datacenter/customer-data', dates: 'calendar',
                sections: [
                    summary('overall', '客服总览', [
                        single('sellerCSOverall'),
                        trendOf('sellerCSTrend'),
                        trendOf('sellerCSExcellentTrend', {}, { peer: PEER, summary: null }),
                    ], { url: '/api/edith/butterfly/data' }),
                    table('cases', '会话列表', 'sellerCSCaseList', 'flat_table', { csaUserId: '', isReply: '' }, { size: 10, rowsPolicy: 'withheld', withheldReason: WITHHELD_UNSEEN, seen: false }),
                    table('labels', '评价标签', 'sellerCSReasonsDescList', 'flat_table', {}, { rowsPolicy: 'withheld', withheldReason: WITHHELD_UNSEEN, seen: false }),
                    table('agents', '客服人员', 'sellerCSUserInfoList', 'flat_table', {}, { rowsPolicy: 'withheld', withheldReason: '客服人员的姓名与 ID 是员工个人信息；--raw 返回并把结果标为敏感' }),
                ],
                gaps: ['账号没有客服数据：总览全是缺失值（null），会话列表与评价标签为空，周 / 月的比较周期未核对', '客服绩效导出不做（写请求）'],
            },
        },
    },
    'shop-data': {
        title: '总览', default: 'overview',
        views: {
            overview: {
                label: '总览（经营数据与服务雷达）', page: '/app-datacenter/overview', dates: 'rolling', date: 'recent_30',
                sections: [
                    summary('overall', '经营数据总览', [single('sellerCarrierChannelOverall', { sellerManageType: 'all' }), trendOf('sellerCarrierChannelTrend', { sellerManageType: 'all' })]),
                    summary('radar', '服务雷达（物流、售后、商品评价、客服在同行中的位置）', ['expressRankDataV2', 'afterSaleRankDataV2', 'goodsReviewRankDataV2', 'csRankDataV2'].map((b) => single(b)),
                        { aggregate: { aggregateType: 'single_data:flat_table', blockKey: 'service_radar', blockName: '服务雷达', type: 'flat_table', rowUnits: RADAR_ROWS, peer: RADAR_PEER, countless: true } }),
                    summary('service', '服务数据总览', ['serviceExpressOverall', 'serviceAfterSaleOverall', 'serviceCsOverall', 'serviceGoodsReviewOverall'].map((b) => single(b)),
                        { aggregate: { aggregateType: 'single_data:single_data', blockKey: 'service_overall', blockName: '服务雷达', type: 'single_data' } }),
                    summary('service-trend', '服务数据趋势', ['serviceExpressTrend', 'serviceAfterSaleTrend', 'serviceCsTrend', 'serviceGoodsReviewTrend'].map((b) => trendOf(b, {}, { summary: null })),
                        { aggregate: { aggregateType: 'time_line:time_line', blockKey: 'service_trend', blockName: '服务雷达', type: 'time_line' }, optional: 'trend' }),
                ],
                gaps: ['服务雷达是平台把四个块合成一个块答回（requestBody.conditions）；同行的行业均值、超越同行、排名只按名字读作基准、标为推断', '页面上的经营周报入口与推荐内容（GET recommend/data）不是数据，不读', '经营数据的账号类型（sellerManageType）没做成选项（页面默认全部）'],
            },
            realtime: {
                label: '实时（今日截至统计时刻）', page: '/app-datacenter/overview', dates: 'now',
                params: {
                    metric: { query: 'label', values: REALTIME_CARDS.map(([k]) => k), label: '分时段图所画的卡片' },
                    chart: { query: 'chartType', values: Object.keys(REALTIME_CHARTS), label: '分时段累计图（cumulative）或分时段趋势图（hourly）' },
                },
                sections: [endpoint('cards', '实时数据卡片', 'realtimeOverview'), endpoint('hourly', '分时段数据（今日与昨日）', 'realtimeTrend')],
                gaps: ['卡片的「昨日」是昨天全天，不是昨天同一时刻：与今日截至此刻的数不是同口径', '答案里页面不显示的 24 个数原样返回、不给名字'],
            },
        },
    },
    'item-data': {
        title: '商品总览', default: 'overview',
        views: {
            overview: {
                label: '商品总览', page: '/app-datacenter/good-data', dates: 'rolling', date: 'recent_7',
                params: {
                    item: { key: 'idOrName', free: true, label: '商品 ID 或名称', rowFields: ['nitemId', 'nitemName'] },
                    ...CATEGORY_PARAMS,
                    'manage-type': { key: 'sellerManageType', values: ['all', '自营', '带货'], label: '经营方式（商品排行）', rowEquals: 'sellerManageType' },
                    carrier: { key: 'newCarrierNameGroup', values: ['all', '直播', '笔记', '商卡'], label: '载体（商品排行；页面显示「商品卡」的值是 商卡）', rowEquals: 'newCarrierNameGroup' },
                },
                select: CATEGORY_SELECT,
                sections: [
                    summary('overall', '商品总览', [single('arkSellerOverallSumData'), trendOf('arkSellerOverallSumDataTrend')]),
                    categoriesSection(),
                    // the page sends the category names only when one is chosen (undefined drops out of the JSON otherwise)
                    table('items', '商品排行', 'goodsOverallSellerNItemRankListV3', 'flat_table', { displayViewType: 2, firstCategoryName: undefined, secondCategoryName: undefined, idOrName: '', sellerManageType: 'all', newCarrierNameGroup: 'all' },
                        { size: 10, max: 50, order: { field: 'payGmv', dir: 'desc' }, pagingInFilter: 'page' }),
                ],
                gaps: ['规格视图（displayViewType 1：newGoodsOverallSellerNSkuRankListV2）不做', '单个商品的详情页不做'],
            },
        },
    },
    'goods-data': {
        title: '商品', default: 'category',
        views: {
            category: {
                label: '类目分析', page: '/app-datacenter/good-data/category-analysis', dates: 'rolling', date: 'recent_1',
                sections: [table('categories', '交易类目数据（一级类目，下挂二级类目）', 'arkSellerCategoryDataListV2', 'tree_table', {})],
                gaps: ['页面的类目下钻与导出不做', '类目树按页面整表请求（不分页、不排序）'],
            },
            realtime: {
                label: '实时商品', page: '/app-datacenter/good-data/real-time', dates: 'now',
                params: { item: { query: 'filterValue', free: true, label: '商品 ID 或名称（页面的搜索框）', rowFields: ['itemId', 'name'] } },
                sections: [endpoint('items', '实时商品列表（今日截至统计时刻）', 'realtimeItems', { table: { paged: true, size: 10, max: 100, order: { field: 'payGmv', dir: 'desc' }, sorts: REALTIME_SORTS } })],
                gaps: ['商品（SPU）视图之外的规格视图（displayViewType 1）与类目筛选不做', '单个商品的实时总览、趋势与规格列表（点开商品才问）不做', '实时数字的金额单位只来自页面代码的显示类型，没有和订单对账'],
            },
        },
    },
    'note-data': {
        title: '笔记', default: 'goods',
        views: {
            goods: {
                label: '我的笔记（商品笔记）', page: '/app-datacenter/note-data/goods', dates: 'rolling', date: 'recent_1',
                sections: [
                    table('accounts', '账号列表（页面的账号选择器，固定近 30 日）', 'arkSellerNoteAccountList', 'flat_table', { dateType: 3 }, { fixedDate: true }),
                    summary('overall', '商品笔记总览', [single('arkSellerNoteGoodsNoteOverall', { accountUserId: 'ALL', noteType: 1 })]),
                    summary('core', '核心数据', [
                        single('arkSellerNoteGoodsNoteCoreOverall', { publishTimeWindowCode: 0, accountUserId: 'ALL', noteType: 1 }),
                        trendOf('arkSellerNoteGoodsNoteCoreTrend', { publishTimeWindowCode: 0, accountUserId: 'ALL', noteType: 1 }),
                    ]),
                    table('notes', '笔记列表', 'arkSellerNoteGoodsNoteDataList', 'flat_table', { publishTimeWindowCode: 0 }, { size: 10, order: { field: 'notePayGmv', dir: 'desc' }, seen: false }),
                    table('channels', '流量来源（渠道）', 'arkSellerNoteGoodsNoteChannelList', 'flat_table', { accountUserId: 'ALL', noteType: 1, publishTimeWindowCode: 0 }, { order: { field: 'notePayGmv', dir: 'desc' }, seen: false }),
                ],
                gaps: ['账号、笔记类型、发布时间窗（全部 / 近 N 日发布）与类目筛选没做成选项（页面默认：全部账号、商品笔记、全部发布时间）', '实时（今日）口径的块（arkSellerNoteGoodsNoteRealtimeOverall、…DataRealtimeList）不做', '笔记列表与流量来源账号无数据：行结构没见过', '笔记分类下拉（GET business_data/goods_note/category/list）是筛选项，不读'],
            },
            cooperate: {
                label: '买手笔记', page: '/app-datacenter/note-cooperate', dates: 'rolling', date: 'recent_30',
                sections: [
                    table('authors', '合作作者列表', 'sellerShoppingNoteUserList', 'flat_table', {}, { seen: false }),
                    summary('mentions', '提及本店的笔记、商品与作者数', [single('sellerShoppingNoteOverall')]),
                    summary('overall', '购物笔记总览', [single('sellerShoppingNoteUserOverall'), trendOf('sellerShoppingNoteUserTrend')]),
                    table('notes', '购物笔记明细', 'sellerShoppingNoteDetailList', 'flat_table', { firstCategoryId: '', secondCategoryId: '', noteFilterValue: '', itemFilterValue: '' },
                        { size: 10, order: { field: 'payGmv', dir: 'desc' }, pagingInFilter: true, seen: false }),
                ],
                gaps: ['账号无买手笔记：作者列表与笔记明细为空，行结构没见过', '作者、类目、笔记与商品筛选不做'],
            },
            'blue-link': {
                label: '笔记蓝链', page: '/app-datacenter/note-blue-chain', dates: 'rolling', date: 'recent_7',
                params: { 'goods-type': { key: 'goodsMngType', values: OWN, label: '商品类型（总览与笔记列表）' } },
                sections: [
                    table('note-authors', '笔记作者（页面的作者选择器）', 'sellerNoteCmtBlueAnthorSearch', 'flat_table', { authorType: 0 }),
                    table('link-authors', '蓝链作者（页面的作者选择器）', 'sellerNoteCmtBlueAnthorSearch', 'flat_table', { authorType: 1 }),
                    summary('overall', '笔记蓝链总览', [single('sellerNoteCmtBlueOverall', { goodsMngType: '全部' }), trendOf('sellerNoteCmtBlueTrend', { goodsMngType: '全部' })]),
                    table('notes', '笔记蓝链笔记列表', 'sellerNoteCmtBlueNoteTable', 'flat_table',
                        { noteAuthorMngType: '全部', noteAnthorFilterValue: '', cmtBlueAuthorMngType: '全部', blueAnthorFilterValue: '', noteFilterValue: '', goodsMngType: '全部', itemFilterValue: '' },
                        { size: 10, order: { field: 'cmtBlueGoodsPayGmv', dir: 'desc' }, pagingInFilter: true }),
                ],
                gaps: ['笔记作者 / 蓝链作者的类型与搜索、笔记与商品搜索不做（--goods-type 之外）', '笔记的商品视角列表（sellerNoteCmtBlueNoteItemTable，点开才问）不做'],
            },
        },
    },
    'live-data': {
        title: '直播', default: 'sessions',
        views: {
            sessions: {
                label: '直播场次', page: '/app-datacenter/live-list', dates: 'rolling', date: 'now', dateModes: ['now', 'recent_1', 'recent_7', 'recent_30', 'custom'],
                sections: [
                    table('living', '主账号正在开播的直播间（实时）', 'anchorLivingRoomList', 'flat_table', { dateType: -1 }, { fixedDate: true, seen: false }),
                    table('sessions', '直播场次列表（按开播时间统计）', 'sellerLiveDetailData', 'flat_table', { anchorType: 0, anchorId: 'all' },
                        { size: 10, order: [{ field: 'liveStartTime', dir: 'desc' }, { field: 'liveId', dir: 'asc' }], statisticsDate: 'absent' }),
                    table('accounts', '账号列表', 'sellerLiveAnchorList', 'flat_table', {}, { statisticsDate: 'absent' }),
                    summary('overall', '账号数据总览（全部账号）', [single('sellerLiveAnchorDataOverall', { anchorType: 0, anchorId: 'all' }, { statisticsDate: 'absent' })]),
                    table('main-account', '直播主账号', 'arkSellerLiveMainAccount', 'flat_table', { dateType: 1 }, { fixedDate: true }),
                ],
                gaps: ['账号类型与账号选择没做成选项（页面默认：全部）', '按日（day）、自然周与自然月（dateType 1000 / 2000）口径不做；今日（now）与近 1 / 7 / 30 日、自定义可读', '单场直播的详情（大屏）不做'],
            },
            overview: {
                label: '直播分析', page: '/app-datacenter/live-overview-v2', dates: 'rolling', date: 'recent_7',
                params: {
                    item: { key: 'itemIdName', free: true, label: '商品 ID 或名称（直播商品）', rowFields: ['itemId', 'ItemName'] },
                    'contract-channel': { key: 'contractChannel', values: ['全部', '店播', 'K播'], label: '合约类型（直播商品）', rowEquals: 'contractChannel' },
                },
                sections: [
                    summary('overall', '直播数据总览', [single('liveSellerDataOverAll', { liveType: '11' }), trendOf('liveSellerDataTrend', { liveType: '11' })]),
                    table('items', '直播商品', 'liveDataItemListV2', 'flat_table', { itemIdName: '', contractChannel: '全部' }, { size: 5, max: 50, statisticsDate: 'absent' }),
                    table('anchors', '直播账号', 'liveDataAnchorList', 'flat_table', {}, { size: 5, statisticsDate: 'absent' }),
                ],
                gaps: ['liveType 11 是页面的默认直播类型（其他取值未核对）', '直播商品与直播账号的列排序（页面可点列头排序）不做'],
            },
            anchors: {
                label: '主播分析', page: '/app-datacenter/anchor-analysis', dates: 'rolling', date: 'recent_7',
                params: { anchor: { key: 'anchorId', free: true, label: '主播' } },
                select: {
                    param: 'anchor', section: 'list', idField: 'anchorId', bind: { anchorType: 'anchorType' }, what: '主播列表', noun: 'anchor', list: 'anchor list', rowEquals: 'anchorId',
                    rule: 'the id is in the anchor list of the window; its anchorType is taken from that row, as the page does; the anchor blocks answer figures without echoing the id',
                },
                sections: [
                    table('list', '主播列表', 'sellerLiveAnchorList', 'flat_table', {}, { statisticsDate: 'absent' }),
                    table('overall', '主播汇总（每个主播一行）', 'liveDataAnchorOverAll', 'flat_table', {}, { statisticsDate: 'absent' }),
                    table('items', '主播商品表现', 'liveDataAnchorItemList', 'flat_table', {}, { size: 10, statisticsDate: 'absent' }),
                    table('anchor-overall', '所选主播的汇总', 'liveDataAnchorOverAll', 'flat_table', { anchorId: '' }, { needs: 'anchor', statisticsDate: 'absent' }),
                    table('anchor-rooms', '所选主播的直播间', 'liveDataAnchorRoomList', 'flat_table', { anchorId: '' }, { needs: 'anchor', typeInBody: true, statisticsDate: 'absent' }),
                    table('anchor-items', '所选主播的商品表现', 'liveDataAnchorItemList', 'flat_table', { anchorId: '' }, { size: 10, needs: 'anchor', statisticsDate: 'absent' }),
                ],
                gaps: ['页面加载后自动选中主账号（或第一个）主播，这里要显式 --anchor', '主账号主播才有的流量明细与转化漏斗（liveDataAnchorFlowDetail、liveDataAnchorTransFunnel）账号无此主播，没见过'],
            },
        },
    },
    'fair-data': {
        title: '市集', default: 'overview',
        views: {
            overview: {
                label: '市集', page: '/app-datacenter/fair', dates: 'rolling', date: 'recent_7',
                params: { 'manage-type': { key: 'accountManageType', values: OWN, label: '经营方式（转化分析）', sections: ['carriers', 'items'] } },
                sections: [
                    summary('overall', '市集数据', [
                        single('seller2TabDataOverall', { accountManageType: '全部', newCarrierNameGroup: '全部' }),
                        trendOf('seller2TabDataTrend', { accountManageType: '全部', newCarrierNameGroup: '全部' }),
                    ]),
                    summary('carriers', '转化分析：各载体', CARRIER.map((c) => single('seller2TabDataOverall', { accountManageType: '全部', newCarrierNameGroup: c })), { split: 'newCarrierNameGroup', typeInBody: true }),
                    table('items', '市集商品明细', 'seller2TabItemList', 'flat_table', { accountManageType: '全部' }, { size: 10, order: { field: 'payGmv', dir: 'desc' } }),
                    summary('admission', '店铺准入状态（固定为最近 1 日）', [single('seller2TabStatus', { dateType: 1 }, { fixedDate: true })]),
                    summary('refund', '市集退款（固定为近 30 日）', [single('seller2TabRefundOverall', { dateType: 3 }, { fixedDate: true })]),
                ],
                gaps: ['笔记 / 直播 / 商卡载体下的明细列表（seller2TabNoteList、seller2TabLiveList、seller2TabGoodsItemList，点开载体才问）不做', '退款明细与退款原因筛选项（seller2TabRefundList、seller2TabRefundFilterList）不做', '商品类目筛选（GET business_data/item/catagory）不读'],
            },
        },
    },
    'store-data': {
        title: '店铺', default: 'homepage',
        views: {
            homepage: {
                label: '店铺主页', page: '/app-datacenter/homepage', dates: 'rolling', date: 'recent_1',
                sections: [
                    summary('overall', '店铺页数据总览', [single('sellerShopPageOverall')]),
                    summary('trend', '店铺页数据趋势', [trendOf('sellerShopPageTrend', {}, { summary: 'sellerShopPageOverall' })], { optional: 'trend' }),
                    summary('source', '进店来源（他人页）', [single('sellerShopSourceOverall', { cycle: 0, userType: 'all', sourcePage: '他人页' })]),
                    summary('source-trend', '进店来源趋势（他人页）', [trendOf('sellerShopSourceTrend', { cycle: 0, userType: 'all', sourcePage: '他人页' }, { summary: 'sellerShopSourceOverall' })], { optional: 'trend' }),
                    // the funnel and the entrance cards have date selectors of their own on the page: recent_1 / 7 / 30 only (a custom window answers no statistics date)
                    endpoint('funnel', '进店转化漏斗', 'pageFlow', { dateModes: ['recent_1', 'recent_7', 'recent_30'] }),
                    endpoint('entrances', '各入口页的支付金额', 'sourceAdvice', { dateModes: ['recent_1', 'recent_7', 'recent_30'] }),
                ],
                gaps: ['进店来源的来源页、用户类型与周期选择没做成选项（页面默认：他人页、全部用户、cycle 0）', '进店转化漏斗与入口卡片只有近 1 / 7 / 30 日（页面这两块自己的日期选择器）；自定义日期时用 --sections 只读数据块', '经营建议是平台的原文（platformAdvice），工具不据此判断'],
            },
            'group-chat': {
                label: '群聊数据', page: '/app-datacenter/group-chat', dates: 'rolling', date: 'recent_7',
                sections: [
                    summary('overall', '群聊数据总览', [single('ArkChatOverall'), trendOf('ArkChatTrend')]),
                    table('carriers', '群聊成交分析（载体 / 入口）', 'ArkChatCarrierTable', 'tree_table', {}, { order: { field: 'payGmv', dir: 'desc' }, seen: false }),
                ],
                gaps: ['账号没有群聊成交：成交分析表为空，行结构没见过', '群聊明细（ArkChatDetailList）不做'],
            },
        },
    },
    'market-data': {
        title: '市场', default: 'live-rank',
        views: {
            'live-rank': {
                label: '直播榜', page: '/app-datacenter/market/live-rank', dates: 'none',
                params: {
                    tops: { body: 'topsType', values: Object.keys(RANK.tops), label: '榜单' },
                    window: { body: 'timeWindow', values: RANK.windows.map(String), label: '统计窗口（天）', number: true },
                    'seller-type': { body: 'sellerType', values: RANK.sellerTypes, label: '店铺类型' },
                },
                sections: [
                    endpoint('rank', '直播榜', 'rankSearch', { table: { paged: true, size: 10, max: 50, order: null } }),
                    endpoint('self', '本店在榜上的一行', 'rankSelf'),
                    endpoint('categories', '类目筛选项', 'rankFilter'),
                ],
                gaps: ['账号所见的直播榜为空：榜单行与本店行都没见过，只在 --raw 原样返回', '类目、成交金额区间、同类店铺与搜索筛选不做', '主播搜索（business/data/live/tops/anchor/search）不做'],
            },
        },
    },
});

/**
 * The summary block a trend's day can be checked against (--check-missing): the one the trend declares (`summary: '<blockKey>'`, a trend in a section of its own), none for a trend that
 * declares `summary: null` (the industry benchmark: no summary of the shop's own answers for it), else the summary block of the same section — the overall of an overall + trend pair.
 * The day is read with the trend's own filters (the pages send the pair with the same filterMap).
 */
export function summaryFor(section, spec) {
    if (spec.summary === null) return null;
    if (typeof spec.summary === 'string') return spec.summary;
    return section.elements.find((e) => e.type === 'single_data')?.block ?? null;
}

/** The view of a command by name (default when none), or a usage error naming the choices. */
export function viewOf(command, name) {
    const spec = COMMANDS[command];
    if (!spec) throw usageError(`no such data command: ${command}`);
    const view = name ?? spec.default;
    if (!Object.hasOwn(spec.views, view)) throw usageError(`--view must be one of ${Object.keys(spec.views).join(' | ')} (got "${view}")`);
    return { name: view, ...spec.views[view] };
}

/**
 * Which sections a run reads: the view's own default sections (a section that `needs` a pick — --account, --anchor — only with it), the trends with --trend, or exactly `--sections`.
 * `picks` names the picks given; `account: true` is the same as a pick named account.
 */
export function selectSections(view, { sections, trend = false, account = false, picks = [] } = {}) {
    const given = new Set([...picks, ...(account ? ['account'] : [])]);
    const all = view.sections;
    if (sections !== undefined && sections.length > 0) {
        const unknown = sections.filter((s) => !all.some((x) => x.name === s));
        if (unknown.length) throw usageError(`--sections: no such section ${unknown.join(', ')} in this view (${all.map((s) => s.name).join(', ')})`);
        const picked = all.filter((s) => sections.includes(s.name));
        for (const s of picked) if (s.needs && !given.has(s.needs)) throw usageError(`section ${s.name} needs --${s.needs}`);
        return picked;
    }
    return all.filter((s) => (s.optional === 'trend' ? trend : true) && (s.needs ? given.has(s.needs) : true));
}

const orderList = (o) => (o === null || o === undefined ? null : Array.isArray(o) ? o : [o]);

/** The date fields of a run: by calendar week / month, a rolling window (or now, where the page offers it), today (`dates: 'now'`), or none (`dates: 'none'`). */
function runDate(view, opts, now) {
    if (view.dates === 'calendar') {
        if (opts.date !== undefined) throw usageError('this view is read by calendar week or month: use --week YYYY-MM-DD or --month YYYY-MM, not --date');
        return calendarFilter({ week: opts.week, month: opts.month }, now);
    }
    if (opts.week !== undefined || opts.month !== undefined) throw usageError('--week and --month are for the customer-service view; use --date here');
    if (view.dates === 'now') {
        if (opts.date !== undefined) throw usageError('this page is real time (today so far, as of the time the answer states): it takes no --date');
        return { dateSelectType: 'now', dateType: -1 };
    }
    if (view.dates === 'none') {
        if (opts.date !== undefined) throw usageError('this page has no date of its own: its window is the ranking\'s (--window)');
        return null;
    }
    const fields = dateFilter(opts.date ?? view.date, { allowNow: Boolean(view.dateModes?.includes('now')) });
    if (view.dateModes && !view.dateModes.includes(modeOf(fields))) {
        throw usageError(`--date for this view is ${view.dateModes.map((m) => (m === 'custom' ? 'START..END' : m)).join(' | ')} (the page offers no other here)`);
    }
    return fields;
}

/** The order of a list section: the page's own, or --order-by when the list offers a sort (and, for an endpoint list, the field is one of its sortable columns). */
function orderOf(section, t, opts) {
    let order = orderList(t.order);
    if (opts.orderBy !== undefined) {
        if (t.order === null && !t.sorts) throw usageError(`the ${section.name} list of this page has no sort: --order-by is not offered for it`);
        if (t.sorts && !t.sorts.includes(opts.orderBy.field)) throw usageError(`--order-by for the ${section.name} list is one of ${t.sorts.join(', ')} (got "${opts.orderBy.field}")`);
        order = [opts.orderBy];
    }
    return order;
}

/** The page and size of a list section: the page's own size, --page / --page-size; a list the page asks for whole takes neither. */
function pagingOf(section, t, opts) {
    if (!t.paged) {
        if (opts.page !== undefined || opts.pageSize !== undefined || opts.all === true) throw usageError(`the ${section.name} list is asked for whole by the page: --page, --page-size and --all are not offered for it`);
        return null;
    }
    const size = opts.pageSize ?? t.size;
    if (size > t.max) throw usageError(`--page-size must be at most ${t.max}`);
    return { page: opts.page ?? 1, size };
}

/** An endpoint section's request: the query or body its page sends (src/ark/datacenter-endpoints.mjs). */
function planEndpoint(section, { dateFields, opts, params, known, now }) {
    const def = ENDPOINTS[section.endpoint];
    if (section.dateModes && !section.dateModes.includes(modeOf(dateFields))) {
        throw usageError(`the ${section.name} section takes ${section.dateModes.join(' | ')} only (the page's own selector for it): leave it out with --sections for this --date`);
    }
    const t = section.table;
    const paging = t ? pagingOf(section, t, opts) : null;
    const order = t ? orderOf(section, t, opts) : null;
    const bodyParams = Object.fromEntries(Object.entries(params).filter(([name]) => known[name]?.body).map(([name, v]) => [known[name].body, known[name].number ? Number(v) : v]));
    let query;
    let body;
    switch (section.endpoint) {
        case 'realtimeItems': query = realtimeQuery({ page: paging.page, size: paging.size, order: order?.[0] ?? null, search: params.item ?? '' }); break;
        case 'itemCategories': query = itemCategoriesQuery(now); break;
        case 'realtimeOverview': break;
        case 'realtimeTrend': query = realtimeTrendQuery({ chart: params.chart ?? 'cumulative', metric: params.metric ?? REALTIME_CARDS[0][0] }); break;
        case 'pageFlow': case 'sourceAdvice': body = homepageBody(dateFields); break;
        case 'rankFilter': break;
        case 'rankSearch': body = rankBody({ tops: bodyParams.topsType, window: bodyParams.timeWindow, sellerType: bodyParams.sellerType, page: paging.page, size: paging.size }); break;
        case 'rankSelf': body = rankBody({ tops: bodyParams.topsType, window: bodyParams.timeWindow, sellerType: bodyParams.sellerType }); break;
        default: throw new Error(`no request is defined for endpoint ${section.endpoint}`);
    }
    return { section, endpoint: section.endpoint, method: def.method, path: def.path, query, body, ask: { ...(paging ?? {}), order: order?.[0] ?? null }, dateFields, elements: [] };
}

/**
 * The requests of a run: for each chosen section, the query and body the page sends for it — or a usage error for a bad option. `opts`: {date, week, month, trend, sections, page, pageSize,
 * orderBy, all, params: {optionName: value}}. Pure. Each request: {section, query: {type}, body, elements: [{spec, element}]} — or, for an endpoint section, {section, endpoint, method,
 * path, query, body, ask}. A `split` section gives one request per element (`part`: the element's value of the split key).
 */
export function planRequests(view, opts = {}, now = new Date()) {
    const dateFields = runDate(view, opts, now);
    const params = opts.params ?? {};
    const known = view.params ?? {};
    for (const name of Object.keys(params)) if (!Object.hasOwn(known, name)) throw usageError(`--${name} is not an option of this view${Object.keys(known).length ? ` (it has: ${Object.keys(known).map((k) => `--${k}`).join(', ')})` : ''}`);
    for (const [name, value] of Object.entries(params)) {
        const p = known[name];
        if (!p.free && !p.values.includes(value)) throw usageError(`--${name} must be one of ${p.values.join(' | ')} (got "${value}")`);
        if (p.free && (typeof value !== 'string' || value.trim() === '' || /[\u0000-\u001f]/.test(value))) throw usageError(`--${name} needs a non-empty value`);
    }
    for (const [name, p] of Object.entries(known)) if (p.requires && params[name] !== undefined && params[p.requires] === undefined) throw usageError(`--${name} needs --${p.requires}`);
    const chosen = selectSections(view, { sections: opts.sections, trend: opts.trend, picks: Object.keys(params) });
    for (const select of selectsOf(view)) {
        if (params[select.param] !== undefined && !chosen.some((s) => s.name === select.section)) {
            // a picked id is checked against the list it comes from: that list is read with it, whichever sections were chosen
            throw usageError(`--${select.param} is checked against the ${select.what ?? select.section}: read the "${select.section}" section with it (leave --sections out, or add ${select.section})`);
        }
    }
    const lists = chosen.filter((s) => s.kind === 'table' || s.table);
    const paging = opts.page !== undefined || opts.pageSize !== undefined || opts.orderBy !== undefined || opts.all === true;
    // paging options apply to the run's one list (the summaries beside it are read as usual); with several lists, pick one with --sections
    if (paging && lists.length !== 1) throw usageError(`--page, --page-size, --all and --order-by apply to one list: pick it with --sections (this run has ${lists.length}: ${lists.map((s) => s.name).join(', ') || 'none'})`);
    return chosen.flatMap((section) => {
        if (section.kind === 'endpoint') return [planEndpoint(section, { dateFields, opts, params, known, now })];
        // a trend that shares a request with its overall is read only with --trend; a section that is only a trend is read when it is chosen
        const elements = section.elements
            .filter((spec) => !spec.trend || opts.trend || section.elements.every((e) => e.trend))
            .map((spec) => {
                const filterMap = spec.fixedDate ? { ...spec.filter } : { ...dateFields, ...spec.filter };
                for (const [name, value] of Object.entries(params)) {
                    const p = known[name];
                    if (p.key && Object.hasOwn(filterMap, p.key) && (!p.sections || p.sections.includes(section.name))) filterMap[p.key] = value;
                }
                const element = { blockKey: spec.block, filterMap };
                if (section.kind === 'table') {
                    const t = section.table;
                    const order = orderOf(section, t, opts);
                    if (order) element.orderBy = order.map((o) => (t.orderShape === 'sort' ? { field: o.field, sort: o.dir } : { field: o.field, orderBy: o.dir }));
                    const pg = pagingOf(section, t, opts);
                    if (pg) Object.assign(element, pg);
                    if (t.pagingInFilter) {
                        Object.assign(filterMap, { pageNo: element.page, pageSize: element.size });
                        if (order && t.pagingInFilter === 'page+sort') Object.assign(filterMap, { orderField: order[0].field, sortType: order[0].dir });
                    }
                }
                if (spec.extra) Object.assign(element, spec.extra);
                return { spec, element };
            });
        const request = (els, part) => {
            const first = els[0].element.blockKey;
            const multi = els.length > 1;
            if (section.aggregate) {
                // the page's aggregate form: the conditions name the block the answer comes as; no type in the body
                const { aggregateType, blockKey, blockName } = section.aggregate;
                return { section, query: { type: first }, body: { requestBody: { conditions: { aggregateType, blockKey, blockName }, blockElements: els.map((e) => e.element) } }, elements: els };
            }
            const body = { requestBody: { ...(multi && section.url ? { url: section.url } : {}), blockElements: els.map((e) => e.element) }, ...(multi || section.typeInBody ? { type: first } : {}) };
            return { section, query: { type: first }, body, elements: els, ...(part !== undefined ? { part } : {}) };
        };
        // the page asks the carriers' figures in ONE request (the same block four times); the answer does not say which block is which carrier, so each is asked alone, in the form the
        // page uses for one block of this kind (type in the body)
        if (section.split) return elements.map((e) => request([e], e.element.filterMap[section.split]));
        return [request(elements)];
    });
}

/** The picks of a view that are checked against a list read in the same run (`select`: one, or several). */
export const selectsOf = (view) => [view.select ?? []].flat();

/**
 * Fill the fields a pick brings from the row it was found in (`select.bind`: filter key → row column), on every request of a section that needs the pick — what the page does when an
 * anchor is chosen: its type comes from the anchor list. Mutates and returns the plan. A row without a bound column is a changed answer.
 */
export function bindSelected(plan, select, row) {
    for (const r of plan) {
        if (r.section.needs !== select.param) continue;
        for (const e of r.elements) for (const [key, column] of Object.entries(select.bind ?? {})) e.element.filterMap[key] = row[column];
    }
    return plan;
}

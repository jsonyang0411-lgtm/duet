// The scenarios of test/list-output-baseline.test.mjs: runs of list commands WITHOUT --fields and --format, against stand-in platforms, with the clock fixed. Not a test file (no ".test." in
// the name). Every scenario records the exit code, stdout, stderr and every request (method, URL, headers, body) as one SHA-256, so that `--fields` / `--format` can be shown not to
// have changed a byte of what the commands did before them. The fixture (list-output-baseline.fixture.json) was recorded on main 5dcba61, the commit before these options (the stdout of the
// two uni-campaigns runs again on e428e81, and the requests of `product-list-error-page-2` once more when read-fast was merged; the five `compass product-list` runs that ask the platform
// once more, on the branch cp-product-list-window, when `compass product-list` began to read the page's date configuration first — test/list-output-baseline.test.mjs says why); to record it again,
// or to see which scenario differs: node test/list-output-baseline-scenarios.mjs <directory of a working tree> (prints the digests).
//
// The module imports nothing of the tree under test: `main` is handed to run(), so the same scenarios can be played against an older tree. Every id, name and figure is made up.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

// ---- stand-in platforms --------------------------------------------------------------------------------------------------------

function platform(handle) {
    const sent = [];
    return {
        sent,
        make: () => ({
            async request(req) {
                sent.push(req);
                const body = JSON.stringify(handle(req, sent.length));
                return { sent: true, status: 200, text: body, responseURL: req.url, signing: {} };
            },
            async evaluate() { return { aavid: '5550001', gfversion: '9.9.9.1' }; },
            close() {},
        }),
    };
}

const INDEXES = [
    'receive_amt', 'pay_amt_exclude_refund', 'trans_amt', 'pay_amt', 'pay_cnt', 'ad_costed_amt', 'ad_cost_ratio', 'qc_ad_cost', 'pay_refund_success_amt', 'product_show_ucnt',
    'product_click_ucnt', 'pay_ucnt', 'net_trans_amt', 'product_show_pay_converse_uv_rate',
];
const nested = (name, iv) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: iv } } });
const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });
function listRow(n) {
    const cells = {};
    INDEXES.forEach((name, i) => Object.assign(cells, nested(name, { value: { unit: i < 4 ? 3 : 5, value: 100 * n + i }, extra_value: {} })));
    return {
        cell_info: {
            ...cells,
            product_info: { product_id_value: text(`31000000000${String(n).padStart(8, '0')}`), product_name_value: text(`测试商品${n}`), is_tracked_value: text(''), abnormal_status_value: text('') },
            fluctuation_analysis: { fluctuation_analysis_index_values: { cell_type: 1, children: [], index_values: { value: { unit: 1, value_str: '' } } } },
        },
        extra: {},
    };
}
const listMeta = () => [
    { index_name: 'product_info', index_display: '商品信息', children: [] },
    ...INDEXES.map((m) => ({ index_name: m, index_display: m, children: [], sorted: m === 'pay_amt_exclude_refund' ? -1 : 0 })),
];
// The date configuration `compass product-list` reads before its list (GET data_range_v2): the last day with data is the day before NOW (2026-09-28); only the dates and the shape matter here.
const RANGE = '/compass_api/config_center/data_range_v2';
const epoch = (day) => Math.round(Date.parse(`${day}T00:00:00+08:00`) / 1000);
const dateConfig = () => ({
    st: 0, msg: '',
    data: {
        activity_info: [], common_use_type: [1, 20, 21, 23, 2], no_common_use_type: [3, 4, 999],
        data_range_map: { 999: { min_date: epoch('2025-09-29'), max_date: epoch('2026-09-28'), max_range: 31 } },
        max_date: epoch('2026-09-28'), current_date: epoch('2026-09-29') + 36000,
    },
});
const productList = ({ total = 25, failFrom = null } = {}) => platform((req) => {
    if (new URL(req.url).pathname === RANGE) return dateConfig();
    const q = Object.fromEntries(new URL(req.url).searchParams);
    const page = Number(q.page_no);
    const size = Number(q.page_size);
    if (failFrom !== null && page >= failFrom) return { st: 500, code: 500, msg: '测试错误' };
    const data = [];
    for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) data.push(listRow(n));
    return { st: 0, msg: '', data, meta: listMeta(), page_result: { page_no: page, page_size: size, total } };
});

const tabRow = (n) => ({
    product_id: `30000000000000000${String(n).padStart(2, '0')}`, name: `测试商品${n}`, status: 1, check_status: 7, price_lower: 990, price_higher: 1990, discount_price: 990, market_price: 2990,
    stock_num: n, sell_num: 2, sell_num_30d: 1, category_name: '测试类目', create_time: '2030-01-01 00:00:00', update_time: '2030-01-02 00:00:00',
});
const tabList = (total) => platform((req) => {
    const q = Object.fromEntries(new URL(req.url).searchParams);
    const page = Number(q.page);
    const size = Number(q.pageSize);
    const data = [];
    for (let n = page * size + 1; n <= Math.min((page + 1) * size, total); n += 1) data.push(tabRow(n));
    return { st: 0, code: 0, msg: 'success', data, total, page, size };
});

const AWEME = '9200000000000011';
const cpid = (n) => String(3000000000000000000n + BigInt(n));
const prod = (n, info = {}) => ({
    productInfo: {
        id: cpid(n), productId: cpid(n), name: `测试商品${n}`, priceLower: 1000 + n * 7, sellNum: 50 + n, purchasableStockNum: 900 + n, auditTime: String(1780000000 + n * 3600),
        categoryDetail: { firstCname: '一级测试', secondCname: '二级测试', thirdCname: `三级测试${n}`, fourthCname: '' },
        ecpProductTagText: [{ label: `测试标签${n}`, desc: '' }],
        isInUniPromShop: n === 5, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: '测试店铺甲乙丙', ...info,
    },
});
const ok = (data) => ({ status_code: 0, message: 'success', data });
const candidates = (total, { limited = [] } = {}) => platform((req) => {
    const p = new URL(req.url).pathname;
    const q = Object.fromEntries(new URL(req.url).searchParams);
    if (p === '/ad/api/v1/account/user/info') return ok({ accountInfo: { advId: '5550001', ecpAccountType: 1 }, shopInfo: { shopId: '7770001' } });
    if (p === '/ad/api/v1/account/user/get-whitelist') {
        return ok({ inStarWhiteList: false, inStarOrAllianceWhiteList: false, dualCommissionCreationDeliveryLogic: false, hitProductNobidAllowList: false });
    }
    if (p === '/ad/api/creation/v1/aweme/get-aweme-list-v2') {
        return ok({
            bindAwemeUserInfos: [{
                userId: AWEME, hasShopPermission: true, awemeUserInfo: { id: AWEME, name: '测试昵称', uniqueId: 'ceshi_unique', showId: 'ceshi_show', shortId: 'ceshi_short' },
                authTypes: [2], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '0', endTime: '1900000000', isAwemeC: false, isCancellationProgress: false,
                allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
                productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true }, productUniPromInfo: { isAllowMall: false },
            }],
            pagination: { page: q.page, pageSize: q.pageSize, totalPage: '1', totalNum: '1' },
        });
    }
    if (p === '/ad/api/creation/v1/product/list-products') {
        const page = Number(q.page);
        const size = Number(q.pageSize);
        const infos = [];
        for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) infos.push(prod(n, limited.includes(n) ? { isCreateRoi2Limit: true } : {}));
        return ok({
            productListInfos: infos, pagination: { page: String(page), pageSize: String(size), totalPage: String(Math.ceil(total / size)), totalNum: String(total), cursor: '', hasMore: page * size < total },
            productTagDescs: [], extra: {},
        });
    }
    throw new Error(`unexpected request ${p}`);
});

const ad = (id, extra = {}) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, externalActionName: 'x', adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } }, createTime: '1790000000', modifyTime: '1790000000', ...extra,
});
const planAnswer = (ads, totalNum) => ({ data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10, totalNum } }, status_code: 0, message: 'success' });
const uni = () => platform((req) => {
    const body = JSON.parse(req.body);
    if (new URL(req.url).pathname.endsWith('/list-optional')) return planAnswer([], '0');
    if (body.uniPromShopView === 1 && body.smartBidType === 0) return planAnswer(['11', '12', '13'].map((id) => ad(id)), '3');
    if (body.uniPromShopView === 2 && body.smartBidType === 7) return planAnswer([ad('21', { smartBidType: 7 })], '1');
    return planAnswer([], '0');
});

// ---- the scenarios -----------------------------------------------------------------------------------------------------------------

export const SCENARIOS = [
    { id: 'product-list-all', argv: ['compass', 'product-list', '--all'], fake: () => productList() },
    { id: 'product-list-limit-raw', argv: ['compass', 'product-list', '--limit', '7', '--raw'], fake: () => productList() },
    { id: 'product-list-max-pages', argv: ['compass', 'product-list', '--max-pages', '2', '--sort', 'pay_cnt', '--order', 'asc'], fake: () => productList() },
    { id: 'product-list-error-page-2', argv: ['compass', 'product-list', '--all'], fake: () => productList({ failFrom: 2 }) },
    { id: 'product-list-usage-error', argv: ['compass', 'product-list', '--window', '9d'], fake: () => productList() },
    { id: 'products-tab-offline', argv: ['fxg', 'products-tab', '--tab', 'offline', '--page-size', '4'], fake: () => tabList(10) },
    { id: 'products-tab-all-raw-limit', argv: ['fxg', 'products-tab', '--tab', 'all', '--raw', '--limit', '3'], fake: () => tabList(10) },
    { id: 'candidates', argv: ['qianchuan', 'plan-product-candidates', '--aweme', AWEME, '--page-size', '10'], fake: () => candidates(25, { limited: [3, 9] }) },
    { id: 'candidates-raw-limit', argv: ['qianchuan', 'plan-product-candidates', '--aweme', AWEME, '--page-size', '10', '--raw', '--limit', '12'], fake: () => candidates(25, { limited: [3, 9] }) },
    { id: 'candidates-empty', argv: ['qianchuan', 'plan-product-candidates', '--aweme', AWEME], fake: () => candidates(0) },
    { id: 'uni-campaigns', argv: ['qianchuan', 'uni-campaigns', '--no-optional', '--start', '2026-09-01', '--end', '2026-09-02'], fake: () => uni() },
    { id: 'uni-campaigns-one-raw', argv: ['qianchuan', 'uni-campaigns', '--no-optional', '--start', '2026-09-01', '--end', '2026-09-02', '--view', 'shop', '--bid', 'nobid', '--raw'], fake: () => uni() },
    { id: 'product-list-out-file', argv: ['compass', 'product-list', '--limit', '3', '--out', '<file>'], fake: () => productList(), file: true },
];

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** Plays every scenario against `main`; resolves { [id]: { code, stdout, stderr, requests, file } } as SHA-256 digests (and the exit code). */
export async function record(main) {
    const digests = {};
    for (const scenario of SCENARIOS) {
        const fake = scenario.fake();
        const out = [];
        const err = [];
        const dir = scenario.file ? fs.mkdtempSync(path.join(os.tmpdir(), 'dy-baseline-')) : null;
        const file = dir ? path.join(dir, 'result.json') : null;
        const argv = scenario.argv.map((a) => (a === '<file>' ? file : a));
        const code = await main(argv, { stdout: { write: (s, callback) => { out.push(s); if (callback) setImmediate(callback, null); return true; } }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake.make, now: NOW });
        const stderr = err.join('').split(dir ?? '\0').join('<dir>');
        digests[scenario.id] = {
            code,
            stdout: sha(out.join('')),
            stderr: sha(stderr),
            requests: sha(JSON.stringify(fake.sent.map((r) => ({ method: r.method, url: r.url, headers: r.headers ?? null, body: r.body ?? null })))),
            requestCount: fake.sent.length,
            file: file && fs.existsSync(file) ? sha(fs.readFileSync(file, 'utf8')) : null,
        };
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
    return digests;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const tree = path.resolve(process.argv[2] ?? '.');
    const { main } = await import(pathToFileURL(path.join(tree, 'src/cli.mjs')).href);
    process.stdout.write(`${JSON.stringify(await record(main), null, 1)}\n`);
}

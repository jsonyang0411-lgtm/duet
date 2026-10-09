// Shared by the 千川 推直播间 tests (not a test file: no ".test." in the name). A fake 千川 platform for the live list and the has-delivery reads that answers only in the
// shapes the plan table's code reads (adInfos rows, pagination.totalNum, adRoomInfoMap, adStatsMap; data.results of the has-delivery read) and the captured product
// rows show (the base fields of a row and its `operation` block). Every id, name and number here is made up, and every field of a row has ITS OWN value where a
// fixture can afford it (the truth-table rows of the small codes and booleans are in the tests).
import { main } from '../src/cli.mjs';

export const AAVID = '5550001';
export const GFVERSION = '9.9.9.1';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const HAS_PATH = '/ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery';

/** The `operation` block of a captured row: every flag, each with its own words where the platform gives some. */
export const operationBlock = (over = {}) => ({
    landingPageSwitch: true, ecpRoiGoalEdit: false,
    copyOperation: { copyable: true, msg: '复制提示文案' },
    editOperation: { editable: true, code: 0, msg: '' },
    bidEditOperation: { editable: false, msg: '出价暂不可改' },
    budgetEditOperation: { editable: true, msg: '' },
    reviveOperation: { revivable: false, msg: '不可恢复投放' },
    qcpxOperation: { allowQcpx: true, msg: '' },
    deepCpaBidEditOperation: { editable: false, msg: '深度出价已锁定' },
    roi2GoalOperation: { editable: true, msg: '' },
    optStatusOperation: { editable: true, hasUniPromInvalidMaterial: false, code: 0, msg: '' },
    transferOperation: { transferable: false },
    dailyDeliverySecondsOperation: { editable: true, msg: '' },
    upgradeUniShopMultiAwemeOperation: { editable: false, msg: '多号升级不可用' },
    ...over,
});

/** One live plan row: the base fields of a captured row with marGoal 2. */
export const liveAd = (id, over = {}) => ({
    id, budget: '30000000', startTime: '1790000100', endTime: '1790086500', modifyTime: '1790000300', createTime: '1790000200',
    orderId: '7300000000000000101', deliverySeconds: '11', dailyDeliverySeconds: '21600', aggregateCid: '1000000000000101', advId: '1000000000000102',
    creatorUserId: '1000000000000103', hasTommorrowLivePlan: true, isLivePlanAccurateYesterday: false, isHasActivity: true, isMultiProduct: false,
    name: `${id}-测试直播计划`, marGoal: 2, promWay: 1, externalAction: 326, externalActionName: '直播整体支付', smartBidType: 0, budgetMode: 0,
    adDeliveryType: 45, adDeliveryName: '投放中', adOptType: 0, hintType: 3, deepExternalAction: 576, deepExternalActionName: '净成交',
    deepBidType: 4, qcpxMode: 2, adlabMode: 1, budgetModeView: 0, frozenReasonType: 0, adlabScene: 0, ecpRoi2Goal: 2.5,
    operation: operationBlock(), ...over,
});

/** One `adRoomInfoMap` entry: the 抖音号 (anchor) and the room, each field its own value. */
export const roomEntry = (n, over = {}) => [{
    anchor: { id: `66000000000000${String(n).padStart(5, '0')}`, uniqueId: `dy-live-${n}`, name: `测试抖音号${n}`, smallAvatar: { urlList: [`https://example.invalid/avatar-${n}.png`] } },
    roomStatus: 2, id: `74000000000000${String(n).padStart(5, '0')}`, ...over,
}];

/** A list answer: `rows` are the plans, `rooms` the adRoomInfoMap (default: one entry per row, numbered by position), `total` the answer's own count. */
export function liveAnswer(rows, { total = rows.length, page = 1, pageSize = 20, rooms, stats, extra = {} } = {}) {
    const roomMap = rooms ?? Object.fromEntries(rows.map((r, i) => [r.id, roomEntry(i + 1)]));
    return {
        data: {
            adInfos: rows, adStatsMap: stats ?? Object.fromEntries(rows.map((r) => [r.id, { metrics: { stat_cost_for_roi2: { value: 1 } } }])), adRoomInfoMap: roomMap,
            ownerCopyMaterialMap: {}, adGoodsMap: {}, ownerCopyMaterialMidMap: {}, adDimensionsMap: {}, moduleErrors: {}, sessionId: 'fake-session-id',
            pagination: { page, pageSize, totalPage: Math.ceil(total / pageSize) || 1, totalNum: String(total) }, ...extra,
        },
        status_code: 0, message: 'success',
    };
}

/** The has-delivery answer as captured: four entries, marGoal 1 / 2 × smartBidType 0 / 7; the flags are per entry. */
export function hasAnswer({ scene = null, live = { 0: false, 7: false }, product = { 0: true, 7: false } } = {}) {
    const entry = (marGoal, smartBidType, hasPcDelivery) => ({ adlabScene: scene, marGoal, smartBidType, hasPcDelivery });
    return {
        data: { results: [entry(1, 0, product[0]), entry(1, 7, product[7]), entry(2, 0, live[0]), entry(2, 7, live[7])] },
        status_code: 0, message: '',
    };
}

/** A transport that answers from `handler(req, n)` and records what was asked; `{ __raw: result }` is a raw transport result (a wall, an empty 200 …). `close` calls are counted. */
export function fakeTransport(handler, pageContext = { aavid: AAVID, gfversion: GFVERSION }) {
    const sent = [];
    const state = { closed: 0, made: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    if (out !== null && typeof out === 'object' && Object.hasOwn(out, '__raw')) return { sent: true, responseURL: req.url, signing: {}, ...out.__raw };
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { state.closed += 1; },
            };
        },
    };
}

export const pathOf = (req) => new URL(req.url).pathname;
export const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
export const bodyOf = (req) => (req.body === null || req.body === undefined ? null : JSON.parse(req.body));

/** `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the command. */
export async function runLive(argv, fake, { module, name, env = {} }) {
    const out = [];
    const err = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, makeTransport: fake?.make, commands: { qianchuan: { [name]: module } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

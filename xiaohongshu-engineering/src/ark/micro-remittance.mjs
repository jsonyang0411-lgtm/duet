// 小额打款 (/app-order/microRemittance): whether the shop has the micro-remittance service on, and what the page says about it. Pure — no browser, no network.
// The page is served by the AFTER-SALE frontend (`fulfillmentaftersaleark`; its capture's X-S-Common x3 is that app), not by the fourth order frontend. Read only: switching the service
// (POST micro_remittance/switch {microRemittanceEnabled}), paying a buyer (POST compensation) and every other call of the page's pay flow (compensation/pre_check, reminder, operators,
// reasons, the payment records list POST compensations) are neither built nor registered — a payment moves money out of the shop's balance.
//
// Page code (fulfillmentaftersaleark chunk 67 module 38206 and chunk 42 modules 28324 / 35116 / 92599 / 75469, 2026-10-13):
//   mount     GET  micro_remittance/switch                     → data {micro_remittance_enabled}; the page keeps `enableMicroRemittance`: true → the pay page (records, 发起打款),
//                                                                  false → the open page (the static texts below and a 「立即开通」 button)
//   the app   POST after-sales/gray/config/get_by_scene_keys {scene_keys: ["after_sale_ark_detail"]}   the frontend's own mount (initInsightInSubApp): a feature-gate lookup that the
//                                                                  micro-remittance page does not use
// The open page's and the FAQ's words are constants of the page code, kept here as the platform's own words (金额类说明用页面原话).

import { changed, boolOf, objectOf } from './fulfillment-common.mjs';

export const REMITTANCE_APP = 'fulfillmentaftersaleark';
export const REMITTANCE_PATHS = Object.freeze({ switch: 'edith:/micro_remittance/switch' });
/** The one scene key the frontend asks on mount (module 20840 L: getGrayConfig([AFTERSALE_ARK_DETAIL])). */
export const FRONTEND_GRAY_KEY = 'after_sale_ark_detail';

/** micro_remittance/switch: {micro_remittance_enabled}; the flag is what was asked, so a missing flag is a changed answer, not "off". */
export function readSwitch(data) {
    const what = '小额打款 micro_remittance/switch';
    const d = objectOf(data, what);
    const hit = ['micro_remittance_enabled', 'microRemittanceEnabled'].find((k) => d[k] !== undefined && d[k] !== null);
    if (hit === undefined) throw changed(`${what}: "micro_remittance_enabled" is not a boolean (absent); a missing flag is not "false"`);
    const enabled = boolOf(d, hit, what);
    const others = Object.keys(d).filter((k) => k !== hit).sort();
    return { enabled, ...(others.length ? { otherFields: others } : {}) };
}

/** What the page shows for each state of the flag (page code): the pay page when on, the open page when off. */
export function pageState(enabled) {
    return enabled
        ? { shows: 'the pay page: the shop\'s payment records and the 发起打款 flow (not read by this command: a payment record carries orders and amounts of buyers)', openPage: false }
        : { shows: 'the open page: 小额打款, the problems it solves, the FAQ and a 立即开通 button (the button switches the service on — never pressed)', openPage: true };
}

/** The open page's static texts (module 28324). */
export const OPEN_PAGE = Object.freeze({
    title: '小额打款',
    description: '开通小额打款，满足消费者小额补偿赔付需求，减少售后纠纷，提升服务质量以及交易转化率',
    solves: Object.freeze([
        Object.freeze({ title: '运费补偿', desc: '买家发生运费相关的损失' }),
        Object.freeze({ title: '差价补偿', desc: '商品损失或活动差异出现价格问题' }),
        Object.freeze({ title: '商品质量问题补偿', desc: '非买家原因出现的商品质量问题' }),
        Object.freeze({ title: '商品描述差异问题补偿', desc: '商品参数标注错误等与实际商品不符' }),
    ]),
});

/** The FAQ the page shows (module 75469), word for word: where the money comes from, who receives it and the limits. */
export const FAQ = Object.freeze([
    Object.freeze({
        title: '什么是小额打款？',
        lines: Object.freeze(['小额打款可以主动满足消费者补运费、补差价等小额补偿赔付需求，是一个适用于即时给买家打款场景的的商家赔付工具。', '开通后可在订单详情和小额打款给买家进行打款，协助店铺的售后纠纷，提升店铺服务质量。']),
    }),
    Object.freeze({ title: '小额打款的金额从哪里支出？', lines: Object.freeze(['小额打款的出款账户为商家的店铺余额。']) }),
    Object.freeze({
        title: '小额打款后，消费者的收款账户是什么？',
        lines: Object.freeze(['小额打款仅支持退款到用户小红书钱包，查看路径:【小红书】-【我】-【左上角菜单】-【钱包】-【现金红包】，打款前请与消费者协商一致。']),
    }),
    Object.freeze({
        title: '小额打款和售后退款的区别是什么？',
        lines: Object.freeze([
            '小额打款和售后退款是独立的打款链路，小额打款主要解决商家额外补偿赔付场景，若用户需要售后退款，商家请勿使用小额打款，避免重复赔付产生资损。',
            '售后退款会进行佣金/渠道费的返还，小额打款则不会，且不影响KOL的有效带货金额。',
        ]),
    }),
    Object.freeze({
        title: '小额打款有什么限制？',
        lines: Object.freeze([
            '只有在店铺状态正常和货款余额充足时使用小额打款。',
            '仅能对创建时间2年以内的已支付订单进行小额打款，打款总金额不能超过订单的买家实付和平台优惠总额，单笔订单最多支持打款20次，单笔订单1分钟内只能发起一次小额打款。',
            '店铺单日累计打款上限10000元，全额退款前单笔订单赔付金额不能超过500元，全额退款后单笔订单赔付金额不能超过200元，单笔打款不超过30元，若有较大额打款诉求可以多次打款',
            '若商家有高额打款的诉求，可以联系平台客服提高打款限制阈值',
        ]),
    }),
]);

/** The reasons / record statuses the pay page's code names (module 10163) — the vocabulary of records this command does not read. */
export const PAGE_VOCABULARY = Object.freeze({
    compensationType: Object.freeze({ 1: 'MICRO_REMITTANCE' }),
    reason: Object.freeze({ 1: 'COMPENSATION_DIFFERENCE 差价补偿', 2: 'COMPENSATION_FREIGHT 运费补偿', 3: 'COMPENSATION_GOODS 商品质量问题补偿', 4: 'OTHER 其他' }),
    operatorRole: Object.freeze({ 1: 'MERCHANT', 2: 'STAFF' }),
    recordStatus: Object.freeze({ 0: 'CREATED', 1: 'PENDING', 2: 'SUCCESS', 3001: 'FAILED_FINANCIAL_NOTIFY', 3002: 'FAILED_RISK_MANAGEMENT' }),
});

export const REMITTANCE_UNITS = Object.freeze({
    amounts: 'the limits in the FAQ are the page\'s own words in 元 (单笔不超过 30 元, 单日累计 10000 元, 全额退款前 500 元, 之后 200 元); the pay flow itself sends compensationPriceCent in 分 (the page multiplies the typed 元 by 100) — it is not used here',
    source: 'every text is a constant of the after-sale frontend\'s page code (not an answer of the platform for this shop); only the switch is the shop\'s',
});


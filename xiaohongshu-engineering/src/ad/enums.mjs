// Enumerations of the 乘风 (ads-cf) app, read from its bundle (index.*.js, 2026-09-28). Chinese names are the
// app's own keys. Values that the create flow sends are marked with where they were seen.

/** marketingTarget. The new-customer-trial page creates with 3 by default (form defaults, module 83613). */
export const MARKETING_TARGET = Object.freeze({
    '商品推广x日常销售': 3,
    '商品推广x笔记加热': 4,
    '商品推广x新客转化': 15,
    '直播推广x日常销售': 8,
    '直播推广x直播预告': 14,
    '直播推广x新客转化': 22,
});

/** optimizeTarget (partial). 全域推广 sends 83 for goods and 84 for live; r2/suggest was captured with 3 + 83. */
export const OPTIMIZE_TARGET = Object.freeze({
    '点击量': 0,
    '互动量': 1,
    '商品下单量': 4,
    '商品访客量': 11,
    '商品7日总下单ROI': 17,
    '全站商销ROI': 83,
    '全站直播ROI': 84,
    '商品7日总支付ROI': 86,
    '商品7日总支付订单量': 87,
});

/** limitDayBudget. The form default is 指定预算 with campaignDayBudget 300 (元). */
export const LIMIT_DAY_BUDGET = Object.freeze({ '不限预算': 0, '指定预算': 1 });

/** timeType. The form default is 0 with an empty expireTime. */
export const TIME_TYPE = Object.freeze({ '长期投放': 0, '自定义': 1 });

/** newCustomerFlag (新客快投). */
export const NEW_CUSTOMER_FLAG = Object.freeze({ '开启': 1, '关闭': 2 });

/** qcpxFlag. The form default is 1. */
export const QCPX_FLAG = Object.freeze({ '不支持': 0, '已开启': 1, '待开启': 2 });

/** promotionTargetMode; sent only for accounts on two whitelists. */
export const PROMOTION_TARGET_MODE = Object.freeze({ '黑盒': 1, '白盒': 0 });

/** r1 = 标准投, r2 = 简单投 (全域推广 is r2). */
export const DELIVERY_KIND = Object.freeze({ '标准投': 'r1', '简单投': 'r2' });

export function nameOf(table, value) {
    return Object.entries(table).find(([, v]) => v === value)?.[0] ?? null;
}

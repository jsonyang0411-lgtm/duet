// `fxg ship-delay-rule`: the shop's delayed-shipping rule (店铺延迟发货) as the 商品管理 page reads it. Read only. MODULE-MAP FX-03
// (商品维护: the rule the page's 「设置全店延迟发货」 dialog edits; its write, POST /product/tproduct/saveShopShipDelayRule, is in the write
// ledger as W2-FX-03-09 and is read back with this command).
//
// Same request the 商品管理 page (/ffa/g/list) sends (captured 2026-09-28): GET /product/tproduct/getShopShipDelayRule with the query
// appid=1, _bid=ffa_goods (the page's signing SDK adds a_bogus / verifyFp / fp on the way out; the goods app's own request class adds __token and _lid and four
// X-TT-From-* headers, which this tool does not send: the reads of this app are answered without them).
//
// Answer contract (captured once, 2026-09-28): { errno, st, msg, code, data: { value: { shop_mode, start_time, end_time, config_type,
// config_value }, rule: { enable, start_time, end_time, config_type, config_value, delay_rule_filter_mode, delay_rule_show_time } },
// page, total, size } — every field an integer except rule.enable (a boolean). value is what the SHOP has set, rule is the PLATFORM's
// rule: the page's dialog fills its form from value (shopMode, latest delivery day, order-time window) falling back to rule, and opens
// only when rule.enable is true (goods-list-middle-bar.46b6623a.js, raw offset 70203: `if(null==N?void 0:N.enable)…else y(!1)`).
// Every field is required (every captured answer has them): a missing or differently typed one is SCHEMA_MISMATCH, never "no rule".
//
// Meaning. shop_mode: the dialog's option keys are 0 notSupport, 4 platformDefault, 3 productsOpen, 1 shopOpen, 2 close (the same file,
// the object `Q`, raw offset 69819; `tj=[3,1,2]` at 69213 is what the dialog offers). The Chinese texts of the options come from a configuration the
// page loads (delay_rule_config) and were not seen: `shopModeName` is the page's own key, null for a code it does not have. Only
// shop_mode 0 was seen in an answer; the other names come from the page's code. start_time, end_time and config_value are unix
// SECONDS by the page's code (`unix(...)` with a +8 hour offset: the order-time window, first day 00:00 to last day 23:59:59, and
// the latest delivery day); `…Beijing` shows them as Beijing time, null for 0. The captured answer had every time at 0, rule.enable
// false and shop_mode 0: no positive time has been seen, and what config_type 1 means (the page sends 1 with a window) is unverified.
//
// Not verified: any non-zero time, shop_mode other than 0, rule.enable true, HTTP.

import { readJson, objectField, schemaMismatch, beijingTime } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg ship-delay-rule — the shop's delayed-shipping rule: what the shop set and the platform's rule (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request. shop is what the shop has set (shopMode with the page's own option key in shopModeName: 0 notSupport, 1 shopOpen,
2 close, 3 productsOpen, 4 platformDefault); platform is the platform's rule (enable: the page's dialog only opens when it is true).
Times are unix seconds as the platform sends them, with the Beijing time beside them (null for 0). Only shop mode 0 with every time
0 and the rule not enabled has been seen; the mode names and the seconds unit come from the page's code. Not verified over HTTP.
`;

/** The page's own option keys for shop_mode (goods-list-middle-bar.46b6623a.js, object Q). */
export const SHOP_MODE_KEYS = Object.freeze({ 0: 'notSupport', 1: 'shopOpen', 2: 'close', 3: 'productsOpen', 4: 'platformDefault' });

const VALUE_FIELDS = ['shop_mode', 'start_time', 'end_time', 'config_type', 'config_value'];
const RULE_FIELDS = ['start_time', 'end_time', 'config_type', 'config_value', 'delay_rule_filter_mode', 'delay_rule_show_time'];

function whole(obj, field, what) {
    if (!Number.isSafeInteger(obj[field]) || obj[field] < 0) throw schemaMismatch(what, `"${field}" is missing or not a whole number of 0 or more (every captured answer has it as an integer)`);
    return obj[field];
}

/** The shop's rule and the platform's rule of one answer, checked against the contract above. Exported for tests. */
export function delayRule(json, what = '延迟发货规则') {
    const data = objectField(json, 'data', what);
    const value = objectField(data, 'value', `${what} data`);
    const rule = objectField(data, 'rule', `${what} data`);
    const shop = Object.fromEntries(VALUE_FIELDS.map((f) => [f, whole(value, f, `${what} data.value`)]));
    const platform = Object.fromEntries(RULE_FIELDS.map((f) => [f, whole(rule, f, `${what} data.rule`)]));
    if (typeof rule.enable !== 'boolean') throw schemaMismatch(`${what} data.rule`, '"enable" is missing or not true/false (every captured answer has it as a boolean)');
    return {
        shop: {
            shopMode: shop.shop_mode, shopModeName: Object.hasOwn(SHOP_MODE_KEYS, shop.shop_mode) ? SHOP_MODE_KEYS[shop.shop_mode] : null,
            startTime: shop.start_time, startTimeBeijing: beijingTime(shop.start_time), endTime: shop.end_time, endTimeBeijing: beijingTime(shop.end_time),
            configType: shop.config_type, configValue: shop.config_value, configValueBeijing: beijingTime(shop.config_value),
        },
        platform: {
            enable: rule.enable,
            startTime: platform.start_time, startTimeBeijing: beijingTime(platform.start_time), endTime: platform.end_time, endTimeBeijing: beijingTime(platform.end_time),
            configType: platform.config_type, configValue: platform.config_value, configValueBeijing: beijingTime(platform.config_value),
            delayRuleFilterMode: platform.delay_rule_filter_mode, delayRuleShowTime: platform.delay_rule_show_time,
        },
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({ site, path: '/product/tproduct/getShopShipDelayRule', query: { appid: '1', _bid: 'ffa_goods' } });
        const what = '延迟发货规则';
        const json = await readJson(t, site, request, { what });
        // The shape is checked in --raw too: an answer of another shape is never handed on as if it were this one.
        const shaped = delayRule(json, what);
        const head = { site: site.id, command: 'ship-delay-rule' };
        return { result: opts.raw ? { ...head, response: json } : { ...head, ...shaped } };
    } finally {
        t.close();
    }
}

// The page's own type declaration of the values of the 抖店 publish form. A helper, not a command: no options / help / run, so it is never registered.
//
// EVIDENCE GRADE B. The 商品发布 / 商品管理 micro-app carries a declaration of what each node's value looks like (a zod schema, `IGoodsModel`), which it uses
// to sample the requests and answers of getSchema / addWithSchema and report the fields that do not fit (`goods_api_model_validate_error`): it is TELEMETRY
// there, not enforcement, so a value that breaks it may still be accepted — and one that fits may still be refused. Read in the local script store
// (ffa-goods, 2026-09-29): main.72e835e5.js, module 27881, the model `eX` at raw offset 134033 (`eX=y.Ikc({runtime:eJ.optional(),…`), the SKU row `ec` at
// 124123, the spec `$` at 120767, the category `eL` at 130803, the context `j` at 118053; the sampling and the reporting at 144512 – 147245.
// (The zod builders are minified: YjP is text, aig a number, zMY true/false, bzn anything, YOg a list, g1P a record, Ikc an object, k5n / KCZ / euz an
// enumeration, a union, a literal; they are read from how the declaration uses them — `is_schema_loaded: zMY()`, `page: KCZ([euz("editGoods"),
// euz("selectCategory")])`, `category_leaf_id: aig()`, `freight_id: YjP().optional()`.)
//
// What this file does with it: for a node the operator CHANGED, check the new value against the shape the page declares and say what does not fit — as a
// WARNING, never a blocker (the declaration is telemetry). Its point is to catch the mistakes that are easy to make and expensive to find out: a list of
// plain text where the page declares a list of { url }; a price as a number where it declares text; an id as text where it declares a number. Only the
// nodes and members listed below are declared here (the ones an operator sets); everything else is not judged. `null` and a missing member count as
// "absent" for an optional member, as the page's own normaliser treats them (main.72e835e5.js `e3`, raw offset 143313).
//
// Units and meanings are NOT in the declaration: a price is "text" here, not "yuan" or "fen"; the platform's own rules (min / max / precision on the
// node) and the values it served say what is meant. Not verified: any of this against the platform.

import { isPlainObject } from './create-schema.mjs';

const kindOf = (v) => {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (v === undefined) return 'missing';
    return typeof v === 'object' ? 'an object' : `a ${typeof v}`;
};

const text = (v, p) => (typeof v === 'string' ? [] : [`${p}: the page declares text, this is ${kindOf(v)}`]);
const number = (v, p) => (typeof v === 'number' && Number.isFinite(v) ? [] : [`${p}: the page declares a number, this is ${kindOf(v)}`]);
const bool = (v, p) => (typeof v === 'boolean' ? [] : [`${p}: the page declares true/false, this is ${kindOf(v)}`]);
const anything = () => [];
const list = (item) => (v, p) => (Array.isArray(v) ? v.flatMap((e, i) => item(e, `${p}[${i}]`)) : [`${p}: the page declares a list, this is ${kindOf(v)}`]);
const record = (item) => (v, p) => (isPlainObject(v) ? Object.entries(v).flatMap(([k, e]) => item(e, `${p}.${k}`)) : [`${p}: the page declares an object of members, this is ${kindOf(v)}`]);
const oneOf = (...values) => (v, p) => (values.includes(v) ? [] : [`${p}: the page declares one of ${values.map((x) => JSON.stringify(x)).join(', ')}, this is ${JSON.stringify(v)}`]);
/** An object of declared members; `required` names the ones without `.optional()`; members it does not declare are left alone. */
const shape = (members, required = []) => (v, p) => {
    if (!isPlainObject(v)) return [`${p}: the page declares an object, this is ${kindOf(v)}`];
    const out = [];
    for (const [k, check] of Object.entries(members)) {
        const present = v[k] !== undefined && v[k] !== null;
        if (!present) {
            if (required.includes(k)) out.push(`${p}.${k}: the page declares it, and it is ${v[k] === null ? 'null' : 'missing'}`);
            continue;
        }
        out.push(...check(v[k], `${p}.${k}`));
    }
    return out;
};

const url = shape({ url: text }, ['url']);
const picList = list(url);
const skuRow = shape({
    id: text, sku_id: text, spec_detail_ids: list(text), sku_pic: list(text), price: text, custom_price_switch: bool, stock: number, self_sell_stock: number, code: text,
    barcodes: text, confirm_no_barcode: bool, sku_classification_type: text, outer_sku_id: text, retail_price: text, spec_model_code: text, sku_status: bool, supply_price: text,
    weight: shape({ info_value: text, info_unit: text }, ['info_value', 'info_unit']), volume: number,
});
const specValue = shape({ id: text, name: text, invalid: bool, checked: bool }, ['id']);
const spec = shape({ id: text, name: text, is_default: bool, cp_id: number, invalid: bool, is_time_spec: bool, spec_values: list(specValue) }, ['id', 'name', 'spec_values']);
const categoryPath = shape({
    first_cid: number, second_cid: number, third_cid: number, fourth_cid: number, first_cname: text, second_cname: text, third_cname: text, fourth_cname: text, category_leaf_id: number,
}, ['first_cid', 'second_cid', 'third_cid', 'fourth_cid', 'first_cname', 'second_cname', 'third_cname', 'fourth_cname', 'category_leaf_id']);
const optionFlag = shape({ selected: bool, option_id: text }, ['selected']);

/** The nodes this file declares: node id → checker(value, path) → list of what does not fit. */
export const PAGE_TYPES = Object.freeze({
    title: text, title_prefix: text, title_suffix: text, title_use_brand_name: bool,
    start_sale_type: text, sale_channel_type: text, reduce_type: text,
    goods_category: categoryPath,
    category_properties: record(list(shape({ value_id: text, value_name: text }, ['value_id', 'value_name']))),
    product_type: oneOf('0', '3', '6', '7'),
    auction_type: oneOf('666', '667', '668'),
    market_price: text,
    pic: picList, main_image_three_to_four: picList, long_pic: picList, white_background_pic: picList,
    detail_prettify_uri: text, description: text,
    is_evaluate_opened: bool, short_product_name: text, total_buy_num: number, max_buy_num: number, min_buy_num: number,
    qualification: record(anything), privilege_service: record(optionFlag), after_sale: record(optionFlag),
    item_max_per_order: number, restricted_purchasing_plan: text, return_address: text, outer_product_id: text, pickup_method: text,
    freight_id: text, shipping_origin_type: text, shipping_origin_id: text, gx_freight_id: text, weight_unit: text, weight_value: number,
    spec_detail: list(spec),
    sku_detail: list(skuRow),
    presell_type: oneOf('0', '1', '2', '3', '4'),
    delivery_delay_day: text, delay_rule_switch: bool, presell_delay: number, appoint_delivery_switch: bool, appoint_delivery_day: number, presell_delivery_type: text,
    presell_end_time_switch: text, presell_end_time: number,
    reference_price_enable: bool, reference_price: text,
    shop_category: list(list(number)),
    use_gold_price: text, customs_clear_type: text,
    promotion_plan_info: text,
});

/**
 * What does not fit the page's declared shape, for the nodes in `changed` (node ids) whose value is in `values` (Map id → value). Advisory: see the header.
 * @returns {{ warnings: string[], checked: string[] }} `checked` lists the changed nodes that are declared here (the others were not judged)
 */
export function checkPageTypes(values, changed) {
    const warnings = [];
    const checked = [];
    for (const id of changed) {
        if (!Object.hasOwn(PAGE_TYPES, id)) continue;
        checked.push(id);
        const value = values.get(id);
        if (value === undefined || value === null) continue;
        for (const problem of PAGE_TYPES[id](value, id)) warnings.push(`${problem} (the page's own type declaration; advisory)`);
    }
    return { warnings, checked };
}

// `buyin promotion-features`: the shop-level switches the 推广管理 page reads before it draws anything — GET /pc/api/strategy/navigation (function BY-04). It says
// which promotion model the shop is on (is_use_new, version), whether the shop has the double commission (is_ad_double_cos), the one-click automatic promotion
// (auto_launch_switch), the switch for the automatic recovery of platform-cleared products (is_auto_recover), a multi-level shop (is_multi_level) and so on.
// The write commands of this family read it where the page does (promotion-auto-recover) and it is the answer to "which page does this shop use".
//
// Same request the page sends (captured 2026-09-28, 36 answers on 19 pages): GET /pc/api/strategy/navigation with no query at all. 百应 enforces the page
// signature on most endpoints; whether this one accepts an unsigned request over HTTP has not been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Answer contract (36 captured answers, all compared key by key — one key set, and the flags below did not change between them): { st, code, msg, data: { … 30 keys … }, total, extra }. `data` holds
// 20 booleans (is_use_new, is_new_shop, auto_launch_switch, support_channel, is_shop_marketing_coupon, is_shop_flow, is_ad_double_cos, is_merchant_order,
// is_invoice, is_cpt_double_cos, is_alliance_menu_v2, is_cps_invoice, is_merchant_cps, has_merchant_cps, has_merchant_cpt, is_multi_level, is_mob,
// is_product_exemption, is_auto_recover, is_campaign_battle), 5 whole numbers (version, display_time, shop_type, strategy_single_edit_limit,
// industry_zone_status), available_version (a list of whole numbers), old_operating_authority (a list of { operate, auth } whole numbers), black_units (a list of
// texts: opaque unit ids, never printed — only their number), low_cos_config { low_cos_status (a whole number), low_cos_time (a text), low_cos_rule_url (a text) }
// and alliance_cos_uplift (a text). Every key is required and typed as it was seen: a missing or retyped one is SCHEMA_MISMATCH, never a null or a false.
//
// WHAT THE PAGE DOES WITH THEM (its own code, read 2026-09-29; the meaning of every other flag is unverified and only the platform's value is given):
//   is_auto_recover — the 清退商品自动恢复 switch is drawn only when it is exactly true (promotion-auto-recover):
// CITE 5136_a603eb6d8a.js @158961 strategyNavigation:W,initialized:q}=(0,k.G)(),K=q&&!0===W.is_auto_recover,{data:Y,mutate:X}=(0,l.ZP)(()=>d.buyin_plan_api_serviceClient.GetAutoRecoverConf({}),{ready:K}),{run:Q,loading:J}=(0,l.ZP)(e=>d.buyin_plan_api_serviceClient.OperateAutoRecoverConf({enabl
//   is_multi_level — decides whether a product with a circle-creator strategy may be closed in batch (the page's `e$` in the batch_close predicate); this tool
//   still blocks such a row (promotion-close).
//   The old and the new promotion page are told apart by is_use_new / version; the 百应 menu lists both pages for the shop.
//
// Not verified: what any flag means beyond the page's use above; other shops; the HTTP form.

import { objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { camel, mismatch } from './data-common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-features — the shop-level switches of the 推广管理 page (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Fields (camelCase of the platform's keys, the platform's values): isUseNew and version (which promotion model the shop is on), isNewShop, autoLaunchSwitch (the one-click
automatic promotion), isAdDoubleCos (the double commission), isAutoRecover (the switch for the automatic recovery of platform-cleared products: drawn only when true),
isMultiLevel, supportChannel, industryZoneStatus, strategySingleEditLimit, shopType, displayTime, availableVersion, oldOperatingAuthority, lowCosConfig { status, time,
ruleUrl }, allianceCosUplift, blackUnits { count } (the ids are not printed), and the other booleans as the platform names them. Only where the page's code was read is
a flag's use known (isAutoRecover, isMultiLevel); the others are the platform's values, their meaning unverified. Every key of the captured answer is required: a
missing or retyped one is SCHEMA_MISMATCH. Not verified: other shops, and the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported
as SCHEMA_MISMATCH, never as no data).
`;

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

const BOOLEANS = ['is_use_new', 'is_new_shop', 'auto_launch_switch', 'support_channel', 'is_shop_marketing_coupon', 'is_shop_flow', 'is_ad_double_cos', 'is_merchant_order',
    'is_invoice', 'is_cpt_double_cos', 'is_alliance_menu_v2', 'is_cps_invoice', 'is_merchant_cps', 'has_merchant_cps', 'has_merchant_cpt', 'is_multi_level', 'is_mob',
    'is_product_exemption', 'is_auto_recover', 'is_campaign_battle'];
const WHOLES = ['version', 'display_time', 'shop_type', 'strategy_single_edit_limit', 'industry_zone_status'];

/** The switches of one navigation answer, checked against the captured shape and projected (camelCase). */
export function navigationOf(json, what = '推广管理 店铺开关') {
    const d = objectField(json, 'data', what);
    const out = {};
    for (const k of BOOLEANS) {
        if (typeof d[k] !== 'boolean') throw mismatch(what, `"data.${k}" is ${kindOf(d[k])}, not true or false`);
        out[camel(k)] = d[k];
    }
    for (const k of WHOLES) {
        if (!Number.isInteger(d[k])) throw mismatch(what, `"data.${k}" is ${kindOf(d[k])}, not a whole number`);
        out[camel(k)] = d[k];
    }
    if (!Array.isArray(d.available_version) || !d.available_version.every(Number.isInteger)) throw mismatch(what, '"data.available_version" is not a list of whole numbers');
    out.availableVersion = d.available_version;
    if (!Array.isArray(d.old_operating_authority) || !d.old_operating_authority.every((x) => x !== null && typeof x === 'object' && Number.isInteger(x.operate) && Number.isInteger(x.auth))) {
        throw mismatch(what, '"data.old_operating_authority" is not a list of { operate, auth } whole numbers');
    }
    out.oldOperatingAuthority = d.old_operating_authority.map((x) => ({ operate: x.operate, auth: x.auth }));
    if (!Array.isArray(d.black_units) || !d.black_units.every((x) => typeof x === 'string')) throw mismatch(what, '"data.black_units" is not a list of texts');
    out.blackUnits = { count: d.black_units.length };
    const low = d.low_cos_config;
    if (low === null || typeof low !== 'object' || Array.isArray(low)) throw mismatch(what, `"data.low_cos_config" is ${kindOf(low)}, not an object`);
    if (!Number.isInteger(low.low_cos_status)) throw mismatch(what, `"data.low_cos_config.low_cos_status" is ${kindOf(low.low_cos_status)}, not a whole number`);
    if (typeof low.low_cos_time !== 'string' || typeof low.low_cos_rule_url !== 'string') throw mismatch(what, '"data.low_cos_config" has a time or a rule url that is not a text');
    out.lowCosConfig = { status: low.low_cos_status, time: low.low_cos_time, ruleUrl: low.low_cos_rule_url };
    if (typeof d.alliance_cos_uplift !== 'string') throw mismatch(what, `"data.alliance_cos_uplift" is ${kindOf(d.alliance_cos_uplift)}, not a text`);
    out.allianceCosUplift = d.alliance_cos_uplift;
    return out;
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '推广管理 店铺开关';
        const json = await readJson(t, site, buildRequest({ site, path: '/pc/api/strategy/navigation' }), { what });
        const features = navigationOf(json, what);
        return { result: { site: site.id, command: 'promotion-features', ...(opts.raw ? { raw: json } : { features }) } };
    } finally {
        t.close();
    }
}

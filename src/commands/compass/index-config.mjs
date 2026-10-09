// `compass index-config`: which indicators a 罗盘 page shows, in which order, and which others it offers — the 指标配置 drawer (CP-01 / CP-07 …, every page that has one). Read only.
//
// The request every page's drawer sends (captured 2026-09-28 on 18 scenes, 22 requests): GET /compass_api/config_center/shop/index_config with ONE query field, scene_identity — the
// page's own name for the table or card set whose indicators are configurable — and the request header Agw-Js-Conv: str. Twelve of the 22 captured requests also carry
// x-e2e-platform: compass (the pages of the apps that declare the endpoint through the merchandise / competition wrapper) and ten do not: every one carries Agw-Js-Conv, so that
// is what is sent (CONV_HEADERS; a command sends a header only where the captured requests of the endpoint all carry it). The page SDK adds the signature.
// The scenes seen (scene_identity → the page capture it came from; the names are the platform's): homepage_shop_trade_overview_v3 (首页), shop_account_transaction_analysis_v2
// (账号交易), shop_activity_analysis_activity_list_manage (活动列表), trade_shop_trade_overview (交易), shop_product_card_list_index (商品卡列表), shop_traffic_analysis_enter_source_promote and
// shop_product_card_core_data_offline_real_free (商品卡流量), live_overview_live_list (直播概览), shop_product_list_index_with_ad (商品列表), product_flow_overview / product_flow_conversion /
// product_flow_source_all (商品流量), industry_search_word_rank_v3 (搜索词榜), market_shop_overall_rank (店铺榜), shop_video_flow_source / video_product_list /
// shop_video_ecom_list_self_employed_offline / self_employ_video_product_list (短视频). Any other scene identity is passed on as given; the platform answers for it.
//
// Answer contract and how it was established: metrics-config-common.mjs (23 answers with the same shape; checked there, SCHEMA_MISMATCH when it changes). Units: index_unit is the
// platform's word for the indicator ("price" | "number" | "ratio" | ""), passed on as it is (no conversion: this answer carries no values). Not seen: a customised scene (is_default
// false), an empty group list, an index_type other than 0 / 1 / 4. HTTP form: not yet checked.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { projectConfig, configOf, sceneOption } from './metrics-config-common.mjs';

export const PATH = '/compass_api/config_center/shop/index_config';
export const WHAT = '罗盘指标配置';

export const options = { scene: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass index-config — 罗盘 指标配置: the indicators a page shows, in order, and the ones it offers (read only)

  --scene <id>         the page's scene identity, for example homepage_shop_trade_overview_v3 (required). Seen: homepage_shop_trade_overview_v3,
                       shop_account_transaction_analysis_v2, shop_activity_analysis_activity_list_manage, trade_shop_trade_overview,
                       shop_product_card_list_index, shop_traffic_analysis_enter_source_promote, shop_product_card_core_data_offline_real_free,
                       live_overview_live_list, shop_product_list_index_with_ad, product_flow_overview, product_flow_conversion, product_flow_source_all,
                       industry_search_word_rank_v3, market_shop_overall_rank, shop_video_flow_source, video_product_list,
                       shop_video_ecom_list_self_employed_offline, self_employ_video_product_list
${READ_HELP}
One request: GET /compass_api/config_center/shop/index_config?scene_identity=<id> (the page's own request; nothing is changed).
Result: isDefault (the platform's flag: true while the selection was never customised), selected (the indicators in the page's display order: code, name, type / typeName,
unit, tips), selectedCodes (the same codes as the text --indexes and --from of index-config-set take), groups (the tree the choice is made from: code, name, leaf, indexes with
selected true / false, subgroups) and counts. type is the page's enum: 0 common, 1 fixed, 2 check-support-cancel, 4 fixed-disable-drop (a fixed indicator cannot be deselected in
the page). unit is the platform's own word (price, number, ratio) or null. The order of selected is part of the state: it is the order the page shows.
A scene the platform offers no indicators for answers with no groups (counts 0); it is not an error here. The answer is checked: a selection that contradicts the groups, a code
listed twice or a field of another type is SCHEMA_MISMATCH.
Not verified: a customised scene, an empty group list, the HTTP form, types other than 0 / 1 / 4, the per-scene minimum and maximum the page enforces (not in the answer).
`;

/** One answer as the command prints it (exported for tests). */
export const indexConfigOf = (json) => projectConfig(configOf(json, WHAT));

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'index-config', label: WHAT, path: PATH, headers: CONV_HEADERS, window: null,
        check: (o) => { sceneOption(o.scene); },
        query: (_w, o) => ({ scene_identity: o.scene }),
        extra: (o) => ({ scene: o.scene }),
        read: (json) => indexConfigOf(json),
    });
}

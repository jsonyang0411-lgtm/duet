// `compass homepage-modules`: which modules the 罗盘 home page shows and in which order, and which it offers — the 定制首页 dialog (CP-01). Read only.
//
// The request the home page sends (captured 2026-09-28, once, with the home page): GET /compass_api/shop/common/homepage/module_list with ONE query field, scene_identity, and the headers
// x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request; the endpoint is declared through the wrapper that adds x-e2e-platform, compass/shop_home/static/js/7040.0167ca56.js
// @20147, the wrapper at @10939). The scene is what the page computes: `W=R?"pc_homepage_card_v4":"pc_homepage_card_v3"` where R is one of its experiment flags
// (feature-ad-ai-report; compass/shop_home/static/js/async/shop_home.cb4bfbe2.js @310031). The capture asked for pc_homepage_card_v3, which is the default here; pc_homepage_card_v4 is in the
// page's code only and was never seen requested. Nothing else is accepted: the scene is a value the page's code derives, not a free choice.
//
// Answer contract: the same shape as index_config (metrics-config-common.mjs): one capture, one group `card` with 3 modules all selected, two of them type 1 (FIXED) — the codes the home page
// itself uses for its modules (view_traffic, view_product, view_search in the capture). A module's index_type is the page's enum (common 0, fixed 1, …); what the dialog does with a
// fixed module is not the drawer's rule (the dialog offers no fixed lock), but the read marks them and `homepage-modules-set` keeps them. Not seen: a customised home page (is_default false),
// more than one group, the v4 scene, a module outside the three. HTTP form: not yet checked.

import { APP_HEADERS } from './common.mjs';
import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { configOf, projectConfig } from './metrics-config-common.mjs';
import { usageError } from '../../errors.mjs';

export const PATH = '/compass_api/shop/common/homepage/module_list';
export const WHAT = '罗盘首页模块';
export const SCENES = Object.freeze(['pc_homepage_card_v3', 'pc_homepage_card_v4']);
export const DEFAULT_SCENE = 'pc_homepage_card_v3';

/** --scene: one of the two scenes the page's code derives; absent is the captured one. */
export function homeScene(v) {
    if (v === undefined) return DEFAULT_SCENE;
    if (typeof v !== 'string' || !SCENES.includes(v)) throw usageError(`--scene must be pc_homepage_card_v3 (the captured one) or pc_homepage_card_v4 (only in the page's code) (got "${String(v).slice(0, 40)}")`);
    return v;
}

export const options = { scene: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass homepage-modules — 罗盘 首页 定制首页: the modules the home page shows, in order, and the ones it offers (read only)

  --scene <id>         pc_homepage_card_v3 (default: the scene the captured request asked for) | pc_homepage_card_v4 (the scene the page's code asks for when its
                       experiment flag is on; never seen requested)
${READ_HELP}
One request: GET /compass_api/shop/common/homepage/module_list?scene_identity=<id> (the page's own request; nothing is changed).
Result: isDefault (true while the home page was never customised), selected (the modules in the page's display order: code, name, type / typeName, tips), selectedCodes (the same codes as the
text --indexes and --from of homepage-modules-set take), groups (the modules on offer with selected true / false) and counts. type is the page's enum: 0 common, 1 fixed, 2 check-support-cancel,
4 fixed-disable-drop. The answer is checked like index-config's: a selection that contradicts the groups, a code listed twice or a field of another type is SCHEMA_MISMATCH.
Not verified: a customised home page, the v4 scene, more than one group, the HTTP form. One capture only (3 modules).
`;

/** One answer as the command prints it (exported for tests). */
export const homepageModulesOf = (json) => projectConfig(configOf(json, WHAT));

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'homepage-modules', label: WHAT, path: PATH, headers: APP_HEADERS, window: null,
        check: (o) => { homeScene(o.scene); },
        query: (_w, o) => ({ scene_identity: homeScene(o.scene) }),
        extra: (o) => ({ scene: homeScene(o.scene) }),
        read: (json) => homepageModulesOf(json),
    });
}

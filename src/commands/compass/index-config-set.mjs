// `compass index-config-set` (WRITE): choose which indicators a 罗盘 page shows and in which order — the 指标配置 drawer, 确定 button — CP-01.W02 (every scene that has the drawer).
//
// PLATFORM FUNCTION: 罗盘 › any page with a 指标配置 button (首页、商品列表、商品流量、短视频、直播概览 …), the drawer 指标配置 and its 确定 button. STATE CHANGE the platform makes: the shop's
// saved selection of indicators — which columns / cards the page shows for that scene, and their order — becomes the list sent; the platform's is_default flag of the scene then
// presumably turns false (not seen). It is a display preference of the shop's own account; no product, price, campaign or data is touched and nothing is shown to anyone else. It
// is not a delete; the way back is this same command with the old list (RESTORE below).
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable — options, help, preview and tests pass; (2) execution path verified OFFLINE — identity precheck,
// one send, per-target verdict, independent read-back, restore — against a stand-in platform that answers only in the shapes the page's code and the captured answers show; (3) real
// execution authorized: no; (4) really executed and independently read back: no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited below); no write was
// seen on the wire. The READ it stands on (index_config) is 22 captured answers of 18 scenes (index-config.mjs).
//
// THE REQUEST, as the page's code builds it (public bundles, read 2026-09-30 through the local bundle store). The drawer is one component for every page: on 确定 its function
// `complete` (compass/shop_home/static/js/async/shop_home.cb4bfbe2.js @405954) sends, when the chosen list is not empty and differs from the loaded one (JSON.stringify: order counts),
//     createRequest("/compass_api/config_center/".concat(scope,"/modify_index"),"post")({scene_identity:y,index_selected_list:g.current})
// with `scope` "shop" for a merchant account (`J`, @404560) and `Z=t(10711)` the app's own createRequest (the page SDK adds the signature and anti-forgery header, the request layer
// `_lid`; a command never builds them). The chosen list is the order of the drawer's right-hand list, each entry's index_code (drag and drop reorder it). So: POST
// /compass_api/config_center/shop/modify_index, JSON body {"scene_identity":"<scene>","index_selected_list":["<code>",…]} in that key order, Content-Type application/json. Headers:
// Agw-Js-Conv: str only — the GET of the same endpoint family carries it on every captured request and x-e2e-platform on some pages' only, and this drawer is declared with the app's bare
// createRequest, not through the wrapper that adds x-e2e-platform (write-common.mjs appHeaders 'conv'). The page does not read the answer (it updates its own state at once), and the
// request layer throws the platform's msg when the business code is not 0, so a business success is the acknowledgement (write-common.mjs parseBusinessSuccess) and the read-back
// decides the rest. One scene per request, so this command takes one scene per run (maxTargets 1).
//
// WHAT THE COMMAND CHECKS BEFORE IT SENDS (the page's own rules, from the read it makes first): every code must be one the scene's groups offer; a FIXED or FIXED_DISABLE_DROP
// indicator that is selected now must stay in the list (the page disables its checkbox); the list is not empty. A list that breaks them is never sent (FAILED, notSent, the reasons in
// detail; in a preview they are shown). NOT checked, because the answer does not carry them: the per-scene minimum and maximum number of indicators (the page warns "指标最少选择N个，最多选M个"),
// and the page's drag rules — the platform's own answer decides, in its own words.
//
// THE READ (pre-read, conflict re-read, read-back): metrics-config-common.mjs readConfig — GET index_config?scene_identity=<scene>, the selected list in the page's display order as the
// state (text "a,b,c", order counts). The write is VERIFIED_SUCCESS only when the read-back shows exactly the requested list in the requested order; is_default moving is reported as an
// expected change, never a side effect.
//
// WHAT IS NOT KNOWN (each is a line of the evidence request): the Content-Type and headers on the wire; the answer's shape; the per-scene limits; whether is_default turns false; whether
// the platform accepts a selection the page would not build (a FIXED index left out, an order the drag rules forbid); how it treats a scene it has no indicators for.
//
// RESTORE: reversible — this command with the list the run read first (the restore entry and `wayBack` spell it). HTTP: never allowed for this command (unverified for writes).

import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS } from '../../write-command.mjs';
import { PATH as READ_PATH, WHAT } from './index-config.mjs';
import { CONV_HEADERS } from './analysis-common.mjs';
import { runSelectionWrite } from './metrics-config-common.mjs';

export const SET_PATH = '/compass_api/config_center/shop/modify_index';

export const options = {
    scene: { type: 'string' }, indexes: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass index-config-set — choose the indicators a 罗盘 page shows and their order (指标配置) (WRITE: a preview unless --execute)

  --scene <id>         the page's scene identity (see dy compass index-config --help for the ones seen) — ONE scene per run, as the page's request takes one
  --indexes <a,b,c>    the WHOLE selection in display order: index codes joined by commas, no spaces, none twice. Take the current one from
                       dy compass index-config (selectedCodes) and change it; the order is the order the page shows
  --from <a,b,c>       optional: the selection you approved it in (the same form). A scene that reads differently now is STATE_CONFLICT and nothing is sent.
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 罗盘 › a page's 指标配置 drawer and its 确定 button: POST /compass_api/config_center/shop/modify_index with the body {"scene_identity": "<scene>",
"index_selected_list": ["<code>", …]}. State change: the shop's saved selection of indicators for that scene (which columns / cards the page shows, in this order); it is a display
preference of the shop's own account — no product, price, campaign or data is touched, nothing is shown to anyone else, and it is not a delete. Before anything it READS the scene
(index_config), checks the list by the page's own rules — every code is one the scene offers, a fixed indicator that is selected stays (the page disables its checkbox) — and after the
write it reads the scene again; the outcome is decided from that read-back, never from the platform's acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back as exactly
the list asked for, in that order), NO_CHANGE_NEEDED (already that list), STATE_CONFLICT (not the selection you approved), FAILED (the platform refused, its own words are in detail; a
list the page's rules refuse, or a scene with no indicators: nothing was sent), ACCEPTED_UNVERIFIED (acknowledged, the read-back does not show it), OBSERVED_DESIRED_STATE /
INDETERMINATE (the answer was lost or unreadable — read the scene before acting: dy compass index-config). A write is sent once and never retried.
Not checked here (the answer does not carry them): the page's per-scene minimum and maximum number of indicators and its drag rules — the platform's own answer decides.
Restore: reversible — this command with the list the run read first; the run's restore entry and wayBack spell it.
Transport: the page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP the write is unverified, so --transport http is
refused for it.
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and never done. Evidence: the request is built
from the page's own front-end code (grade B) and was never seen on the wire; the answer's shape, the headers on the wire, the per-scene limits and whether the platform accepts a selection
the page would not build were never seen.
`;

export function run(opts, ctx) {
    return runSelectionWrite(opts, ctx, {
        command: 'index-config-set', endpointName: 'modify_index', readPath: READ_PATH, readHeaders: CONV_HEADERS, what: WHAT, setPath: SET_PATH, setHeaders: 'conv',
        dialog: '指标配置 (GET index_config)',
        body: (scene, codes) => ({ scene_identity: scene, index_selected_list: codes }),
    });
}

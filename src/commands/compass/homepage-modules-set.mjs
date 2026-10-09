// `compass homepage-modules-set` (WRITE): choose which modules the 罗盘 home page shows and in which order — the 定制首页 dialog, 确定 button — CP-01.W01.
//
// PLATFORM FUNCTION: 罗盘 › 首页, the 自定义模块 button and its dialog 定制首页 ("首页当前模块及排序如下，可根据具体需求进行拖拽、增减调整") and its 确定 button. STATE CHANGE the platform makes: the shop's
// saved list of home page modules — which modules the home page shows, and their order — becomes the list sent. It is a display preference of the shop's own account; no product, price,
// campaign or data is touched and nothing is shown to anyone else. It is not a delete; the way back is this same command with the old list (RESTORE below).
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable — options, help, preview and tests pass; (2) execution path verified OFFLINE — identity precheck, one send,
// per-target verdict, independent read-back, restore — against a stand-in platform that answers only in the shapes the page's code and the captured answer show; (3) real execution
// authorized: no; (4) really executed and independently read back: no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited below); no write was seen on the
// wire. The READ it stands on (module_list) is ONE captured answer with 3 modules (homepage-modules.mjs).
//
// THE REQUEST, as the page's code builds it (public bundles, read 2026-09-30 through the local bundle store). The dialog (compass/shop_home/static/js/async/shop_home.cb4bfbe2.js, the
// `确定` button at @314073) sends
//     (0,b.POA)({scene_identity:W,index_selected_list:null!=(i=null==y||…y.map(function(e){var n;return null!=(n=e.code)?n:""}))?i:[]})        then `o.sent()` (awaited, never read)
// where y is the dialog's selected list (its modules' codes, the order of its drag list; initial value: the read's selected_index_list; the list of modules on offer is the read's FIRST group,
// @304553) and W the scene (`R?"pc_homepage_card_v4":"pc_homepage_card_v3"`, @310031). `b=t(73071)`, module 73071's export `POA` is `e0`, the binding of
//     s("/compass_api/shop/common/homepage/modify_module_list","POST",{caught:!1,silent:!1})           (shop_home/static/js/7040.0167ca56.js @20147; exports @9591)
// through the wrapper that hands createHybridRequest `x-e2e-platform: compass` (@10939); the layer adds `Agw-Js-Conv: str` and `_lid`, the page SDK the signature and anti-forgery header (a
// command never builds them). So: POST /compass_api/shop/common/homepage/modify_module_list, JSON body {"scene_identity":"pc_homepage_card_v3","index_selected_list":["<code>",…]} in that key
// order, headers x-e2e-platform: compass and Agw-Js-Conv: str, Content-Type application/json (write-common.mjs). The page does not read the answer, and the request layer throws the platform's msg
// when the business code is not 0, so a business success is the acknowledgement (write-common.mjs parseBusinessSuccess) and the read-back decides the rest.
//
// WHAT THE COMMAND CHECKS BEFORE IT SENDS: every code must be one the read's first group offers (the dialog's pool); a module that the read marks FIXED or FIXED_DISABLE_DROP and that is selected
// now must stay in the list — the DIALOG does not enforce that (its only lock is on the last remaining 看商品 module), but the platform marks those modules fixed and the drawer of the same
// family locks them, so the command is the stricter one; the list is not empty. A list that breaks them is never sent (FAILED, notSent, the reasons in detail; in a preview they are shown).
//
// THE READ (pre-read, conflict re-read, read-back): homepage-modules.mjs via metrics-config-common.mjs readConfig — GET module_list?scene_identity=<scene>, the selected list in display order as the
// state (text "a,b,c", order counts). VERIFIED_SUCCESS only when the read-back shows exactly the requested list in the requested order; is_default moving is an expected change.
//
// WHAT IS NOT KNOWN (each is a line of the evidence request): the Content-Type on the wire; the answer's shape; whether the platform accepts a list without a module it marks fixed; the v4
// scene (never seen); whether is_default turns false; what the page does with a module that is neither selected nor in the first group.
//
// RESTORE: reversible — this command with the list the run read first (the restore entry and `wayBack` spell it). HTTP: never allowed for this command (unverified for writes).

import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS } from '../../write-command.mjs';
import { APP_HEADERS } from './common.mjs';
import { PATH as READ_PATH, WHAT, homeScene } from './homepage-modules.mjs';
import { runSelectionWrite } from './metrics-config-common.mjs';

export const SET_PATH = '/compass_api/shop/common/homepage/modify_module_list';

export const options = {
    scene: { type: 'string' }, indexes: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass homepage-modules-set — choose the modules the 罗盘 home page shows and their order (定制首页) (WRITE: a preview unless --execute)

  --scene <id>         pc_homepage_card_v3 (default: the captured one) | pc_homepage_card_v4 (only in the page's code; never seen requested)
  --indexes <a,b,c>    the WHOLE list of modules in display order: module codes joined by commas, no spaces, none twice. Take the current one from
                       dy compass homepage-modules (selectedCodes) and change it; the order is the order the home page shows
  --from <a,b,c>       optional: the list you approved it in (the same form). A home page that reads differently now is STATE_CONFLICT and nothing is sent.
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 罗盘 › 首页 › 自定义模块, the dialog 定制首页 and its 确定 button: POST /compass_api/shop/common/homepage/modify_module_list with the body {"scene_identity":
"pc_homepage_card_v3", "index_selected_list": ["<code>", …]}. State change: the shop's saved list of home page modules (which modules the home page shows, in this order); it is a display
preference of the shop's own account — no product, price, campaign or data is touched, nothing is shown to anyone else, and it is not a delete. Before anything it READS the home page's
modules (module_list), checks the list (every code is one the dialog offers; a module the read marks fixed and that is selected stays — the dialog itself does not stop its removal, this
command does) and after the write it reads them again; the outcome is decided from that read-back, never from the platform's acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back
as exactly the list asked for, in that order), NO_CHANGE_NEEDED (already that list), STATE_CONFLICT (not the list you approved), FAILED (the platform refused, its own words are in detail; a list the
checks refuse, or a scene with no modules: nothing was sent), ACCEPTED_UNVERIFIED (acknowledged, the read-back does not show it), OBSERVED_DESIRED_STATE / INDETERMINATE (the answer was lost or
unreadable — read the home page's modules before acting: dy compass homepage-modules). A write is sent once and never retried.
Restore: reversible — this command with the list the run read first; the run's restore entry and wayBack spell it.
Transport: the page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP the write is unverified, so --transport http is
refused for it.
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and never done. Evidence: the request is built
from the page's own front-end code (grade B) and was never seen on the wire; the read is one captured answer (3 modules); the answer's shape, the headers on the wire and whether the platform
accepts a list without a fixed module were never seen.
`;

export function run(opts, ctx) {
    return runSelectionWrite(opts, ctx, {
        command: 'homepage-modules-set', endpointName: 'modify_module_list', readPath: READ_PATH, readHeaders: APP_HEADERS, what: WHAT, setPath: SET_PATH, setHeaders: true,
        dialog: '定制首页 (GET module_list)', unit: 'modules', sceneOf: (o) => homeScene(o.scene), rules: { keepFixed: true, pool: 'first-group' },
        body: (scene, codes) => ({ scene_identity: scene, index_selected_list: codes }),
    });
}

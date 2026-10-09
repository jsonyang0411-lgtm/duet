// Shared pieces of the 罗盘 write commands (follow-product, unfollow-product, track-competitor, competitor-feature).
//
// What a 罗盘 write request looks like, from the page's own front-end code (public bundles, read 2026-09-29 through the local bundle
// store; nothing here comes from an account). The wire form of a write was never captured (evidence grade A: none), so everything
// below is grade B — the code that builds the request, read and cited:
//
// - The app's request layer (compass/content/static/js/4717.a7be7df9.js, createRequest) sends, for a request that is not a GET, the
//   payload object as the axios `data` (`K.request((0,s.Z)({url:B,data:a},t))` @26171), adds `_lid` to it (`return n._lid="".concat(
//   String(Date.now()).slice(5)).concat(String(Math.random()).slice(2,6)` @18755: a page-added field, never sent by a command) and
//   sets the header `{"Agw-Js-Conv":"str"}` (`e.headers=(0,s.Z)((0,s.Z)({},e.headers),{},{"Agw-Js-Conv":"str"})` @18934: the gateway
//   then answers 64-bit ids as strings — its documented purpose is not in the code; that is the reading). The page SDK adds the
//   query signature (a_bogus, verifyFp, fp) and the anti-forgery header; the page transport lets it, a command never builds them.
// - Which header set an endpoint's requests carry is PER ENDPOINT, not a rule of the app: the captured requests show it. The
//   merchandise and competition endpoints (product_list, permission_detail, competitor_list_v2 …) are declared through a wrapper that
//   adds `x-e2e-platform: compass` (compass/merchandise/static/js/async/316.178c2d49.js @4631) and every captured request of them
//   carries both `x-e2e-platform` and `Agw-Js-Conv`; the competition switch's endpoints (competitor_management/shop_status and, by the
//   same declaration, modify_shop_status) are declared with a bare createRequest (shop_market main.8309e76e.js module 91974,
//   @10489-10874): of the 39 captured shop_status requests none carries `x-e2e-platform`, and only the two that the competitor-contrast
//   pages make through another app's layer carry `Agw-Js-Conv` (the other 37 — the switch component's own — carry neither).
//   compassWriteRequest therefore takes `appHeaders`: true for the endpoints that go through the wrapper (follow-product,
//   unfollow-product, track-competitor), false for competitor-feature.
// - The JSON body's Content-Type is axios 0.21.4's own default for an object payload: `c(e,"application/json")` in the bundled
//   compass/static/js/lib-axios.61c0ffb3.js (no charset; buildRequest's own default would add ";charset=UTF-8"). Still a reading of
//   code, not a capture.
// - The answer is checked like this: `st` (or `code`) must be 0, otherwise the layer throws the platform's `msg` as an error
//   (`if(a.includes(t))return{type:"monitor",response:e,data:Q?Q(l):l,st:t};throw b("service",null!=(i=l.msg)?i:…` @19181); the
//   caller then reads `e.data` — the answer's own `data` — for the fields of that endpoint.
//
// A command builds its request with compassWriteRequest() below: POST, a JSON object body with exactly the fields the page's code puts
// in the payload, Content-Type application/json, and the page's two custom headers where the endpoint carries them. Whether the
// platform is satisfied with a request that has no page-added fields other than the SDK's is what the first agreed real run shows.

import { buildRequest } from '../../request.mjs';
import { DEFAULT_WRITE_CONTRACT, parseWriteResponse } from '../../write-plan.mjs';
import { APP_HEADERS } from './common.mjs';

/** The two headers the app's request layer sets on the merchandise / competition endpoints (see the header above; defined in common.mjs). */
export { APP_HEADERS };

/** The Content-Type axios 0.21.4 gives a JSON object payload (see the header above). */
export const JSON_CONTENT_TYPE = 'application/json';

/**
 * A 罗盘 write request the way the page builds it: POST, a JSON object body, Content-Type application/json, and — when the endpoint
 * carries them — the app's headers: `appHeaders` true (the default) is both x-e2e-platform and Agw-Js-Conv (the endpoints declared
 * through the merchandise / competition wrapper), false is neither (competitor-feature's bare createRequest), and 'conv' is Agw-Js-Conv
 * alone (the settings endpoints of the shared 指标配置 component: every captured request of index_config carries Agw-Js-Conv, and only
 * some pages' also x-e2e-platform; the request layer of the content app adds Agw-Js-Conv to every request, 4717.a7be7df9.js @18934).
 */
export function compassWriteRequest(site, path, body, { appHeaders = true } = {}) {
    if (appHeaders !== true && appHeaders !== false && appHeaders !== 'conv') throw new TypeError(`compassWriteRequest: appHeaders is true, false or 'conv', not ${String(appHeaders)}`);
    const app = appHeaders === true ? APP_HEADERS.map(([k, v]) => [k, v]) : appHeaders === 'conv' ? [['Agw-Js-Conv', 'str']] : [];
    const headers = [['Content-Type', JSON_CONTENT_TYPE], ...app];
    return buildRequest({ site, path, method: 'POST', body, bodyType: 'json', headers });
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Parse the answer of a write whose page reads `data.success` (a boolean) and `data.msg` (add_focus_product / delete_focus_product: the page
 * shows a success message when `data.success` is truthy and `data.msg` otherwise). Only the booleans are read: `true` acknowledges the
 * target, `false` refuses it with the platform's own words (`data.msg`), and anything else — no flag, a string, a number — acknowledges
 * and refuses nobody: the answer is then an anomaly and the target is INDETERMINATE until the read-back decides. It is stricter than
 * the page, for which any truthy `success` counts as done.
 *
 * Built on parseWriteResponse so that attribution stays one implementation: the answer is turned into the { list, errorCount,
 * errorDetails } shape that function reads.
 */
export function parseSuccessFlag(data, { expectedIds = [], idKind = 'id', endpointName = '', contract = DEFAULT_WRITE_CONTRACT, knownNotices = [] } = {}) {
    const ids = expectedIds.map(String);
    const flag = isObject(data) ? data.success : undefined;
    let adapted = {};
    if (flag === true) adapted = { list: ids.map((id) => ({ [idKind]: id })), errorCount: 0, errorDetails: [] };
    else if (flag === false) {
        const msg = isObject(data) && typeof data.msg === 'string' ? data.msg : '';
        adapted = { list: [], errorCount: ids.length, errorDetails: ids.map((id) => ({ [idKind]: id, msg })) };
    }
    const parsed = parseWriteResponse(adapted, { expectedIds: ids, idKind, endpointName, contract: { ...contract, successList: 'required' }, knownNotices });
    if (flag !== true && flag !== false) {
        parsed.anomalies = ['the answer\'s data carries no boolean "success" (the flag the page reads), so it neither acknowledges nor refuses the target'];
        parsed.trustworthy = false;
    }
    return parsed;
}

/**
 * Parse the answer of a write whose page reads NOTHING from a success (set_abnormal_threshold, modify_index, modify_module_list: the page
 * calls them and carries on — `.finally(refresh)` / `await` — so the only thing the request layer checks is the business code, st 0). By
 * the time this runs, sendWrite has classified the answer as a business success, so that IS the acknowledgement of the one target; a
 * business refusal never gets here (it is FAILED with the platform's own words). What the answer's `data` holds is not read. The
 * acknowledgement is only an acknowledgement: the independent read-back decides whether the change is there.
 */
export function parseBusinessSuccess(_data, { expectedIds = [], idKind = 'id', endpointName = '', contract = DEFAULT_WRITE_CONTRACT, knownNotices = [] } = {}) {
    const ids = expectedIds.map(String);
    const adapted = { list: ids.map((id) => ({ [idKind]: id })), errorCount: 0, errorDetails: [] };
    return parseWriteResponse(adapted, { expectedIds: ids, idKind, endpointName, contract: { ...contract, successList: 'required' }, knownNotices });
}

/**
 * Parse the answer of a write whose page treats a truthy `data` as done and anything else as not done
 * (set_competition_item_status, modify_shop_status: `if(result.data) success`). The answer's own `data` is taken from the envelope, because
 * the base's `data` is only ever an object: a `true` or a `1` would read as nothing. A truthy `data` acknowledges the target (the read-back
 * decides the rest); a missing, null, false, 0 or empty-string `data` is what the page calls "not done": an anomaly, INDETERMINATE.
 */
export function parseTruthyData(_data, { expectedIds = [], idKind = 'id', endpointName = '', contract = DEFAULT_WRITE_CONTRACT, knownNotices = [], envelope = null } = {}) {
    const ids = expectedIds.map(String);
    const carried = isObject(envelope) ? envelope.data : undefined;
    const done = Boolean(carried);
    const adapted = done ? { list: ids.map((id) => ({ [idKind]: id })), errorCount: 0, errorDetails: [] } : {};
    const parsed = parseWriteResponse(adapted, { expectedIds: ids, idKind, endpointName, contract: { ...contract, successList: 'required' }, knownNotices });
    if (!done) {
        parsed.anomalies = ['the answer carries no data (the page treats an answer without `data` as "not done"), so it does not acknowledge the target'];
        parsed.trustworthy = false;
    }
    return parsed;
}

// The 抖店 publish form as the platform serves it: the schema protocol that `fxg product-schema` reads and `fxg product-create` writes.
// A helper, not a command: no options / help / run, so it is never registered.
//
// EVIDENCE GRADE B. Everything below is read from the platform's own front-end code (public scripts in the local store, ffa-goods, 2026-09-29;
// raw offsets are into the files as stored). NOTHING here has been seen on the wire: no capture holds a getSchema or an addWithSchema request
// or answer (evidence requests E1 and E2 in the handoff). The fake platforms of the tests answer only in the shapes described here.
//
// The create-from-a-category route (`categoryContext` / `categoryModel`, `--category-id`) is built from the CATEGORY PICKER's own call (re-read 2026-09-30; an earlier reading
// took it for a reconstruction, grade C, and sent `operation_type: "normal"` with no model). The page's plain `/ffa/g/create` fetches NO form at load (`init`, 50445.5912e03a.js
// raw offset 32662: a context with neither an operation_type nor a product_id — `xM`, main.72e835e5.js raw offset 177800, `return!e.operation_type&&!e.product_id` — means "show the
// category step", and `init` then skips the fetch); picking a leaf category in the picker triggers the fetch — 38941.e24786c5.js raw offset 21694, the picker's `selected` effect
// (effect at 23052):
//   `a.setGoodsCategory(e.categoryLeafId, { context: { operationTypeWithGoodstype: t === 普通商品 ? "select_normal" : "select_auction", ability: el.r({ goods_type: t }),
//      feature: { session_publish_id: eR()?.publish_id || "", image_smart_publish_info: w || [], … } }, model: a.isSchemaInited() ? void 0 : { pic: { value: P },
//      title: { value: … || "" }, goods_category_appeal: { value: … || false } } })`
// and `setGoodsCategory` (50445 raw offset 36753) hands that to `getNewContextParams` (raw offset 35717), which returns `{ ...currentContext, category_id, feature: aN({ ...currentFeature,
// ...feature }), operation_type: [operationTypeWithGoodstype, operation_type].join(","), ability }` — `operation_type` defaults to `normal` (`S5`, main raw offset 175627) and is
// `category_switch` only when a category was already chosen; `aN` (main raw offset 176778) turns every feature value into text (numbers to text, objects and lists to JSON text).
// For a NORMAL goods type on a fresh page that is exactly `categoryContext` below: `ability` is `[]` (module 34936 of the picker chunk, raw offset 6096: `prize` / `not_for_sale`
// scenes and auction goods types add one, nothing else does), `image_smart_publish_info` is the list of the pic node's URLs (`w = P.map(e => e.url)`, raw offset 19286; empty on a
// fresh page) and so goes out as the text "[]", and the `model` is what the page holds of those three nodes when nothing is entered yet.
// What is still a reading, not a copy: (1) the `pic` entry of the model is `{ value: P }` with P the pic node's value — an empty list or undefined (then the JSON drops `value`):
// the code does not tell which, this builds the empty list; (2) context members the page takes from its URL (`btm_*` tracking parameters, `biz`, …) are absent; (3) only the NORMAL
// goods type is built (an auction-type shop's picker sends `select_auction` and an auction ability); (4) the picker ALSO sends a prefetch of the same context without `model`
// and without `image_smart_publish_info` (38941 raw offset 4551, its context built at 5013) — not repeated here; (5) `feature.session_publish_id` is the id the page's store generated
// at start (`log_data.publish_id` is set from it in `init`, raw offset 34157, so for a FIRST pick it is that same id): this tool generates its own of the same kind. Nothing of it
// has been seen on the wire; a copy (`--copy-id`) or an existing product remains the better first source. Everything about the copy and product contexts below is grade B.
//
// The page is schema-driven. 商品发布 (/ffa/g/create, /ffa/g/create?copyid=<id>, /ffa/g/create?product_id=<id> for editing) does not know the
// fields of a category: the platform serves them.
//   1. POST /product/tproduct/getSchema, JSON body { context, model? } — the schema library's own request (main.72e835e5.js, `__getConf` raw
//      offset 274508: `params:{...g, context:y, model: s ?? this.__getSnapshot()}`; the store is configured with
//      `schemaRequest:{url:"/product/tproduct/getSchema",method:"POST"}`, 50445.5912e03a.js raw offset 34852). It goes through the library's
//      OWN plain axios (main.72e835e5.js raw offset 286172: `l.ry.Ajax.use({get:x,post:j},!0)`), not the goods request class, so it carries
//      no appid / _bid of its own; `model` is the form's snapshot: absent on the first request of a copy or a product, and — for the category route — the three-node model the
//      picker passes on its first fetch (`categoryModel`).
//        the context of a fresh create in one category (the picker's own call for a normal goods type, with the readings listed above; `setGoodsCategory` →
//        `getNewContextParams`, 50445 raw offsets 36753 / 35717):
//          { feature: { session_publish_id, image_smart_publish_info: "[]" }, category_id: "<leaf cid>", operation_type: "select_normal,normal", ability: [] }
//          with model { pic: { value: [] }, title: { value: "" }, goods_category_appeal: { value: false } } — one request with the tool's own publish id
//        the context of a copy (`C` / `g3`, main.72e835e5.js raw offset 176000 / 176891; `?copyid=` is what the list's 复制商品 opens, 65890.aec4cd17.js raw offset 25572):
//          { feature: { session_publish_id, fast_publish_type: "5", copy_product_id: "<id>" }, operation_type: "fast_publish" }
//        the context of editing / reading a product (the same builder `C`: `h = { feature: {} }`, then `product_id`): { feature: { session_publish_id }, product_id: "<id>" }
//        A request for a form is what the page makes on load; this tool creates nothing with it. Whether the PLATFORM records a publish session (an auto-draft) for such a
//        request is not known (evidence requests E1 and E4 in the handoff): "reads only" here means that this tool sends no write, not that the platform stores nothing.
//        `feature` values are text (`aN`, main.72e835e5.js raw offset 176778: numbers become text, objects JSON text); session_publish_id is
//        the page's own `<shop id><ms><2 random digits>` (main.72e835e5.js module 68671, raw offset 183058).
//   2. The answer { code: 0, msg, data } — `fetchSchema` (raw offset 273108) returns `data` only when `code === 0` (`__fetch`, raw offset 275356:
//      `if(0===g)return[2,y];throw Error(…)`) — carries the schema
//      { model, actions?, context?, global? } (`resolveSchema`, raw offset 276728): `model` is a map of node id → node; the key `#notification`
//      is a list of pop-up notices, not a field; `context` REPLACES the page's context; `global` (which carries `edit_sign_info`, see
//      create-signature.mjs) is kept as the form's `$global`; `actions` are the platform's dependency rules between fields.
//      A node (`ea`, raw offset 223173) is { label, required, value, disabled, available, placeholder, error, actions, … } — those become the
//      node's state; every other member (items, columns, rules, required_tips, additions, …) is configuration. `available: false` hides the node;
//      `items` describe the children of an object or list value; `columns` the columns of a table value; `rules` are the checks below.
//   3. On submit the page sends (`publishGoods` raw offset 27675, `saveGoods` raw offset 28614, the request wrappers at 8434):
//        POST /product/tproduct/addWithSchema?check_status=<1|2>   (JSON) — `saveGoods` sends 1, `publishGoods` 2 (the page's enum: 未提交 / 商品审核中). That these are what the two buttons
//          保存草稿 and 发布商品 do is an INFERENCE, not a citation: it rests on the two function names, that enum and the page's own event names for the two clicks (点击保存草稿 /
//          点击发布商品 = `goods_create_click_goods_save` / `goods_create_click_goods_publish`, 32576.54878ac7.js raw offsets 3384 / 3309); nothing in the local store calls either function — the
//          footer component that binds the buttons is in a chunk the store does not hold (evidence requests E1b / E2 capture the click). It goes through the goods request class, which
//          adds appid and _bid (content, sent here) and __token / _lid (the page SDK's) to the query AND to the body
//          (main.72e835e5.js `this.post` raw offset 371769, `tg.setCommonData({_bid:"ffa_goods"})` raw offset 149374). The TYPE of `appid` in that body is a reading too (APPID_TYPE_READING)
//        body = Object.assign({ schema }, { category_id, context }, { pass_through_extra }, { ...getExtraParams(), request_extra, promotion_plan_info, check_status, session })
//          (getExtraParams() — the container's `publishExtraParams`, unknown content — is NOT in the body this tool builds: see the known differences below)
//          schema = formatSchemaData() = { model: getFormToModel(), context }  (raw offset 272445)
//          model = for every node that came from the schema and is available: { [id]: { value } } (`ew`, raw offset 228340) — see submitModel: hidden table columns are
//            dropped, the members of a map-with-items value that have no available child are dropped, `title_struct` goes back as a list in the order of its items
//          category_id / context = the schema context's category_id, and the context without gray_components
//          pass_through_extra = the page URL's query parameters other than copyid, category_leaf_id, product_id, diagnose, fast_publish,
//            fast_publish_type, ss_id, cid, biz, entrance, btm_ppre, btm_pre, btm_show_id (50445 raw offset 7527): none here → {}
//          request_extra = see create-signature.mjs; session / promotion_plan_info = the form values of those two nodes ({} / absent when none)
//        The answer's `data.product_id` names the new product: the page's wrapper returns the body's `data` (50445.5912e03a.js @8545: `…{withLoadingModal:u})];case 1:return[2,r.sent().data]`),
//        and `publishGoods` reads `a.product_id&&updateProductId(a.product_id)` from that (raw offset 27675). The same file has a third submit, `partialEditWithSchema?check_status=<n>`
//        (@9126, the same body shape with `product_id` and `schema`), whose caller is in a chunk the store does not hold: it is not used here.
//        WHICH endpoint: the page chooses it by the form's own `product_id` node (`t=this.goodsStore.form.node("product_id").state.value … t ? editWithSchema : addWithSchema`,
//        50445 raw offsets 27675 / 28614). A create here refuses a form whose product_id node holds a value (the page would EDIT that product).
//
// What a result shows of the body: the shared `request` field of a write result masks every run of six or more digits, so the commands put an OUTLINE there (`bodyOutline`) and the
// exact body in their own block (`exactBody`: the same JSON, except the shop id wherever it stands — inside a text, in a key, or as a number of its own —, the signature and the values of the form's `session`).
//
// The request built here is DERIVED FROM the page's code, not identical to it. Known differences: the page's pre-submit steps are not run (below); the page's request class adds
// `__token` / `_lid` to the query and the body and `X-TT-From-*` headers, this tool sends none of them (the transport adds the page SDK's signature and the anti-forgery
// header); the key order of a body and of a context is this tool's own reading of the code; a `map-with-items` value is filtered by its items as `ew` does, but the page's
// other form-to-model steps (for example the array-as-map extras of nodes other than title_struct) are not modelled; the page also spreads `publishStore.getExtraParams()` into
// the submit body (`(0,u._)((0,s._)({}, this.getExtraParams(), i), { promotion_plan_info, check_status, session })`, 50445 raw offsets 28195 / 28302 in `publishGoods` and 29382 /
// 29505 in `saveGoods` — the store starts with `this.extraParams = {}` at raw offset 21368, and the form provider merges its `publishExtraParams` prop into it,
// `m.publishStore.setExtraParams(a)` at 48446 with `a = e.publishExtraParams` at 47576; the container that passes that prop is in a chunk the local store does not hold), which this
// body does not carry; and the create-from-category route is built from the picker's call with the readings listed above.
//
// Rules of the form (main.72e835e5.js validators from raw offset 242775, `eQ` at 250085, the rule table `e0` at 251560): required, min, max, precision, max_length, min_length,
// max_input_num, reg_exp, array_min_length, array_max_length, must_equal, array_item_value_max_length are evaluated here exactly as the page's
// validators read them; `expression`, `async_check`, `time_range`, and any rule with `calc_value` or `extra.no_validate` need the page's expression
// engine or the platform and are reported as NOT EVALUATED — never as passed, and not counted as checked.
// Where rules sit: on the node itself; on the children (`items`) of a node that holds a MAP of them (checked); on the COLUMNS of a table value (`columns[].rules`, `columns[].required`,
// applied to that column of every row — the page's table plugin builds them per cell, `e7` / `te` / `tt`, raw offsets 253700 - 255700, and does so only when the table is configured
// `withRules`, which no chunk in the local store sets: whether the page enforces them for the goods tables is unknown, so a violated cell rule blocks only when the operator set
// that cell); and on the children of a LIST value described by items (`array-with-items`, `U`, raw offset 219300), whose evaluation depends on the form library's node model and is
// listed as NOT EVALUATED here.
//
// Not covered, and said wherever it matters: the page's ACTION engine (js_handler / js_condition / refetch actions run when a field changes or
// when the form loads — main.72e835e5.js, `resolveActions` raw offset 261011) is not run; the actions a change would trigger are listed as
// warnings. The page's pre-submit steps (decoration generation, size chart, height-weight chart) are not run either.
//
// What a form read is trusted for. `parseSchema` keeps the context the answer carried (`contextFromAnswer`) apart from the one that was asked for: when the answer carries none the
// page keeps its own, so the request keeps it for SENDING, but it is never evidence about WHOSE form the answer is. Whose form it is comes from the answer alone
// (`namedProduct`: data.context.product_id, or the form's own product_id node). Numbers above 2^53 in a served value cannot survive JSON.parse (the page reports the same case,
// `goods_ajax_num_overflow`, main.72e835e5.js raw offset 147300): a write is never built from a form that holds one (`findUnsafeNumbers`).

import { createHash } from 'node:crypto';
import { DyError } from '../../errors.mjs';
import { IDENTITY_SOURCES } from '../../identity.mjs';
import { readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';

export const SCHEMA_PATH = '/product/tproduct/getSchema';
export const CREATE_PATH = '/product/tproduct/addWithSchema';
/** The same page's submit for a product that exists (`editWithSchema`, 50445.5912e03a.js raw offset 8821: `Object.assign({product_id:e,schema:t},d(t),r,n)`). */
export const EDIT_PATH = '/product/tproduct/editWithSchema';
/** What the goods request class adds to every request's query and body that is content (not the page SDK's __token / _lid). */
export const QUERY_DEFAULTS = Object.freeze({ appid: '1', _bid: 'ffa_goods' });
export const BODY_DEFAULTS = Object.freeze({ appid: 1, _bid: 'ffa_goods' });
/**
 * What the commands say about `--mode` and the page's two buttons (header, point 3): `saveGoods` sends check_status 1 and `publishGoods` 2 — that is code; that they are what the buttons
 * 保存草稿 and 发布商品 do is an inference from the function names, the page's enum and its event names, because no chunk of the local store binds a button to either function.
 */
export const BUTTON_MAPPING_INFERENCE = 'which button sends which check_status (保存草稿 = 1, 发布商品 = 2) is an inference from function and event names, not from a capture of the click';
/**
 * What the commands say about the TYPE of `appid` in the body (a query value is always text; a JSON body has a type). The page's own code does not show it: the request class puts
 * `{...defaultData, ...commonData, _lid}` into the body, `_bid` comes from `setCommonData` (seen), and `appid` from `defaultData`, which a page container sets in a chunk the local store
 * does not hold. So the number 1 is a reading — the one the captured POST bodies of the stock page's request library support (`"appid": 1`, `"_bid": "ffa_order"`), not a copy of the goods
 * page's own body. It goes into `create.differences` / `edit.differences`, and the evidence request that compares the page's blocked submit (E2) settles it.
 */
export const APPID_TYPE_READING = 'the type of `appid` in the JSON body is a reading, not a citation: this body carries the number 1 and the query the text "1"; the page\'s code does not show the type '
    + '(its request class merges `defaultData`, which a page container sets in a chunk the local store does not hold), and the goods page\'s own submit body has not been seen on the wire — the '
    + 'captured POST bodies of the stock page\'s request library (/stock/manage/list, /stock/manage/sku_stock_diagnose) carry `appid` as the number 1 and `_bid` as text, which is what this follows '
    + '(evidence request E2 compares it)';
/** How long a form read or the create waits for its answer: the page sets no timeout of its own on either (a schema of a large category is big). */
export const FORM_TIMEOUT_MS = 60000;
/** `check_status` of the create request: 1 saves a draft (`saveGoods`), 2 publishes (`publishGoods`). */
export const CHECK_STATUS = Object.freeze({ draft: 1, publish: 2 });

/**
 * A node's value when the schema names the node but sends no `value`: what the page's own form starts with (`formInitialValue`, 50445.5912e03a.js
 * raw offset 31764: `page, fatal_error, is_schema_loaded, is_init_finished, allow_list:{}, sku_detail:[], schema_version:"", size_chart_form:C.y, dcar_coupon_rights:[],
 * spec_detail:[], decorate:{module_visible:!1,instance_map:w.Ce}, inner_shop_category:[], custom_property:[], long_pic:[], white_background_pic:[], cb_tax:{}`).
 * Exactly the members whose start value is a plain empty list / object are reproduced. Not reproduced, on purpose: the page's own state (`page`, `fatal_error`,
 * `is_schema_loaded`, `is_init_finished`), `schema_version` (an empty text, not a list or an object), and `size_chart_form` / `decorate` (start values that are not empty).
 */
export const CLIENT_DEFAULTS = Object.freeze({
    allow_list: {}, sku_detail: [], spec_detail: [], dcar_coupon_rights: [], inner_shop_category: [], custom_property: [], long_pic: [], white_background_pic: [], cb_tax: {},
});

const RULE_TYPES = ['min', 'max', 'precision', 'max_length', 'min_length', 'max_input_num', 'reg_exp', 'array_min_length', 'array_max_length', 'must_equal', 'array_item_value_max_length'];
const NOT_EVALUATED_TYPES = ['expression', 'async_check', 'time_range'];
const MAX_ITEM_DEPTH = 6;

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const kindOf = (v) => {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    return typeof v === 'object' ? 'an object' : `a ${typeof v}`;
};

/** A short, single-line rendering of a value for a message (never the whole of a long one). */
export function shortValue(v, max = 60) {
    let text;
    if (v === undefined) return '(none)';
    try {
        text = JSON.stringify(v) ?? String(v); // a function or a symbol has no JSON text
    } catch {
        text = String(v);
    }
    return text.length > max ? `${text.slice(0, max)}…(${text.length} chars)` : text;
}

/** What a value is, without the value: null | none | text(n) | number | boolean | list(n) | object(k). */
export function valueKind(v) {
    if (v === undefined) return 'none';
    if (v === null) return 'null';
    if (Array.isArray(v)) return `list(${v.length})`;
    if (typeof v === 'string') return `text(${v.length})`;
    if (typeof v === 'object') return `object(${Object.keys(v).length})`;
    return typeof v;
}

/** Canonical JSON (object keys sorted) so two values that differ only in key order compare equal. */
export function canonical(v) {
    if (v === undefined) return 'undefined'; // none is not null: a value the platform did not send never equals one it sent as null
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (isPlainObject(v)) return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
}
export const sameValue = (a, b) => canonical(a) === canonical(b);

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

// ---------------------------------------------------------------------------------------------------------------------------------
// Ids and contexts

/** The page's `session_publish_id`: `<shop id><ms><2 random digits>` (module 68671 `u`). `random2` is two digits (tests inject it). */
export function newPublishId(shopId, now = Date.now(), random2 = String(Math.random()).slice(2, 4)) {
    return `${shopId}${now}${random2}`;
}

/** `aN`: what the page does to the context's `feature`: numbers become text, objects JSON text, everything else stays. */
export function stringifyFeature(feature) {
    return Object.fromEntries(Object.entries(feature).map(([k, v]) => {
        if (typeof v === 'number') return [k, String(v)];
        if (typeof v === 'object' && v !== null) return [k, JSON.stringify(v)];
        return [k, v];
    }));
}

/**
 * The context of a fresh create in one category, as the category picker's own call builds it for a NORMAL goods type (see the header for the code, and for the readings that
 * are still readings): `operation_type` is the picker's `select_normal` joined with the default `normal`, `image_smart_publish_info` the (empty) list of picture URLs as the
 * text the page's feature encoder makes of a list, `ability` empty.
 */
export function categoryContext(categoryId, publishId) {
    return {
        feature: stringifyFeature({ session_publish_id: publishId, image_smart_publish_info: [] }), category_id: String(categoryId), operation_type: 'select_normal,normal', ability: [],
    };
}

/**
 * The `model` the picker sends with its first fetch, while no form is loaded yet (`a.isSchemaInited() ? void 0 : { pic: { value: P }, title: { value: … || "" },
 * goods_category_appeal: { value: … || false } }`): nothing entered. The `pic` entry is the one place the code leaves open (an empty list, or undefined and then no `value` key
 * at all) — see the header.
 */
export function categoryModel() {
    return { pic: { value: [] }, title: { value: '' }, goods_category_appeal: { value: false } };
}

/** The context of a copy of one product (see the header). */
export function copyContext(copyId, publishId) {
    return { feature: stringifyFeature({ session_publish_id: publishId, fast_publish_type: 5, copy_product_id: copyId }), operation_type: 'fast_publish' };
}

/** The context of reading one product's form (the page's edit URL): `feature` first, as the page's context builder `C` makes it (main.72e835e5.js raw offset 176000). */
export function productContext(productId, publishId) {
    return { feature: stringifyFeature({ session_publish_id: publishId }), product_id: String(productId) };
}

/**
 * POST /product/tproduct/getSchema with { context } — or { context, model } when a model is given (the category route's first fetch) — the page's own request for a form; the
 * key order is the page's (`params: { ...g, context, model }`). This tool sends no write with it; whether the PLATFORM records a publish session for it (an auto-draft) is not
 * known (see the header), so it is a read as far as this tool goes, not a promise about what the platform stores.
 */
export function schemaRequest(site, context, model) {
    return buildRequest({ site, path: SCHEMA_PATH, method: 'POST', body: model === undefined ? { context } : { context, model }, bodyType: 'json' });
}

/** The shop id of the session, from the identity endpoint (`IDENTITY_SOURCES.fxg`): a read, kept in memory, never printed. */
export async function readShopId(t, site) {
    const src = IDENTITY_SOURCES.fxg;
    const json = await readJson(t, site, buildRequest({ site, path: src.path, query: src.query }), { what: 'the shop of this session' });
    const { ids } = src.read(json);
    if (typeof ids.shopId !== 'string') {
        throw schemaMismatch('the shop of this session', 'the answer carries no usable shop id (data.shopId)');
    }
    return ids.shopId;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The schema answer

function checkNodeFields(id, node, what, depth) {
    const at = `node "${String(id).slice(0, 60)}"`;
    const bool = (field) => {
        if (node[field] !== undefined && typeof node[field] !== 'boolean') throw schemaMismatch(what, `${at}: "${field}" is ${kindOf(node[field])}, not true/false`);
    };
    bool('required');
    bool('disabled');
    bool('available');
    if (node.label !== undefined && node.label !== null && typeof node.label !== 'string') throw schemaMismatch(what, `${at}: "label" is ${kindOf(node.label)}, not text`);
    if (node.error !== undefined && node.error !== null && typeof node.error !== 'string' && !(Array.isArray(node.error) && node.error.every((e) => typeof e === 'string'))) {
        throw schemaMismatch(what, `${at}: "error" is neither text nor a list of text`);
    }
    if (node.rules !== undefined && node.rules !== null) {
        if (!Array.isArray(node.rules) || node.rules.some((r) => !isPlainObject(r) || typeof r.type !== 'string')) throw schemaMismatch(what, `${at}: "rules" is not a list of objects with a text "type"`);
    }
    for (const field of ['items', 'columns', 'actions']) {
        if (node[field] !== undefined && node[field] !== null && (!Array.isArray(node[field]) || node[field].some((c) => !isPlainObject(c)))) {
            throw schemaMismatch(what, `${at}: "${field}" is not a list of objects`);
        }
    }
    if (depth < MAX_ITEM_DEPTH && Array.isArray(node.items)) {
        node.items.forEach((child, i) => checkNodeFields(`${id}/${child.id ?? i}`, child, what, depth + 1));
    }
}

/**
 * The schema of one getSchema answer, checked against the shape the page's code reads (see the header). The answer's JSON is kept as it is;
 * nothing is copied out of it that could be lost. `requested` is the context that was sent: when the answer carries none, the page keeps its own,
 * so `context` does too — for SENDING. `contextFromAnswer` says which it is; a context that was only asked for is never evidence that the platform served
 * that product's (or that category's) form, so nothing that decides "whose form is this" may read `context` without checking it (use `namedProduct`).
 * @returns {{ nodes: Map<string, object>, order: string[], actions: object[], context: object, contextFromAnswer: boolean, global: object|null, notification: any }}
 * @throws SCHEMA_MISMATCH when the answer has no `data.model` object, a node that is not an object, or a member of the wrong type
 */
export function parseSchema(json, what, { requested = {} } = {}) {
    const data = json?.data;
    if (!isPlainObject(data)) throw schemaMismatch(what, `"data" is ${kindOf(data)}, not an object`);
    if (!isPlainObject(data.model)) throw schemaMismatch(what, `"data.model" is ${kindOf(data.model)}, not an object`);
    const nodes = new Map();
    let notification = null;
    for (const [id, node] of Object.entries(data.model)) {
        if (id === '#notification') { notification = node; continue; }
        if (!isPlainObject(node)) throw schemaMismatch(what, `model node "${id.slice(0, 60)}" is ${kindOf(node)}, not an object`);
        checkNodeFields(id, node, what, 0);
        nodes.set(id, node);
    }
    if (nodes.size === 0) throw schemaMismatch(what, '"data.model" holds no field (a publish form without a field is not a form)');
    const actions = data.actions ?? [];
    if (!Array.isArray(actions) || actions.some((a) => !isPlainObject(a))) throw schemaMismatch(what, `"data.actions" is ${kindOf(data.actions)}, not a list of objects`);
    if (data.context !== undefined && data.context !== null && !isPlainObject(data.context)) throw schemaMismatch(what, `"data.context" is ${kindOf(data.context)}, not an object`);
    if (data.global !== undefined && data.global !== null && !isPlainObject(data.global)) throw schemaMismatch(what, `"data.global" is ${kindOf(data.global)}, not an object`);
    const contextFromAnswer = isPlainObject(data.context);
    return {
        nodes, order: [...nodes.keys()], actions, notification,
        context: contextFromAnswer ? data.context : clone(requested),
        contextFromAnswer,
        global: isPlainObject(data.global) ? data.global : null,
    };
}

/** One value that may name a product: digits as text (`id`), nothing (`id: null`), or something that cannot be compared (`unreadable`, and why). */
function productIdOf(v) {
    if (v === undefined || v === null || v === '') return { id: null, unreadable: null };
    if (typeof v === 'string') return /^[1-9]\d{0,31}$/.test(v) ? { id: v, unreadable: null } : { id: null, unreadable: 'text that is not an id' };
    if (typeof v === 'number') return Number.isSafeInteger(v) && v > 0 ? { id: String(v), unreadable: null } : { id: null, unreadable: 'a number that cannot be read exactly' };
    return { id: null, unreadable: kindOf(v) };
}

/**
 * Which product the ANSWER says this form is the form of — from what the answer carries and nothing else: `data.context.product_id` (only when the answer had a context, see
 * `contextFromAnswer`) and the form's own `product_id` node (the node the page reads to tell an edit from a create, 50445 raw offsets 27675 / 28614). Never from the context
 * that was asked for: that is what parseSchema falls back to for sending.
 * @returns {{ id: string|null, by: 'both'|'context'|'node'|null, conflict: string|null, unreadable: string|null }}
 *   `id` the product it names (null: it names none, or two different ones, or one that cannot be read exactly — see `conflict` / `unreadable`); `by` says where: both the answer's
 *   context and the form's product_id node (they agree), the context alone (the platform may simply be echoing the context it was asked for — the weakest naming), or the node alone
 */
export function namedProduct(schema) {
    const fromContext = schema.contextFromAnswer ? productIdOf(schema.context.product_id) : { id: null, unreadable: null };
    const node = schema.nodes.get('product_id');
    const fromNode = node !== undefined && Object.hasOwn(node, 'value') ? productIdOf(node.value) : { id: null, unreadable: null };
    const unreadable = fromContext.unreadable ?? fromNode.unreadable;
    if (fromContext.id !== null && fromNode.id !== null && fromContext.id !== fromNode.id) {
        return { id: null, by: null, conflict: 'the answer names two different products (its context and its product_id node)', unreadable };
    }
    if (fromContext.id !== null && fromNode.id !== null) return { id: fromContext.id, by: 'both', conflict: null, unreadable };
    if (fromContext.id !== null) return { id: fromContext.id, by: 'context', conflict: null, unreadable };
    if (fromNode.id !== null) return { id: fromNode.id, by: 'node', conflict: null, unreadable };
    return { id: null, by: null, conflict: null, unreadable };
}

/**
 * Where, inside `value`, there is a number JSON.parse cannot have kept exactly: a whole number above 2^53 (already rounded, so it would go back as another number), or one that
 * is not finite (`1e999` parses to Infinity and serialises as null). The page reports the same case (`goods_ajax_num_overflow`, main.72e835e5.js raw offset 147300:
 * `Number.isInteger(n) && !Number.isSafeInteger(n)`). Paths only, never values; at most `limit` of them.
 * @returns {string[]}
 */
export function findUnsafeNumbers(value, base = '', limit = 20) {
    const out = [];
    const walk = (v, path, depth) => {
        if (out.length >= limit) return;
        if (typeof v === 'number') {
            if (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v))) out.push(path === '' ? '(value)' : path);
        } else if (depth > 60) {
            if (v !== null && typeof v === 'object') out.push(`${path} (nested too deeply to check)`);
        } else if (Array.isArray(v)) {
            v.forEach((e, i) => walk(e, `${path}[${i}]`, depth + 1));
        } else if (v !== null && typeof v === 'object') {
            for (const k of Object.keys(v)) walk(v[k], path === '' ? k : `${path}.${k}`, depth + 1);
        }
    };
    walk(value, base, 0);
    return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Values

/** `U()`'s test (main.72e835e5.js raw offset 220106): a node whose `items` all have an id and whose value is a plain object (or absent) holds a MAP of its children. */
const isMapWithItems = (node) => Array.isArray(node.items) && node.items.length > 0 && node.items.every((c) => typeof c.id === 'string' && c.id !== '')
    && (node.value === undefined || node.value === null || isPlainObject(node.value));

/**
 * A node's value as the page's form holds it after the schema was loaded: the node's own `value`; the page's start value when the node has none
 * (CLIENT_DEFAULTS); and, for a node that holds a map of children, each child's own `value` for a key the map does not have yet (a child never
 * overrides a value the parent already carries — conservative on purpose).
 */
export function effectiveValue(node, id = null, depth = 0) {
    let value;
    if (Object.hasOwn(node, 'value')) value = clone(node.value);
    else if (id !== null && Object.hasOwn(CLIENT_DEFAULTS, id)) value = clone(CLIENT_DEFAULTS[id]);
    if (depth < MAX_ITEM_DEPTH && isMapWithItems(node)) {
        for (const child of node.items) {
            const childValue = effectiveValue(child, null, depth + 1);
            if (childValue === undefined) continue;
            if (value === undefined || value === null) value = {};
            if (!Object.hasOwn(value, child.id)) {
                Object.defineProperty(value, child.id, { value: childValue, writable: true, enumerable: true, configurable: true });
            }
        }
    }
    return value;
}

/** Every node's effective value: Map(id → value). */
export function initialValues(schema) {
    return new Map(schema.order.map((id) => [id, effectiveValue(schema.nodes.get(id), id)]));
}

/**
 * Put the operator's values into the form. `values` is changed in place (Map id → value). A path names a node (its whole value) or something
 * inside its value: an object member (created only as the LAST segment) or a list element (which must exist). A node the form does not have, a
 * node the platform hides (`available: false`) or shows disabled, a path through something that is not there, a list index out of range:
 * each is a problem, and that entry is not applied.
 * @returns {{ problems: string[], changed: string[] }} `changed` lists the node ids that were changed
 */
export function applySets(schema, values, sets) {
    const problems = [];
    const changed = new Set();
    for (const s of sets) {
        const [head, ...rest] = s.segments;
        const node = schema.nodes.get(head);
        if (node === undefined) { problems.push(`"${s.path}": the form has no node "${head}"`); continue; }
        if (node.available === false) { problems.push(`"${s.path}": the platform hides node "${head}" in this form (available: false)`); continue; }
        if (node.disabled === true) { problems.push(`"${s.path}": the platform shows node "${head}" disabled in this form`); continue; }
        if (rest.length === 0) {
            values.set(head, clone(s.value));
            changed.add(head);
            continue;
        }
        let container = values.get(head);
        let failed = null;
        for (let i = 0; i < rest.length; i += 1) {
            const seg = rest[i];
            const last = i === rest.length - 1;
            if (Array.isArray(container)) {
                const index = typeof seg === 'number' ? seg : (/^\d{1,9}$/.test(seg) ? Number(seg) : -1);
                if (index < 0 || index >= container.length) { failed = `"${s.path}": list element ${String(seg)} is out of range (the list has ${container.length})`; break; }
                if (last) container[index] = clone(s.value);
                else container = container[index];
            } else if (isPlainObject(container)) {
                const key = String(seg);
                if (last) {
                    Object.defineProperty(container, key, { value: clone(s.value), writable: true, enumerable: true, configurable: true });
                } else if (!Object.hasOwn(container, key)) {
                    failed = `"${s.path}": there is no member "${key}" to go through`;
                    break;
                } else {
                    container = container[key];
                }
            } else {
                failed = `"${s.path}": the value of "${head}" (${valueKind(container)}) has nothing to go into`;
                break;
            }
            if (!last && container !== null && typeof container !== 'object') { failed = `"${s.path}": cannot go through ${valueKind(container)}`; break; }
        }
        if (failed !== null) problems.push(failed); else changed.add(head);
    }
    return { problems, changed: [...changed] };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Rules of the form (the page's validators, main.72e835e5.js raw offsets 242775-251560)

const HAN = (() => {
    try { return new RegExp('\\p{sc=Han}', 'gu'); } catch { return /[㐀-䶿一-鿿豈-﫿]/g; }
})();
/** `tp`: the page's length with every Han character counted as two (raw offset 259008). */
export const hanLength = (text) => (text ? String(text).replace(HAN, 'xx').length : 0);

const hasValue = (v) => ![undefined, null, ''].includes(v); // eG
const precisionOk = (value, digits) => (digits < 1 ? /^-?\d+$/.test(value) : new RegExp(`^-?\\d+(\\.\\d{1,${digits}})?$`).test(value)); // eW
const getPath = (obj, path) => String(path).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);

/** The required rule (`eQ`): the value must be present — not null, not '', not an empty list. */
export const isEmptyRequired = (v) => !(v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0));

/**
 * One rule against one value, as the page's validator reads it.
 * @returns {{ status: 'ok'|'violated'|'skipped', type: string, message?: string, why?: string }}
 */
export function evaluateRule(rule, value, { required = false } = {}) {
    const type = rule.type;
    const extra = isPlainObject(rule.extra) ? rule.extra : {};
    const say = (fallback) => (typeof rule.message === 'string' && rule.message.trim() !== '' ? rule.message : fallback);
    const violated = (fallback) => ({ status: 'violated', type, message: say(fallback) });
    const skipped = (why) => ({ status: 'skipped', type, why });
    const ok = { status: 'ok', type };
    if (extra.no_validate === true) return skipped('the platform marks this rule no_validate');
    if (typeof extra.no_validate === 'string' && extra.no_validate !== '') return skipped('no_validate is an expression (not evaluated here)');
    if (NOT_EVALUATED_TYPES.includes(type)) return skipped(`a ${type} rule needs the page's expression engine or the platform (not evaluated here)`);
    if (!RULE_TYPES.includes(type)) return skipped('a rule type the page does not evaluate either');
    if (rule.calc_value !== undefined && rule.calc_value !== null && rule.calc_value !== '' && ['min', 'max', 'precision', 'max_length', 'min_length', 'reg_exp'].includes(type)) {
        return skipped('the value the rule checks is computed by an expression (calc_value; not evaluated here)');
    }
    const limit = rule.value;
    try {
        switch (type) {
            case 'min':
                if (hasValue(value) && (extra.open_interval === true ? Number(value) <= limit : Number(value) < limit)) return violated(`must not be ${extra.open_interval === true ? 'at or below' : 'below'} ${String(limit)}`);
                return ok;
            case 'max':
                if (hasValue(value) && (extra.open_interval === true ? Number(value) >= limit : Number(value) > limit)) return violated(`must not be ${extra.open_interval === true ? 'at or above' : 'above'} ${String(limit)}`);
                return ok;
            case 'precision':
                if (typeof limit !== 'number' || !Number.isFinite(limit)) return skipped('the rule value is not a number');
                if (hasValue(value) && !precisionOk(value, limit)) return violated(limit < 1 ? 'must be a whole number' : `at most ${limit} decimal places`);
                return ok;
            case 'max_length':
                if (extra.chinese_word) {
                    if (hanLength(`${value ?? ''}`) > limit) return violated(`at most ${limit} characters (a Han character counts as two)`);
                } else if (value?.length > limit) {
                    return violated(`at most ${limit} characters`);
                }
                return ok;
            case 'min_length':
                if (value || !extra.validate_with_value) {
                    if (extra.chinese_word) {
                        if (hanLength(`${value ?? ''}`) < limit) return violated(`at least ${limit} characters (a Han character counts as two)`);
                    } else if ((value?.length ?? 0) < limit) {
                        return violated(`at least ${limit} characters`);
                    }
                }
                return ok;
            case 'max_input_num':
                if (Array.isArray(value) && value.length > limit) return violated(`at most ${limit} entries`);
                return ok;
            case 'reg_exp':
                if (!value) return ok;
                if (typeof value === 'string' && new RegExp(limit).test(value)) return ok;
                return violated('does not match the required pattern');
            case 'array_min_length':
                if ((value && value.length >= limit) || (required && (!value || !value.length))) return ok;
                return violated(`at least ${limit} entries`);
            case 'array_max_length':
                if (value && value.length > limit) return violated(`at most ${limit} entries`);
                return ok;
            case 'must_equal':
                return value !== limit ? violated(`must equal ${shortValue(limit)}`) : ok;
            case 'array_item_value_max_length':
                if (!Array.isArray(value)) return ok;
                if (value.some((item) => {
                    const one = extra.path ? getPath(item, extra.path) : item;
                    return typeof one === 'string' && (extra.chinese_word ? hanLength(one) > limit : one.length > limit);
                })) return violated(`each entry at most ${limit} characters`);
                return ok;
            default:
                return skipped('unknown');
        }
    } catch {
        // The page runs its validators inside a guard that treats an exception as "valid" (main.72e835e5.js raw offset 250085): so does this.
        return skipped('the rule could not be evaluated (an unusable pattern or value)');
    }
}

/** The head of a `$model.<head>…` expression the schema's actions use, or null. */
const headOf = (expr) => {
    const m = typeof expr === 'string' ? /\$model\.([^.\[\s)&|,]+)/.exec(expr) : null;
    return m === null ? null : m[1];
};

/**
 * What the platform's actions say about each field: which actions run when it changes (`depends`), which can change it (`targets`), the
 * ones that fetch a new schema (`refetch`) and the ones that run when the form loads (`init`). Read from the schema's own `actions`; none is run.
 */
export function actionIndex(schema) {
    const depends = new Map();
    const targets = new Map();
    const refetch = [];
    const init = [];
    const add = (map, head, action) => {
        if (head === null) return;
        if (!map.has(head)) map.set(head, []);
        map.get(head).push(action);
    };
    for (const action of schema.actions) {
        const content = isPlainObject(action.content) ? action.content : {};
        const info = { id: action.id ?? null, type: typeof action.type === 'string' ? action.type : null };
        for (const dep of Array.isArray(content.dependencies) ? content.dependencies : []) add(depends, headOf(dep), info);
        if (action.type === 'js_handler') add(targets, headOf(content.target), info);
        if (action.type === 'js_condition') for (const c of Array.isArray(content.conditions) ? content.conditions : []) add(targets, headOf(c?.target), info);
        if (action.type === 'refetch' || action.type === 'async_refetch') refetch.push(info);
        if (content.init === true) init.push(info);
    }
    return { depends, targets, refetch, init };
}

/** Whether two paths (segment lists) name the same place, or one lies inside the other. */
const overlaps = (a, b) => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i += 1) if (String(a[i]) !== String(b[i])) return false;
    return true;
};

const LIST_ITEM_WHY = 'a rule on a child of a list value that items describe (array-with-items): the form library\'s node model decides where it applies (not evaluated here)';
/** Findings on cells nobody set that are listed one by one; beyond this many they are counted. */
const MAX_QUIET_CELL_FINDINGS = 100;

/**
 * The page's checks over the form as it will be sent: required nodes that are empty, and every rule of every available node — of the children of a node that holds a map of them,
 * and of the COLUMNS of a table value (`columns[].rules`, `columns[].required`, applied to that column of every row). A violation on a node the operator CHANGED is a blocker
 * (the operator's own input breaks the platform's rule); a violation on a node nobody changed is a warning (the value is what the platform gave, and the platform decides).
 * For a table cell the operator's own is the finer test: a cell blocks only when one of `sets` names it, something inside it, or something it lies inside — a row the
 * operator did not touch never blocks an edit of another row (without `sets`, a cell blocks when its node is in `changed`). A required node an action can change (an action
 * targets it) is a warning too: the page may have hidden it or filled it. Rules that cannot be evaluated here — including the rules on the children of a list value described by
 * items — are listed in `skipped`, never counted as passed and never counted in `checked`.
 * @param {object} schema
 * @param {Map<string, any>} values
 * @param {{ changed?: string[], sets?: { segments: (string|number)[] }[] }} [opts] `changed`: node ids the operator changed; `sets`: the operator's sets (paths)
 * @returns {{ issues: {node: string, kind: 'required'|'rule', rule: string|null, blocking: boolean, message: string}[], blockers: string[],
 *             warnings: string[], skipped: {node: string, type: string, why: string}[], checked: number }}
 *   `issues` is the structured list; `blockers` / `warnings` are its blocking / non-blocking members as one line of text each. `checked` counts the rules and required
 *   checks that were really evaluated (a rule that was skipped is not one).
 */
export function checkForm(schema, values, { changed = [], sets = [] } = {}) {
    const issues = [];
    const skipped = [];
    const skippedSeen = new Set();
    const changedSet = new Set(changed);
    const index = actionIndex(schema);
    let checked = 0;
    let quiet = 0;
    let quietMore = 0;
    const setBy = (segments, head) => (sets.length > 0 ? sets.some((s) => overlaps(s.segments, segments)) : changedSet.has(head));
    const record = (issue, { cell = false } = {}) => {
        if (cell && !issue.blocking) {
            quiet += 1;
            if (quiet > MAX_QUIET_CELL_FINDINGS) { quietMore += 1; return; }
        }
        issues.push(issue);
    };
    const skip = (entry, once = null) => {
        if (once !== null) {
            const key = `${once}|${entry.type}|${entry.why}`;
            if (skippedSeen.has(key)) return;
            skippedSeen.add(key);
        }
        skipped.push(entry);
    };
    const ruleLoop = (rules, value, { required, where, path, hard, cell = false, once = null }) => {
        for (const rule of rules) {
            const r = evaluateRule(rule, value, { required });
            if (r.status === 'skipped') { skip({ node: once ?? path, type: r.type, why: r.why }, once); continue; }
            checked += 1;
            if (r.status === 'violated') {
                record({
                    node: path, kind: 'rule', rule: r.type, blocking: hard,
                    message: `${where}: rule ${r.type} — ${r.message}${hard ? '' : ' (the value is the platform\'s own; the platform decides)'}`,
                }, { cell });
            }
        }
    };
    const visitColumns = (node, rows, path, head) => {
        for (const col of node.columns) {
            if (!isPlainObject(col) || typeof col.key !== 'string' || col.available === false) continue;
            const rules = Array.isArray(col.rules) ? col.rules.filter(isPlainObject) : [];
            if (rules.length === 0 && col.required !== true) continue;
            const colLabel = typeof col.label === 'string' && col.label !== '' ? ` (${col.label})` : '';
            rows.forEach((row, i) => {
                if (!isPlainObject(row)) return;
                const cell = Object.hasOwn(row, col.key) ? row[col.key] : undefined;
                const cellPath = `${path}[${i}].${col.key}`;
                const where = `${cellPath}${colLabel}`;
                const hard = setBy([head, i, col.key], head);
                if (col.required === true) {
                    checked += 1;
                    if (isEmptyRequired(cell)) record({ node: cellPath, kind: 'required', rule: null, blocking: hard, message: `${where}: required, but it is empty` }, { cell: true });
                }
                ruleLoop(rules, cell, { required: col.required === true, where, path: cellPath, hard, cell: true, once: `${path}[*].${col.key}` });
            });
        }
    };
    const visit = (id, node, value, path, head, depth) => {
        if (node.available === false) return;
        const label = typeof node.label === 'string' && node.label !== '' ? ` (${node.label})` : '';
        const where = `${path}${label}`;
        const hard = changedSet.has(head);
        if (node.required === true) {
            checked += 1;
            if (isEmptyRequired(value)) {
                const acted = index.targets.has(head);
                record({
                    node: path, kind: 'required', rule: null, blocking: !acted,
                    message: `${where}: required, but it is empty${acted ? ' — an action of the form can change this node, so the platform may fill it or hide it' : ''}`,
                });
            }
        }
        ruleLoop(Array.isArray(node.rules) ? node.rules : [], value, { required: node.required === true, where, path, hard });
        if (depth < MAX_ITEM_DEPTH && isMapWithItems(node) && isPlainObject(value)) {
            for (const child of node.items) visit(child.id, child, value[child.id], `${path}.${child.id}`, head, depth + 1);
        } else if (Array.isArray(node.items) && node.items.length > 0 && Array.isArray(value)) {
            // the children of a list value that items describe: where their rules apply is the form library's business, so they are listed, not judged
            for (const item of node.items) {
                if (!isPlainObject(item) || item.available === false) continue;
                const at = `${path}.${item.id ?? '?'}`;
                for (const r of Array.isArray(item.rules) ? item.rules : []) skip({ node: at, type: r.type, why: LIST_ITEM_WHY });
                if (item.required === true) skip({ node: at, type: 'required', why: LIST_ITEM_WHY });
            }
        }
        if (Array.isArray(node.columns) && Array.isArray(value)) visitColumns(node, value, path, head);
    };
    for (const id of schema.order) visit(id, schema.nodes.get(id), values.get(id), id, id, 0);
    if (quietMore > 0) {
        issues.push({ node: '(table cells)', kind: 'rule', rule: null, blocking: false, message: `… and ${quietMore} more finding(s) on table cells nobody set (only the first ${MAX_QUIET_CELL_FINDINGS} are listed)` });
    }
    return {
        issues, blockers: issues.filter((i) => i.blocking).map((i) => i.message), warnings: issues.filter((i) => !i.blocking).map((i) => i.message), skipped, checked,
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// What the page sends

/** `title_struct` is the one node the goods store configures as `array_as_map` (raw offset 34852): its list value goes back in the order of its `items`, without the items the platform hides. */
function reverseArrayAsMap(node, value) {
    if (!Array.isArray(value) || !Array.isArray(node.items)) return value;
    if (!value.every((e) => isPlainObject(e) && typeof e.id === 'string')) return value;
    const byId = new Map(value.map((e) => [e.id, e]));
    return node.items.filter((it) => typeof it.id === 'string' && it.available !== false && byId.has(it.id)).map((it) => byId.get(it.id));
}

/**
 * One node's value as the page's `getFormToModel` (`ew`, main.72e835e5.js raw offset 228340) sends it, from the value the form holds:
 *   - a table value loses the keys of the columns the platform marks `available: false`;
 *   - a value that is a MAP of children (`isMapWithItems`) keeps only the members that have an available child node — `Object.keys(i).forEach(e => W(o.node(e)) || delete i[e])`:
 *     a member no item names, or one whose item is `available: false`, is dropped (and named in `dropped`, as `<node>.<member>`, when a list is given);
 *   - `title_struct` goes back as a list in the order of its items.
 * The value that is given is never modified; what comes back may be that very value (when nothing had to be dropped), so a caller must not modify it either.
 */
export function submitNodeValue(node, id, value, dropped = null) {
    let out = value;
    if (Array.isArray(node.columns) && Array.isArray(out)) {
        const hidden = node.columns.filter((c) => c.available === false).map((c) => c.key);
        if (hidden.length) out = out.map((row) => (isPlainObject(row) ? Object.fromEntries(Object.entries(row).filter(([k]) => !hidden.includes(k))) : row));
    }
    if (isMapWithItems(node) && isPlainObject(out)) {
        const shown = new Set(node.items.filter((c) => c.available !== false).map((c) => c.id));
        const kept = {};
        for (const [k, v] of Object.entries(out)) {
            if (shown.has(k)) Object.defineProperty(kept, k, { value: v, writable: true, enumerable: true, configurable: true });
            else if (dropped !== null) dropped.push(`${id}.${k}`);
        }
        out = kept;
    }
    if (id === 'title_struct') out = reverseArrayAsMap(node, out);
    return out;
}

/**
 * The `model` of a submit (`getFormToModel` / `ew`, main.72e835e5.js raw offset 228340): { [id]: { value } } for every node the schema served that is
 * available, each value as `submitNodeValue` gives it. A node whose value is unknown is sent as {} (JSON drops an undefined value, as the page's `{value: undefined}`
 * is dropped). `opts.dropped` (a list) receives what was dropped from a map value. Not modelled: the page's array-as-map extras for any node but title_struct.
 */
export function submitModel(schema, values, { dropped = null } = {}) {
    const model = {};
    for (const id of schema.order) {
        const node = schema.nodes.get(id);
        if (node.available === false) continue;
        Object.defineProperty(model, id, { value: { value: submitNodeValue(node, id, values.get(id), dropped) }, writable: true, enumerable: true, configurable: true });
    }
    return model;
}

/**
 * The body of the create request (see the header, point 3), from the schema, the operator's values, the mode and the signature.
 * `requestExtra` is create-signature.mjs's `extra` object; undefined leaves the field out (the operator did not ask for the page's request_extra: see `--with-request-extra`).
 * `model` is a submitModel result the caller already made (undefined: it is made here).
 */
export function createBody({ schema, values, checkStatus, requestExtra, model = undefined }) {
    const context = schema.context;
    const { gray_components: _gray, ...contextWithoutGray } = context;
    const promotion = values.get('promotion_plan_info');
    const session = values.get('session');
    return {
        schema: { model: model ?? submitModel(schema, values), context },
        category_id: context.category_id,
        context: contextWithoutGray,
        pass_through_extra: {},
        ...(requestExtra !== undefined ? { request_extra: requestExtra } : {}),
        ...(promotion !== undefined ? { promotion_plan_info: promotion } : {}),
        check_status: checkStatus,
        session: session || {},
        ...BODY_DEFAULTS,
    };
}

/**
 * The body of the edit request: the create body with `product_id` in front (the page's `Object.assign({product_id, schema}, {category_id, context}, …)`,
 * 50445.5912e03a.js raw offset 8821). Everything else is the same, so the same pieces are reused.
 */
export function editBody({ productId, schema, values, checkStatus, requestExtra, model = undefined }) {
    return { product_id: productId, ...createBody({ schema, values, checkStatus, requestExtra, model }) };
}

/** POST /product/tproduct/editWithSchema?check_status=<n>&appid=1&_bid=ffa_goods with the JSON body. */
export function editRequest(site, { checkStatus, body }) {
    return buildRequest({ site, path: EDIT_PATH, method: 'POST', query: { check_status: String(checkStatus), ...QUERY_DEFAULTS }, body, bodyType: 'json' });
}

/** POST /product/tproduct/addWithSchema?check_status=<n>&appid=1&_bid=ffa_goods with the JSON body. */
export function createRequest(site, { checkStatus, body }) {
    return buildRequest({ site, path: CREATE_PATH, method: 'POST', query: { check_status: String(checkStatus), ...QUERY_DEFAULTS }, body, bodyType: 'json' });
}

/**
 * The body as the run prints it in the result (`create.requestBody` / `edit.requestBody`): EXACTLY the body that is built, except for what must not be printed — the signature's
 * value (`request_extra`; it encodes the shop id), the values of the form's `session` (a token of the publish session: a string there is replaced by its length), and the
 * shop id wherever it stands: inside a text (the page's publish id is `<shop id><ms><2 digits>`), in a key, or as a NUMBER of its own (a served value or a context member that
 * equals the shop id is shown as the text `<shop id>`). Nothing else is changed: in particular the ids, prices, texts and picture
 * identifiers of the form are shown as they are sent — the shared `request` field of a write result masks every run of six or more digits, so it cannot show a form.
 * `shopId` is the logged-in shop's id (digits) or null when it is not known.
 */
export function exactBody(body, { shopId = null } = {}) {
    const shop = typeof shopId === 'string' && /^\d{6,}$/.test(shopId) ? shopId : null;
    const hideText = (v) => `<text: ${v.length} chars>`;
    const walk = (v, inSession) => {
        if (typeof v === 'number') return shop !== null && String(v) === shop ? '<shop id>' : v;
        if (typeof v === 'string') return inSession ? hideText(v) : (shop === null ? v : v.split(shop).join('<shop id>'));
        if (Array.isArray(v)) return v.map((x) => walk(x, inSession));
        if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [shop === null ? k : k.split(shop).join('<shop id>'), walk(x, inSession)]));
        return v;
    };
    const out = walk(body, false);
    if (isPlainObject(body.request_extra)) {
        out.request_extra = Object.fromEntries(Object.entries(body.request_extra).map(([k, v]) => [k, typeof v === 'string' ? `<signature: ${v.length} chars>` : walk(v, false)]));
    }
    if (body.session !== undefined) out.session = walk(body.session, true);
    const model = body.schema?.model;
    if (isPlainObject(model) && Object.hasOwn(model, 'session') && isPlainObject(out.schema?.model)) out.schema.model.session = walk(model.session, true);
    return out;
}

/**
 * What the shared `request` field of a write result carries for the body: an outline. That field masks every run of six or more digits (it was made for plans, units and
 * stocks), which would print a form with its ids and picture identifiers unreadable and a request that is not the one that is sent; the exact body is `requestBody` in the
 * command's own block.
 */
export function bodyOutline(body, where) {
    if (body === null || body === undefined) return undefined;
    const text = JSON.stringify(body);
    return { outline: true, exactBodyIn: where, keys: Object.keys(body), nodes: isPlainObject(body.schema?.model) ? Object.keys(body.schema.model) : [], bytes: text === undefined ? 0 : Buffer.byteLength(text) };
}

/** The same body with only the signature's value replaced by its length (see `exactBody` for what a result prints). */
export function describeBody(body) {
    if (!isPlainObject(body.request_extra)) return body;
    const extra = Object.fromEntries(Object.entries(body.request_extra).map(([k, v]) => [k, typeof v === 'string' ? `<signature: ${v.length} chars>` : v]));
    return { ...body, request_extra: extra };
}

/** The product id of a create answer's `data`: a string of digits, or null when there is none (missing, 0, '0', empty) — a number above 2^53 is an error. */
export function createdProductId(data) {
    const raw = data?.product_id;
    if (raw === undefined || raw === null || raw === '' || raw === 0 || raw === '0') return null;
    if (typeof raw === 'number') {
        if (!Number.isSafeInteger(raw) || raw < 0) throw new DyError('ID_PRECISION_LOST', 'the platform sent the new product id as a number too large to be read exactly');
        return String(raw);
    }
    if (typeof raw === 'string' && /^[1-9]\d{0,31}$/.test(raw)) return raw;
    throw new DyError('SCHEMA_MISMATCH', 'the create answer\'s product_id is not an id (digits)');
}

// ---------------------------------------------------------------------------------------------------------------------------------
// What a write must not have moved

const SET_MARK = '\u0000set';
/** What a watched node reads as when the re-read form no longer sends it. */
export const NODE_GONE = '(not in the re-read form)';
/** The name of a node's watch field in the write plan (`watched`, `watchFields`, `expectFields`) and on a read-back row. */
export const watchField = (id) => `node:${id}`;

/** A copy of `value` with the place `segments` names replaced by a marker; when the place is not there the copy is returned as it is. */
function maskAt(value, segments) {
    const root = { v: clone(value) };
    let container = root;
    let key = 'v';
    for (const seg of segments) {
        const here = container[key];
        if (Array.isArray(here)) {
            const i = typeof seg === 'number' ? seg : Number(seg);
            if (!Number.isInteger(i) || i < 0 || i >= here.length) return root.v;
            container = here;
            key = i;
        } else if (isPlainObject(here) && Object.hasOwn(here, String(seg))) {
            container = here;
            key = String(seg);
        } else {
            return root.v;
        }
    }
    container[key] = SET_MARK;
    return root.v;
}

/**
 * What one node's SUBMITTED value (as `submitNodeValue` gives it) is, without saying it: its kind and a short digest of its canonical JSON — with the places the operator set
 * masked, so the rest of a node the operator changed in part (one SKU row of two) is compared too. null when the node is not sent, or the operator replaced the whole of it
 * (its value is then the expectation, checked as such).
 */
function watchText(schema, id, values, sets) {
    const node = schema.nodes.get(id);
    if (node === undefined || node.available === false) return null;
    const own = sets.filter((s) => s.segments[0] === id);
    if (own.some((s) => s.segments.length === 1)) return null;
    let value = clone(values.get(id));
    for (const s of own) value = maskAt(value, s.segments.slice(1));
    value = submitNodeValue(node, id, value);
    return `${valueKind(value)}#${createHash('sha256').update(canonical(value)).digest('hex').slice(0, 10)}`;
}

/** Whether an action's effect object (`fulfill` / `otherwise`) sets the node's VALUE: the page splits an effect into the node's state (label, required, value, disabled, placeholder, available) and its extra, and only `value` is a value (main.72e835e5.js `ea`, raw offset 4906 - 4915; `resolveJSHandlerAction` / `resolveJSConditionAction`, 5200 - 5580). */
const setsValue = (effect) => isPlainObject(effect) && Object.hasOwn(effect, 'value');

/**
 * The node ids whose VALUE the platform's own action rules can change when one of `heads` changes: the targets of the js_handler actions that depend on them and whose `fulfill` /
 * `otherwise` sets `value`, and the targets of the js_condition conditions whose `fulfill` sets `value`. An action that only changes a node's state (`available`, `disabled`,
 * `required`, `label`, `placeholder`) or its extra cannot move its value, so its target is not expected to move: a value that does move there is a side effect like any other.
 */
export function actionTargetsFor(schema, heads) {
    const wanted = new Set(heads);
    const out = new Set();
    for (const action of schema.actions) {
        const content = isPlainObject(action.content) ? action.content : {};
        if (!(Array.isArray(content.dependencies) ? content.dependencies : []).some((d) => wanted.has(headOf(d)))) continue;
        if (action.type === 'js_handler' && (setsValue(content.fulfill) || setsValue(content.otherwise))) out.add(headOf(content.target));
        if (action.type === 'js_condition') for (const c of Array.isArray(content.conditions) ? content.conditions : []) if (setsValue(c?.fulfill)) out.add(headOf(c?.target));
    }
    out.delete(null);
    return [...out];
}

/**
 * What a write is checked against at read-back besides the values it set. Every node the request sends — except the places the operator set — must read the same
 * afterwards: a node that moved is reported by the base as CHANGED_WITH_SIDE_EFFECT (`watchFields`). The nodes the form's own action rules can change because of what was set,
 * and the ones the caller names (`expect`), are EXPECTED to move: reported, never a side effect (`expectFields`). `values` are the form's values with the operator's sets
 * applied. The texts are kinds and digests, never values.
 * @returns {{ watched: Record<string, string>, watchFields: string[], expectFields: string[] }}
 */
export function buildWatch(schema, values, sets, { changed = [], expect = [] } = {}) {
    const watched = {};
    for (const id of schema.order) {
        const text = watchText(schema, id, values, sets);
        if (text !== null) watched[watchField(id)] = text;
    }
    const expected = new Set([...actionTargetsFor(schema, changed), ...expect].map(watchField));
    const fields = Object.keys(watched);
    return { watched, watchFields: fields.filter((f) => !expected.has(f)), expectFields: fields.filter((f) => expected.has(f)) };
}

/** The same texts from a form that was read back: one per field of the plan (a node the re-read form does not send reads as NODE_GONE). */
export function watchReadBack(schema, values, sets, fields) {
    return Object.fromEntries(fields.map((f) => [f, watchText(schema, f.slice('node:'.length), values, sets) ?? NODE_GONE]));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Summaries

/** One line per node for `fxg product-schema`: what a node is, without its value. */
export function nodeRow(id, node, values, index) {
    const value = values.get(id);
    const rules = Array.isArray(node.rules) ? node.rules : [];
    return {
        id,
        label: typeof node.label === 'string' ? node.label : null,
        required: node.required === true,
        available: node.available !== false,
        disabled: node.disabled === true,
        value: valueKind(value),
        rules: rules.map((r) => r.type),
        children: Array.isArray(node.items) ? node.items.length : 0,
        columns: Array.isArray(node.columns) ? node.columns.length : 0,
        dependents: (index.depends.get(id) ?? []).length,
        targetedByActions: (index.targets.get(id) ?? []).length,
        platformError: (() => {
            if (typeof node.error === 'string') return node.error !== '' ? node.error : null;
            if (Array.isArray(node.error) && node.error.length > 0) return node.error[0];
            return null;
        })(),
    };
}

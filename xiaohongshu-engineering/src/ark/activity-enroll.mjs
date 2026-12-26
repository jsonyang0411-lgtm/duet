// 活动报名 (the enrolment itself): the request of `batch_create_campaign_items` for ONE SKU or item, and the judgement of everything the page checks before it sends it. Pure — no
// browser, no network; the command (src/commands/activity-enroll.mjs) does the reads and hands the answers to these functions.
//
// What an enrolment is: the seller commits, to the platform, a price and a stock for an object in a sub-activity (the seller gives the discount; once the row is 活动中 the buyer pays
// that price), and — for sub-activities with `lock_stock` — locks stock for it. Page code (activityark async/5696, module 30449):
//
//   picker, direct submit (no editable column in the form)      handleSubmit @44625:
//     POST long_task/task/submit {taskName: "batch_create_campaign_items", moduleName: "campaign", input: {extra: {activityId, subActivityId, excelType, dataType: 2,
//          dataList: [{skuId | itemId}]}}, subsystemAlias: "ark"}                                     (transform:true → snake_case on the wire)
//   price form (one editable column)                             PriceSetting `X(rows)` @137040:
//     the same task with dataList rows {activityPrice, activityStock?, formValue: JSON.stringify({…the other editable fields, <primary>: id}), <skuId | itemId>: id}
//
// excelType is 2 when the form's primary key is item_id and 1 otherwise; dataType 2 is the inline list (1 is an uploaded spreadsheet, 3 is the whole shop at a price the platform
// chooses — neither is built). The page also sends `page_source` (a tracking text from the URL's query) and, for the 买贵必赔 same-origin-shop confirm only, `auto_submit: true`; this
// tool sends neither, and the write guard refuses a body that carries auto_submit.
//
// The price rules are the page's `validateCreatedActivityPrice` (activityark async/5696 `ro` @70600) and the form's own bounds (`validateCurrency`, `minimum`, `maximum`):
//   * required (报名价不可为空); at most 2 decimals (报名价仅支持两位小数); within [minimum, maximum] of the field (数值应大于…，且小于…);
//   * the SKU's 价格准入门槛 (`activity_validate_price` of `GET campaign/product_sku`) when it has one: price ≤ it (报名价需小于等于价格准入门槛); otherwise price ≤ the SKU's own price
//     (报名价不可大于商品原价);
//   * the platform's per-SKU price requirement (`GET sub_activity/{id}/sku/{sku}/price_requirement`): each comparison in 元 (comparePrice is 分), AND / OR per group.
// The stock rule (`validateCreatedActivityStock`): required, and not above the SKU's stock (活动库存需小于商品总库存 — the code errors on "greater than", so equal passes).

import { longTaskBody } from './long-task.mjs';
import {
    ENROLL_ACCEPTED_STATUS, ENROLL_REFUSED_WHY, ENROLL_TYPES, SUB_ACTIVITY_NAMES, fenToYuan, priceRequirementProblem, statusName, yuanNumberToFen,
} from './activity-enroll-common.mjs';

export const ENROLL_WRITE_ID = 'activity.enroll.items';
export const ENROLL_TASK = Object.freeze({ taskName: 'batch_create_campaign_items', moduleName: 'campaign' });

/** The paths this command reads (the sub-activity id goes in; every id is checked by the caller). */
export const subActivityPath = (id) => `edith:/campaign/sub_activity/${id}`;
export const poolItemPath = (id) => `edith:/campaign/sub_activity/${id}/pool-item`;
export const guaranteePath = (id) => `edith:/campaign/sub_activity/${id}/seller_guarantee`;
export const priceRequirementPath = (id, skuId) => `edith:/campaign/sub_activity/${id}/sku/${skuId}/price_requirement`;
export const PROTOCOL_INFO_PATH = 'edith:/campaign/protocol_info';
export const PRODUCT_SKU_PATH = 'edith:/campaign/product_sku';
export const SIGNUP_TARGET_PATH = 'edith:/campaign/search-signup-target';

// ── the requests ──

/** The pool-item body that looks one item up the way the page's sponsor-prize drawer does ({page, perPage, sceneType: 1, itemIds: [id]}; wire snake_case). */
export const poolLookupBody = (itemId) => ({ page: 1, per_page: 1, scene_type: 1, item_ids: [itemId] });

/** The registered-list body that looks one SKU / item up by its id (the page's {subActivityId, page, perPage, targetStatusList, keyword, keywordType}; wire snake_case). */
export const registeredLookupBody = ({ subActivityId, targetId, keywordType }) => (
    { sub_activity_id: subActivityId, page: 1, per_page: 50, target_status_list: [], keyword: targetId, keyword_type: keywordType });

/**
 * The page's row for the long task (camelCase; src/ark/wire-case.mjs converts it). `form` is the parsed form (parseFormConfig); `values` = { price, stock, fields }.
 * No editable column → the picker's row {skuId | itemId}; otherwise the form's row: the promoted price and stock, `formValue` as JSON text of the other editable fields followed by the
 * primary key (the page's `by(jM(schema, row, [primary]))` puts the primary key into what is left after the promotion), then the primary key.
 */
export function enrollRow({ form, id, values }) {
    const idKey = form.primary === 'item_id' ? 'itemId' : 'skuId';
    if (form.editable.length === 0) return { [idKey]: id };
    const row = {};
    const rest = {};
    for (const f of form.editable) {
        if (f.field === 'activity_price') row.activityPrice = values.price.number;
        else if (f.field === 'activity_stock') row.activityStock = values.stock;
        else rest[f.field] = values.fields[f.field];
    }
    row.formValue = JSON.stringify({ ...rest, [form.primary]: id });
    row[idKey] = id;
    return row;
}

/** The long-task body (wire form) of one enrolment. */
export function enrollBody({ activityId, subActivityId, excelType, row }) {
    return longTaskBody({ ...ENROLL_TASK, extra: { activityId, subActivityId, excelType, dataType: 2, dataList: [row] } });
}

// ── what the page checks, in the order the command reads ──

/** A conflict is `{ conflict: text }`; a pass is `{ ok: true, … }`. */
const conflict = (text) => ({ conflict: text });
const fmtTime = (sec) => new Date((sec + 8 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19);

/**
 * The sub-activity and its form against what was asked: the activity, the type, the entry window, the shop's standing, the quota, and the form (which columns the seller fills).
 * @param {object} p
 * @param {object} p.sub     parseSubActivity
 * @param {object} p.want    { activityId, itemId, skuId|null }
 * @param {number} p.nowSec  now, unix seconds
 * @param {Function} p.parseForm  parseFormConfig (injected so a test can hand a prepared form)
 */
export function judgeSubActivity({ sub, want, nowSec, form }) {
    if (sub.activityId !== want.activityId) return conflict(`sub-activity ${sub.id} belongs to activity ${sub.activityId}, not to --activity-id ${want.activityId}`);
    if (!ENROLL_TYPES.includes(sub.activityType)) {
        const name = SUB_ACTIVITY_NAMES[sub.activityType] ?? '未知类型';
        return conflict(`本命令不支持这种活动类型：${sub.activityType} ${name}。${ENROLL_REFUSED_WHY[sub.activityType] ?? '没有见过这种类型的真实报名表单，不凭猜测发送'}`);
    }
    if (nowSec < sub.entryStart) return conflict(`报名未开始：报名时间 ${fmtTime(sub.entryStart)} – ${fmtTime(sub.entryEnd)}（北京时间）`);
    if (nowSec > sub.entryEnd) return conflict(`报名已结束：报名时间 ${fmtTime(sub.entryStart)} – ${fmtTime(sub.entryEnd)}（北京时间）`);
    if (!sub.upToStandard) return conflict('店铺未达标：页面把「立即报名」置灰（up_to_standard 为 false）');
    if (sub.limitAmount > 0 && sub.remainderItemAmount <= 0) return conflict(`报名名额已用完（limit_amount ${sub.limitAmount}，剩余 0）`);
    if (form === null) return conflict('这个子活动没有 form_config：没有页面的表单可以复现，不凭猜测发送');
    if (form.unsupported) return conflict(`本命令不复现这个子活动的表单：${form.unsupported}`);
    // the page picks items (not SKUs) when `only_item` is true (its `onlyItem`, async/9208 module 4366 `Nz`): a form whose primary key says the other thing is a pair the page's picker would
    // fill with the wrong kind of id; none of the real forms read is like that, and none is sent
    if (sub.onlyItem !== (form.primary === 'item_id')) return conflict(`这个子活动的 only_item 是 ${sub.onlyItem}，而表单按 ${form.primary} 报名：页面此时选的对象与主键不是同一种，不复现`);
    if (form.primary === 'item_id' && want.skuId) return conflict('这个子活动按商品（item_id）报名：不要给 --sku-id');
    if (form.primary === 'sku_id' && !want.skuId) return conflict('这个子活动按规格（sku_id）报名：要给 --sku-id（以及它所属的 --item-id）');
    if (form.primary === 'item_id' && form.editable.length > 0) return conflict('按商品报名且表单带可填的列：页面对商品行不做规格那套校验，本命令不做');
    return { ok: true };
}

/**
 * The options against the form's editable columns: a price column needs --price, a stock column needs --stock, any other editable column needs its value in --form-json (typed as the
 * form list says); an option the form has no column for is refused. Pure; returns { ok, values } or { conflict }.
 * @param {object} p
 * @param {object} p.form    parseFormConfig
 * @param {object} p.options { price: parseYuan|null, stock: number|null, fields: object|null }
 */
export function judgeForm({ form, options }) {
    const fields = options.fields ?? {};
    const have = form.editable.map((f) => f.field);
    const values = { price: options.price, stock: options.stock, fields: {} };
    if (have.includes('activity_price') && !options.price) return conflict('这个子活动的表单有「提报价」列：要给 --price（元，两位小数）');
    if (!have.includes('activity_price') && options.price) return conflict('这个子活动的表单没有「提报价」列：不要给 --price（页面不发价格，也就没有价格可以核验）');
    if (have.includes('activity_stock') && options.stock === null) return conflict('这个子活动的表单有「活动库存」列：要给 --stock（件）');
    if (!have.includes('activity_stock') && options.stock !== null) return conflict('这个子活动的表单没有「活动库存」列：不要给 --stock');
    const others = form.editable.filter((f) => f.field !== 'activity_price' && f.field !== 'activity_stock');
    for (const f of others) {
        const entry = form.formList.find((x) => x.key === f.field);
        if (!entry) return conflict(`表单的可填列 ${f.field} 在 formList 里没有条目：不知道它的类型，不凭猜测发送`);
        if (!(f.field in fields)) {
            if (f.required || entry.required) return conflict(`这个子活动的表单要填 ${f.field}（${entry.name ?? entry.type}）：放进 --form-json`);
            continue;
        }
        const v = fields[f.field];
        if (entry.type === 'STRING' && typeof v === 'string' && v !== '') values.fields[f.field] = v;
        else if (entry.type === 'DOUBLE' && typeof v === 'number' && Number.isFinite(v)) values.fields[f.field] = v;
        else return conflict(`--form-json 的 ${f.field} 要是 ${entry.type === 'STRING' ? '非空文本' : entry.type === 'DOUBLE' ? '数字' : entry.type}：本命令只填 STRING / DOUBLE 类型的列，${entry.type} 没有做`);
    }
    const stray = Object.keys(fields).filter((k) => !others.some((f) => f.field === k));
    if (stray.length) return conflict(`--form-json 里的 ${stray.join(', ')} 不是这个子活动表单的可填列（可填：${others.map((f) => f.field).join(', ') || '无'}；价格与库存用 --price / --stock）`);
    return { ok: true, values };
}

/** The shop's guarantee gate: `verify` true is the page's modal "履约信息" that blocks the enrol route until the seller opened what it asks for. */
export function judgeGuaranteeGate({ guarantee, subActivityId }) {
    if (!guarantee.verify) return { ok: true };
    const need = guarantee.requirements.filter((r) => r.shown && !r.upToStandard);
    const list = need.map((r) => `${r.type} ${r.name}${r.required ? '（必须）' : '（可选）'}`).join('、') || '(平台没有列出具体要开通的项)';
    return conflict(`需要先开通履约保障（页面的「履约信息」弹框会挡住进入报名页）：${list}；用 xhs activity-sign --what guarantee --sub-activity-id ${subActivityId} --types ${need.map((r) => r.type).join(',') || '…'} --execute`);
}

/** The agreement gate: a sub-activity that carries a protocol needs it signed first (this tool never signs on the way). */
export function judgeProtocolGate({ sub, protocol }) {
    if (!sub.hasProtocol) return { ok: true, required: false };
    if (!protocol) return conflict('这个子活动带协议（protocol_info），但协议状态没有读到');
    if (protocol.hasSigned) return { ok: true, required: true };
    return conflict(`需要先签协议：xhs activity-sign --what protocol --activity-id ${sub.activityId} --sub-activity-id ${sub.id} --execute（本命令不替你签，协议签署没有撤销）`);
}

/** The pool: the item is among the registrable ones. */
export function judgePoolItem({ pool, want, form }) {
    if (!pool) return conflict(`商品 ${want.itemId} 不在这个子活动的「符合报名条件的商品」里（可能已报名、不符合要求或商品不存在）`);
    if (pool.canCover === false) return conflict(`商品 ${want.itemId} 不可报名（can_cover 为 false）`);
    if (form.primary === 'item_id' && pool.signUp === true) return conflict(`商品 ${want.itemId} 已经在这个子活动里（sign_up 为 true）`);
    return { ok: true };
}

/** The SKU row of the item (SKU-level enrolment). */
export function judgeSku({ skus, want }) {
    const sku = skus.find((s) => s.skuId === want.skuId);
    if (!sku) return conflict(`规格 ${want.skuId} 不在商品 ${want.itemId} 的规格列表里（product_sku 列出 ${skus.length} 个规格）`);
    if (sku.signUp) return conflict(`规格 ${want.skuId} 已经在这个子活动里（sign_up 为 true）`);
    if (!sku.canCover) return conflict(`规格 ${want.skuId} 不可报名（can_cover 为 false）`);
    return { ok: true, sku };
}

/**
 * The typed price against the SKU: the page's validators in the order it runs them. `field` is the editable price column ({required, minimum, maximum}); `requirements` the parsed groups.
 * Returns a problem text or null.
 */
export function priceProblem({ price, field, sku, requirements }) {
    const n = price.number;
    if (field.minimum !== null && field.maximum !== null && (n < field.minimum || n > field.maximum)) return `数值应大于${field.minimum}，且小于${field.maximum}（表单的 minimum / maximum）`;
    const ceiling = sku.activityValidatePrice;
    if (ceiling !== null && ceiling > 0) {
        if (n > ceiling) return `报名价需小于等于价格准入门槛：${price.text} 元 > ${ceiling} 元`;
    } else if (n > sku.price) {
        return `报名价不可大于商品原价：${price.text} 元 > ${sku.price} 元`;
    }
    return priceRequirementProblem(requirements, n);
}

/** The typed stock against the SKU's (the page's validateCreatedActivityStock: required, and not above the SKU's stock). */
export function stockProblem({ stock, sku }) {
    if (sku.stock !== null && stock > sku.stock) return `活动库存需小于商品总库存：${stock} > ${sku.stock}`;
    return null;
}

/**
 * The registered rows of the target (parseRegisteredRows' `rows`) against what is asked: nothing registered (a row cancelled by the seller, status 6, does not count) → go on; the same
 * price and stock already in an accepted status → already done; anything else → a conflict that names the state (changing an existing registration is another write).
 */
export function judgeRegistered({ rows, wantFen, wantStock }) {
    const live = rows.filter((r) => r.status !== 6);
    if (!live.length) return { ok: true };
    const r = live[0];
    const price = r.activityPrice === null ? '价格读不出' : `${fenToYuan(yuanNumberToFen(r.activityPrice))} 元`;
    const same = live.length === 1 && ENROLL_ACCEPTED_STATUS.includes(r.status)
        && (wantFen === null || (r.activityPrice !== null && yuanNumberToFen(r.activityPrice) === wantFen))
        && (wantStock === null || r.activityStock === wantStock);
    if (same) return { atDesired: true, row: r };
    return conflict(`已经报名过：状态 ${r.status} ${statusName(r.status)}，报名价 ${price}${r.activityStock === null ? '' : `，活动库存 ${r.activityStock}`}`
        + `${live.length > 1 ? `（共 ${live.length} 行）` : ''}；改价格 / 库存是 activity-edit，撤销是 activity-withdraw，本命令不重复报名`);
}

// ── the read-back ──

/** The state the read-back is compared with: a registered row in an accepted status, at the price and stock asked for, and the other form fields. */
export function requestedState({ price, stock, fields }) {
    return {
        enrolled: true,
        ...(price ? { activityPriceFen: price.fen } : {}),
        ...(stock !== null && stock !== undefined ? { activityStock: stock } : {}),
        ...Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [`form.${k}`, v])),
    };
}

/** What a registered row says, in the same terms (a field the row does not carry is left out, which the comparison reports as "not found in the read-back"). */
export function observedState({ row, price, stock, fields }) {
    if (!row) return { enrolled: false };
    const out = { enrolled: ENROLL_ACCEPTED_STATUS.includes(row.status) };
    if (price && row.activityPrice !== null) out.activityPriceFen = yuanNumberToFen(row.activityPrice);
    if (stock !== null && stock !== undefined && row.activityStock !== null) out.activityStock = row.activityStock;
    for (const k of Object.keys(fields ?? {})) if (row.formValue && k in row.formValue) out[`form.${k}`] = row.formValue[k];
    return out;
}

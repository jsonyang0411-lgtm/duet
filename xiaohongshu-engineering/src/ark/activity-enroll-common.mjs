// 活动报名 · 协议与服务保障 · 大促长周期托管 (activityark) — the pure parts the three write commands share: ids, money, the page's enumerations, the strict readers of the answers the
// writes are judged by, and the body-shape checks the write guard holds a request to (src/write-guard.mjs imports them). Nothing here sends anything, and — because the write guard
// imports this file — it imports nothing that imports the guard.
//
// Where the facts come from (all of it is page code of the activityark front end plus real reads of one account on 2026-10-13; nothing was written):
//   * a long task is `POST long_task/task/submit {task_name, module_name, input: {extra}, subsystem_alias: "ark"}` (src/ark/long-task.mjs); this app's request layer turns camelCase into
//     snake_case for a call with `transform: true` (the default) and leaves a call with `transform: false` as written (docs: marketing spec PART 7 §0.1). Enrolment, sign_protocol,
//     seller_guarantee and the long-task envelope are `transform: true` → snake_case on the wire; every `campaign/delegate/*` call is `transform: false` → camelCase on the wire,
//     while the delegate LONG TASKS are `transform: true` again (snake_case).
//   * the enrol form is server-defined: `GET campaign/sub_activity/{id}` carries `form_config`, a JSON TEXT {schema (a Formily table), extends: {primary: "sku_id" | "item_id", formList,
//     originalDSL}}. The page's steps are [pick items, set the form, finish] when the table has an editable column (`wh()`: a column property that is not `void` and not a `Preview*`
//     component) and [pick items, finish] when it has none; the request is the same long task either way (activityark async/5696 `handleSubmit` @44625 and `X` @137040).
//
// Units (marketing spec PART 7 "Units", and the real reads): the enrol price is typed in 元 with at most 2 decimals and SENT in 元 (`activity_price`); the stock is a count of pieces
// (`activity_stock`); `price_requirement.comparePrice` and every delegate `preset_*_price` are in 分 (the page multiplies the typed 元 by 100 with Math.round); `delegate/enroll/record/list`
// returns the preset prices in 元 as far as the page code shows (the edit modal prefills them and multiplies by 100 on submit) — no record has been seen on a real account.

import { createHash } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';
import { snakeKey } from './wire-case.mjs';

export const ACTIVITY_APP = 'activityark';

// ── identifiers ──

/** The shape of an activity / sub-activity / item / SKU / record id as the platform issues them (24 hex characters in practice; the pages put them into URLs). */
export const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && ID_RE.test(v);
const isPositiveInt = (v) => Number.isSafeInteger(v) && v > 0;

export function checkId(value, name) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!ID_RE.test(text)) throw usageError(`--${name} must be an id (letters, digits, - and _ only, 6–64 characters)`);
    return text;
}

/** A 大促长周期 plan number: digits only, as the pages send it (a number in the body). */
export function checkPlanNumber(value, name = 'plan-id') {
    const text = String(value ?? '').trim();
    if (!/^\d{1,15}$/.test(text) || Number(text) <= 0) throw usageError(`--${name} must be a plan number such as 700123 (digits only, above 0), got "${text.slice(0, 40)}"`);
    return Number(text);
}

// ── the page's enumerations ──

/** 子活动类型 (`activityType`, the page's `MT` enum and its name table, activityark async/9208 modules 4366 and 66075). */
export const SUB_ACTIVITY_NAMES = Object.freeze({
    0: '商品收集（无促销）', 1: '限时特价', 2: '跨店铺满减', 3: '限时N折', 4: '跨店铺多件多折', 5: '限时购', 6: '惊喜盒子', 7: '一般薯券招商', 8: '商家和图片收集', 9: '预售商品', 10: '新人价',
    11: '闪购', 12: '促销黑名单', 13: '商品收集（花呗分期专用）', 14: '仅商家', 15: '店播', 16: '定金预售', 17: '盘品', 18: '盘商', 19: '其他', 20: '混合出资', 21: '买贵必赔', 22: '直播单品价',
    23: '直播招募', 24: '笔记招募', 25: '天天领券', 26: '跨店铺折扣', 27: '国补商品', 28: '买手-限时补贴', 29: '星光直播间赞助奖品', 30: '星光换购', 31: '混资活动', 32: '美妆集市',
    33: '买手混资', 34: '大促价保', 35: '超级合拍-拼团', 36: '单品商家混资', 37: '单品商家补贴', 39: '小红卡95折',
});

/** The sub-activity types whose enrolment this package builds: the plain picker (no editable column) and the plain price form (`WV` types whose only editable column is the price). */
export const ENROLL_TYPES = Object.freeze([0, 1, 5, 10, 22, 26, 32]);

/** Why a sub-activity type is not built — the page's own extra step or a different flow, said once so the refusal can name it. */
export const ENROLL_REFUSED_WHY = Object.freeze({
    2: '页面在提交前要跑一次「价格风险检查」长任务（batch_check_price_risk），结果弹框让卖家决定「无视风险继续提交」或删掉有风险的规格——这个决定本命令不替卖家做',
    11: '闪购：页面没有给它单独的表单配置，真实表单没见过',
    16: '定金预售：表单带定金与膨胀系数，页面还要读 presale-config 的定金区间并有「活动价不低于 50 元」等规则，没有做',
    17: '盘货提报（盘品）：另一套提报流程与盘货库存，本包不做', 18: '盘货提报（盘商）：另一套提报流程，本包不做', 19: '盘货提报（其他）：另一套提报流程，本包不做',
    20: '混合出资：页面是另一个步骤（核对表）', 21: '买贵必赔：走 hubble 接口（price-guarantee 命令），不是这个任务',
    23: '直播间招募：一键提报卖家自己，不是商品报名', 24: '笔记招募：一键提报卖家自己，不是商品报名',
    25: '天天领券：表单是券配置，页面提交前还有「低价预警」确认', 27: '国补商品：先要签国补协议、结算另有规则', 28: '买手-限时补贴：没见过真实表单',
    29: '星光直播间赞助奖品：要发赠品件数、直播间与短标题，本包不做', 30: '星光换购：没见过真实表单',
    31: '混资活动：页面是核对表（商品提报价低于原价 7 折要二次确认）并且平台按档承担补贴，没有做',
    33: '买手混资：没见过真实表单', 34: '大促价保：页面提交前要读 campaign/risk（用店铺 ID）并要先签协议（activity-sign --what protocol），风险检查没有做',
    35: '超级合拍-拼团：一键报名走 group_buy_one_click_enroll，本包不做', 36: '单品商家混资：要选出资档位（gear_code），没有做', 37: '单品商家补贴：要选出资档位（gear_code），没有做',
    39: '小红卡95折：没见过真实表单',
});

/** 报名行状态 (the page's `m8`): the registered list's `status`. */
export const ENROLL_STATUS = Object.freeze({
    2: '待审核', 3: '活动中', 4: '审核驳回', 5: '报名失败，请重试', 6: '撤销报名', 7: '撤销审核中', 8: '审核中', 9: '已清退', 12: '待价格审核', 13: '价格审核失败', 14: '价格反馈中',
    15: '价格反馈失败', 16: '需调整价格', 17: '待处理（报名异常）',
});
/** The states a fresh enrolment is expected to show: waiting for review (2), live (3), under review (8). */
export const ENROLL_ACCEPTED_STATUS = Object.freeze([2, 3, 8]);
export const statusName = (s) => ENROLL_STATUS[s] ?? `未知状态 ${s}`;

/** 保障类型 (`guarantee_requirements[].type`, the page's `Ly`) and the page's modal order. */
export const GUARANTEE_NAMES = Object.freeze({ 11: '正品保障', 19: '运费宝', 23: '假一赔四', 28: '假一赔十' });
export const GUARANTEE_TYPES = Object.freeze([11, 19, 23, 28]);
/** 保障要求 (`value`, the page's `my`): 0 not shown, 1 optional, 2 must be opened. */
export const GUARANTEE_VALUE = Object.freeze({ 0: 'UNLIMITED（不展示）', 1: 'UNNECESSARY（可选）', 2: 'NECESSARY（必须开通）' });

/** 托管记录状态 (`delegate/enroll/record/list` `delegateState`, the page's `es`/`ef`). */
export const DELEGATE_STATE = Object.freeze({ 1: '托管成功', 2: '撤销托管', 3: '托管驳回' });

// ── money ──

const YUAN_RE = /^\d+(\.\d{1,2})?$/;

/** A yuan amount typed as text: digits with at most 2 decimals (the page's `^\d+(\.\d{1,2})?$`) and above 0. Returns { text, number, fen }. */
export function parseYuan(value, name) {
    const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!YUAN_RE.test(text)) throw usageError(`${name} must be an amount in 元 with at most 2 decimals (the page: 仅支持两位小数), got "${String(value).slice(0, 30)}"`);
    const number = Number(text);
    if (!(number > 0)) throw usageError(`${name} must be above 0 (the page: 必须大于0)`);
    return { text, number, fen: yuanToFen(text) };
}

/** 元 text → 分 as a whole number, by digits (no float): "12.3" → 1230. */
export function yuanToFen(text) {
    const [whole, frac = ''] = String(text).split('.');
    return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

/** A 分 count → a 元 text without trailing zeros. */
export const fenToYuan = (fen) => (Number(fen) / 100).toFixed(2).replace(/\.?0+$/, '');

/** A stock typed as a count of pieces: digits, above 0. */
export function parseStock(value, name) {
    const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!/^\d{1,9}$/.test(text) || Number(text) <= 0) throw usageError(`${name} must be a whole number of pieces above 0 (the page: 仅支持整数), got "${String(value).slice(0, 30)}"`);
    return Number(text);
}

// ── the "continue / bypass" flags no registered write carries ──

/**
 * A key of a "continue anyway" kind — the page raises these only after the platform asked and the seller pressed 继续 (confirm_delivery, ignore_warning, force, skip_check, bypass_…, the 买贵必赔
 * same-origin confirm auto_submit). This tool never raises one: the platform's question is the caller's to answer, and a request that carries the flag is refused before it is sent.
 */
const FLAG_KEY = /(^|_)(confirm|ignore|force|skip|bypass|continue|override|auto_submit)(_|$)/;
/** How deep the search for a flag goes (levels of objects, arrays and JSON texts below the body); below it the body is refused. */
const FLAG_DEPTH = 8;

/** The first "continue" flag anywhere in a body (keys at every depth, and the keys of a JSON text such as form_value), as a problem text, or null. */
export function continueFlagProblem(value, where = 'the body') {
    const walk = (v, path, depth) => {
        if (typeof v === 'string') {
            const t = v.trim();
            if (t.startsWith('{') || t.startsWith('[')) {
                let parsed;
                try { parsed = JSON.parse(t); } catch { return null; }
                return walk(parsed, `${path} (JSON text)`, depth + 1);
            }
            return null;
        }
        // fail closed: a structure nested deeper than any body this tool sends is refused, not waved through unexamined
        if ((Array.isArray(v) || isObject(v)) && depth > FLAG_DEPTH) return `${path} is nested deeper than ${FLAG_DEPTH} levels: not a shape this tool sends, and the "continue anyway" flags cannot be looked for that deep`;
        if (Array.isArray(v)) {
            for (let i = 0; i < v.length; i += 1) { const p = walk(v[i], `${path}[${i}]`, depth + 1); if (p) return p; }
            return null;
        }
        if (isObject(v)) {
            for (const [k, x] of Object.entries(v)) {
                if (FLAG_KEY.test(snakeKey(k))) return `${path} carries "${k}": a "continue anyway" flag, which this tool never sends (the platform's question is the caller's to answer)`;
                const p = walk(x, `${path}.${k}`, depth + 1);
                if (p) return p;
            }
        }
        return null;
    };
    return walk(value, where, 0);
}

const ONLY_KEYS = (obj, allowed, what) => {
    const stray = Object.keys(obj).filter((k) => !allowed.includes(k));
    return stray.length ? `${what} carries ${stray.map((k) => JSON.stringify(k)).join(', ')}, which the page's request does not have (allowed: ${allowed.join(', ')})` : null;
};

// ── the write guard's checks (src/write-guard.mjs entries call these) ──

/** The page's enrolment rows per request this package builds: the command sends one, the guard leaves room for a small selection. */
export const ENROLL_ROW_CAP = 10;
/** The delegate rows per request / the batch-withdraw records per request. */
export const DELEGATE_ITEM_CAP = 10;
export const DELEGATE_WITHDRAW_CAP = 20;

/** `input.extra` of a `batch_create_campaign_items` (wire keys): the picker's direct submit and the price form's submit — inline list (data_type 2) only. */
export function enrollExtraProblem(extra) {
    const flag = continueFlagProblem(extra, 'input.extra');
    if (flag) return flag;
    const stray = ONLY_KEYS(extra, ['activity_id', 'sub_activity_id', 'excel_type', 'data_type', 'data_list', 'page_source'], 'input.extra');
    if (stray) return stray;
    if (!isId(extra.activity_id) || !isId(extra.sub_activity_id)) return 'activity_id and sub_activity_id must be ids';
    if (![1, 2].includes(extra.excel_type)) return `excel_type must be 1 (规格) or 2 (商品) (got ${JSON.stringify(extra.excel_type)})`;
    if (extra.data_type !== 2) return `data_type must be 2 (the inline list): 1 is an uploaded spreadsheet and 3 is the whole shop at a price the platform chooses, neither is built (got ${JSON.stringify(extra.data_type)})`;
    if ('page_source' in extra && !(typeof extra.page_source === 'string' && /^[a-z0-9_]{1,64}_pc$/.test(extra.page_source))) return 'page_source must be the page\'s tracking text ending in _pc';
    const list = extra.data_list;
    if (!Array.isArray(list) || list.length < 1 || list.length > ENROLL_ROW_CAP) return `data_list must be a list of 1 to ${ENROLL_ROW_CAP} rows`;
    const primary = extra.excel_type === 2 ? 'item_id' : 'sku_id';
    const seen = new Set();
    for (const row of list) {
        if (!isObject(row)) return 'a data_list row must be an object';
        const rowStray = ONLY_KEYS(row, ['sku_id', 'item_id', 'activity_price', 'activity_stock', 'form_value'], 'a data_list row');
        if (rowStray) return rowStray;
        const hasSku = 'sku_id' in row;
        const hasItem = 'item_id' in row;
        if (hasSku === hasItem) return 'a data_list row names a SKU (sku_id) or an item (item_id), not both and not neither';
        if (!(primary in row)) return `excel_type ${extra.excel_type} enrols by ${primary}, but the row names ${hasSku ? 'sku_id' : 'item_id'}`;
        if (!isId(row[primary])) return `${primary} must be an id`;
        if (seen.has(row[primary])) return `${primary} ${row[primary]} appears twice`;
        seen.add(row[primary]);
        if ('activity_price' in row) {
            const text = typeof row.activity_price === 'number' && Number.isFinite(row.activity_price) ? String(row.activity_price) : row.activity_price;
            if (typeof text !== 'string' || !YUAN_RE.test(text) || !(Number(text) > 0)) return `activity_price must be an amount in 元 above 0 with at most 2 decimals (the page: 报名价仅支持两位小数) (got ${JSON.stringify(row.activity_price)})`;
        }
        if ('activity_stock' in row) {
            const s = row.activity_stock;
            const text = typeof s === 'number' ? String(s) : s;
            if (typeof text !== 'string' || !/^\d{1,9}$/.test(text) || Number(text) <= 0) return `activity_stock must be a whole number of pieces above 0 (got ${JSON.stringify(row.activity_stock)})`;
        }
        if ('form_value' in row) {
            if (typeof row.form_value !== 'string') return 'form_value must be a JSON text (the page sends JSON.stringify of the other form fields, never converted)';
            let parsed;
            try { parsed = JSON.parse(row.form_value); } catch { return 'form_value is not valid JSON text'; }
            if (!isObject(parsed)) return 'form_value must be the JSON text of an object';
            for (const [k, v] of Object.entries(parsed)) {
                if (!/^[a-z][a-z0-9_]*$/.test(k)) return `form_value has the key ${JSON.stringify(k)}: the form's keys are snake_case names`;
                if (v !== null && typeof v === 'object') return `form_value.${k} is not a plain value (this write sends text, number and boolean fields only)`;
            }
            if (primary in parsed && parsed[primary] !== row[primary]) return `form_value.${primary} names another ${primary} than the row`;
        }
    }
    return null;
}

/** `POST campaign/sign_protocol` — the page's {activityId, subActivityId, action: 1} (wire snake_case). */
export function signProtocolProblem(body) {
    const flag = continueFlagProblem(body);
    if (flag) return flag;
    const stray = ONLY_KEYS(body, ['activity_id', 'sub_activity_id', 'action'], 'the body');
    if (stray) return stray;
    if (!isId(body.activity_id) || !isId(body.sub_activity_id)) return 'activity_id and sub_activity_id must be ids';
    return body.action === 1 ? null : `action must be 1 (sign): the page never sends another value (got ${JSON.stringify(body.action)})`;
}

/** `POST campaign/sub_activity/{id}/seller_guarantee` — the page's {enableList} (wire {enable_list}); the sub-activity id is in the path. */
export function guaranteeProblem(body, _query, pathname) {
    const flag = continueFlagProblem(body);
    if (flag) return flag;
    const id = /^\/api\/edith\/campaign\/sub_activity\/([^/]+)\/seller_guarantee$/.exec(String(pathname ?? ''))?.[1];
    if (id === undefined || !isId(id)) return 'the sub-activity id in the path must be an id (letters, digits, - and _, 6–64 characters)';
    const stray = ONLY_KEYS(body, ['enable_list'], 'the body');
    if (stray) return stray;
    const list = body.enable_list;
    if (!Array.isArray(list) || list.length < 1 || list.length > GUARANTEE_TYPES.length) return `enable_list must be a list of 1 to ${GUARANTEE_TYPES.length} guarantee types`;
    if (list.some((t) => !GUARANTEE_TYPES.includes(t))) return `enable_list holds guarantee types ${GUARANTEE_TYPES.join(' / ')} only (got ${JSON.stringify(list)})`;
    if (new Set(list).size !== list.length) return 'enable_list lists a guarantee type twice';
    return null;
}

/** `POST campaign/delegate/protocal/sign` — the page's {delegatePlanId} (transform:false, camelCase on the wire). */
export function delegateSignProblem(body) {
    const flag = continueFlagProblem(body);
    if (flag) return flag;
    const stray = ONLY_KEYS(body, ['delegatePlanId'], 'the body');
    if (stray) return stray;
    return isPositiveInt(body.delegatePlanId) ? null : 'delegatePlanId must be the plan number (a whole number above 0)';
}

const priceFenProblem = (o, key) => (key in o && !isPositiveInt(o[key]) ? `${key} must be a whole number of 分 above 0 (the page multiplies the typed 元 by 100 and rounds)` : null);

/** `input.extra` of a `batch_create_delegate_items` (wire snake_case): {plan_id, items: [{new_item_id, target_type: 1, target_id, preset_promotion_price?, preset_detail_price?}]}. */
export function delegateEnrollExtraProblem(extra) {
    const flag = continueFlagProblem(extra, 'input.extra');
    if (flag) return flag;
    const stray = ONLY_KEYS(extra, ['plan_id', 'items'], 'input.extra');
    if (stray) return stray;
    if (!isPositiveInt(extra.plan_id)) return 'plan_id must be the plan number (a whole number above 0)';
    const items = extra.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > DELEGATE_ITEM_CAP) return `items must be a list of 1 to ${DELEGATE_ITEM_CAP} SKUs`;
    const seen = new Set();
    for (const it of items) {
        if (!isObject(it)) return 'an items entry must be an object';
        const s = ONLY_KEYS(it, ['new_item_id', 'target_type', 'target_id', 'preset_promotion_price', 'preset_detail_price'], 'an items entry');
        if (s) return s;
        if (!isId(it.new_item_id) || !isId(it.target_id)) return 'new_item_id and target_id must be ids (the item and the SKU)';
        if (it.target_type !== 1) return `target_type must be 1 (a SKU): the page sends it as a constant (got ${JSON.stringify(it.target_type)})`;
        if (seen.has(it.target_id)) return `SKU ${it.target_id} appears twice`;
        seen.add(it.target_id);
        const p = priceFenProblem(it, 'preset_promotion_price') ?? priceFenProblem(it, 'preset_detail_price');
        if (p) return p;
        if ('preset_promotion_price' in it && 'preset_detail_price' in it && it.preset_detail_price > it.preset_promotion_price) return 'preset_detail_price (预设到手价) must not exceed preset_promotion_price (预设活动价), the page\'s rule';
    }
    return null;
}

/** `POST campaign/delegate/price/edit` — the page's {delegatePlanId, items: [{recordId, targetId, targetType, presetPromotionPrice?, presetDetailPrice?}]} (camelCase), one record. */
export function delegatePriceEditProblem(body) {
    const flag = continueFlagProblem(body);
    if (flag) return flag;
    const stray = ONLY_KEYS(body, ['delegatePlanId', 'items'], 'the body');
    if (stray) return stray;
    if (!isPositiveInt(body.delegatePlanId)) return 'delegatePlanId must be the plan number (a whole number above 0)';
    if (!Array.isArray(body.items) || body.items.length !== 1) return 'items must be a list of exactly one record (the page\'s 修改价格 modal edits one record; the command is built the same way)';
    const it = body.items[0];
    if (!isObject(it)) return 'an items entry must be an object';
    const s = ONLY_KEYS(it, ['recordId', 'targetId', 'targetType', 'presetPromotionPrice', 'presetDetailPrice'], 'an items entry');
    if (s) return s;
    if (!isId(it.recordId) || !isId(it.targetId)) return 'recordId and targetId must be ids (as "activity-delegate --action records" lists them)';
    if (!isPositiveInt(it.targetType)) return 'targetType must be the record\'s target type (a whole number above 0)';
    if (!('presetPromotionPrice' in it) && !('presetDetailPrice' in it)) return 'give at least one of presetPromotionPrice and presetDetailPrice: an entry without either is not a price change this tool builds';
    const p = priceFenProblem(it, 'presetPromotionPrice') ?? priceFenProblem(it, 'presetDetailPrice');
    if (p) return p;
    if ('presetPromotionPrice' in it && 'presetDetailPrice' in it && it.presetDetailPrice > it.presetPromotionPrice) return 'presetDetailPrice (预设到手价) must not exceed presetPromotionPrice (预设活动价), the page\'s rule';
    return null;
}

/** `POST campaign/delegate/withdraw` — the page's {delegatePlanId, recordIds} (camelCase) for ONE record. */
export function delegateWithdrawProblem(body) {
    const flag = continueFlagProblem(body);
    if (flag) return flag;
    const stray = ONLY_KEYS(body, ['delegatePlanId', 'recordIds'], 'the body');
    if (stray) return stray;
    if (!isPositiveInt(body.delegatePlanId)) return 'delegatePlanId must be the plan number (a whole number above 0)';
    if (!Array.isArray(body.recordIds) || body.recordIds.length !== 1 || !isId(body.recordIds[0])) return 'recordIds must be a list of exactly one record id (the batch form is the long task)';
    return null;
}

/** `input.extra` of a `batch_cancel_delegate_item` (wire snake_case): {plan_id, record_ids}. */
export function delegateWithdrawBatchExtraProblem(extra) {
    const flag = continueFlagProblem(extra, 'input.extra');
    if (flag) return flag;
    const stray = ONLY_KEYS(extra, ['plan_id', 'record_ids'], 'input.extra');
    if (stray) return stray;
    if (!isPositiveInt(extra.plan_id)) return 'plan_id must be the plan number (a whole number above 0)';
    const ids = extra.record_ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > DELEGATE_WITHDRAW_CAP) return `record_ids must be a list of 1 to ${DELEGATE_WITHDRAW_CAP} record ids`;
    if (ids.some((x) => !isId(x))) return 'record_ids must be record ids';
    if (new Set(ids).size !== ids.length) return 'record_ids lists a record twice';
    return null;
}

// ── what the platform says beyond its words ──

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const plain = (v) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');
const DIALOG_KEYS = ['reject_dialog', 'rejectDialog', 'confirm_dialog', 'confirmDialog', 'dialog', 'popup', 'modal', 'prompt', 'confirm'];

/**
 * A second-confirmation dialog in an answer the platform said no to — the thing the page's request layer would open (a title, a text, the buttons 继续 / 取消) — for the plan's `failure`
 * hook: it is SHOWN on the row, never answered. The tool does not press 继续 and does not send again; the outcome stays FAILED. `body` is the whole answer body (`answer.env.json`).
 * Where the dialog sits in this app's answers has not been seen (no write was ever answered with one), so the usual places are looked at: `data.<name>`, `data` itself, the body.
 * @returns {{ detail: string, platformDialog: {where: string, title: string|null, content: string|null, buttons: string[]} } | null}
 */
export function dialogOfAnswer(body) {
    if (!isObject(body)) return null;
    const holders = [['data', body.data], ['body', body]].filter(([, v]) => isObject(v));
    const found = [];
    for (const [where, holder] of holders) {
        for (const k of DIALOG_KEYS) if (isObject(holder[k])) found.push([`${where === 'body' ? '' : 'data.'}${k}`, holder[k]]);
        if (where === 'data' && (typeof holder.title === 'string' || typeof holder.content === 'string')) found.push(['data', holder]);
    }
    for (const [where, d] of found) {
        const title = plain(d.title ?? d.header ?? d.name);
        const content = plain(d.content ?? d.message ?? d.msg ?? d.desc ?? d.description ?? d.text);
        const list = d.buttons ?? d.actions ?? d.btns ?? d.options;
        const buttons = Array.isArray(list)
            ? list.map((b) => plain(typeof b === 'string' ? b : isObject(b) ? (b.text ?? b.name ?? b.label ?? b.title) : '')).filter(Boolean).slice(0, 6).map((s) => clip(s, 40))
            : [];
        if (!title && !content && !buttons.length) continue;
        const shown = [title && clip(title, 80), content && clip(content, 400)].filter(Boolean).join(' — ');
        return {
            detail: `[the platform asked for a confirmation (${where}): ${shown}${buttons.length ? `; buttons: ${buttons.join(' / ')}` : ''}. This tool never presses it and never sends again: decide in the page]`,
            platformDialog: { where, title: title ? clip(title, 80) : null, content: content ? clip(content, 400) : null, buttons },
        };
    }
    return null;
}

// ── strict readers ──

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The answer has a shape the page code (and the real answers seen so far) do not describe — capture the page and compare. Nothing was assumed.' });
const either = (o, snake, camel) => (Object.hasOwn(o, snake) ? o[snake] : Object.hasOwn(o, camel) ? o[camel] : undefined);

/**
 * `GET campaign/sub_activity/{id}` (`data`) → the fields an enrolment is judged by. Strict: the id must be the one asked for, the flags booleans, the times whole numbers (unix seconds).
 * An answer with no id is the platform's way of saying "no such record" (the existing `activity` command reads it the same way).
 */
export function parseSubActivity(data, askedId) {
    if (!isObject(data)) throw changed('the sub-activity answer has no data object');
    if (data.id === undefined) {
        throw new XhsError('NOT_FOUND', `the platform answered ok but without an id for sub-activity ${askedId}: no such sub-activity; nothing was judged`, { hint: 'Check the id against "xhs activity --activity-id …".' });
    }
    if (data.id !== askedId) throw changed(`the sub-activity answer is for another id (${String(data.id).slice(0, 40)}) than the one asked for; nothing was judged`);
    const need = (k, ok, what) => {
        if (!ok(data[k])) throw changed(`the sub-activity answer's ${k} is not ${what}`);
        return data[k];
    };
    const int = (v) => Number.isSafeInteger(v);
    const out = {
        id: data.id,
        activityId: need('activity_id', isId, 'an id'),
        activityType: need('activity_type', int, 'a whole number'),
        entryStart: need('entry_start_time', int, 'unix seconds'),
        entryEnd: need('entry_end_time', int, 'unix seconds'),
        upToStandard: need('up_to_standard', (v) => typeof v === 'boolean', 'true or false'),
        lockStock: need('lock_stock', (v) => typeof v === 'boolean', 'true or false'),
        limitAmount: need('limit_amount', int, 'a whole number'),
        remainderItemAmount: need('remainder_item_amount', int, 'a whole number'),
        onlyItem: need('only_item', (v) => typeof v === 'boolean', 'true or false'),
        name: typeof data.name === 'string' ? data.name : null,
        requireNote: data.require_note === true,
        formConfigText: typeof data.form_config === 'string' && data.form_config !== '' ? data.form_config : null,
        hasProtocol: isObject(data.protocol_info),
    };
    if (out.entryEnd < out.entryStart) throw changed('the sub-activity answer has an entry window that ends before it starts');
    return out;
}

const KNOWN_VALIDATORS = Object.freeze([
    'required', 'minimum', 'maximum', 'triggerType', 'validateCurrency', 'validateInteger', 'validateEditedActivityPrice', 'validateCreatedActivityPrice',
    'validateCreatedActivityPriceForDeposit', 'validateCreatedActivityPriceByActivityValidatePrice', 'validateCreatedActivityStock', 'validateEditedActivityStock',
]);

const hasComponent = (node, word) => typeof node?.['x-component'] === 'string' && node['x-component'].includes(word);
const orderedProperties = (node) => Object.entries(node?.properties ?? {})
    .map(([key, schema], i) => ({ key, schema, order: Number.isFinite(schema?.['x-index']) ? schema['x-index'] : i }))
    .sort((a, b) => a.order - b.order);

/**
 * The form of a sub-activity (`form_config`, a JSON text) as the enrolment needs it: which key is the primary key (`extends.primary`: sku_id → excel_type 1, item_id → 2), and which
 * columns the seller edits — the page's `wh()`: the column's properties that are not `void` and not a `Preview*` component. A form this reader does not know how to fill (a layout that
 * is not the one-table form, an editable field of another component, nested fields, a validator it does not reproduce) is returned with `unsupported` saying why — never guessed at.
 * @returns {{ primary: string, excelType: 1|2|null, formList: object[], editable: {key: string, field: string, component: string, required: boolean, minimum: number|null, maximum: number|null, validators: string[]}[], unsupported: string|null }}
 */
export function parseFormConfig(text) {
    let cfg;
    try { cfg = JSON.parse(text); } catch { throw changed('the sub-activity\'s form_config is not valid JSON text'); }
    if (!isObject(cfg) || !isObject(cfg.schema) || !isObject(cfg.extends)) throw changed('the sub-activity\'s form_config has no schema / extends objects');
    const primary = cfg.extends.primary;
    if (primary !== 'sku_id' && primary !== 'item_id') {
        return { primary: String(primary), excelType: null, formList: [], editable: [], unsupported: `the form's primary key is ${JSON.stringify(primary)}: only sku_id and item_id are built` };
    }
    if (!Array.isArray(cfg.extends.formList)) throw changed('the sub-activity\'s form_config has no extends.formList');
    const formList = cfg.extends.formList.map((f) => {
        if (!isObject(f) || typeof f.key !== 'string' || typeof f.type !== 'string') throw changed('a formList entry has no key / type');
        return { key: f.key, name: typeof f.name === 'string' ? f.name : null, type: f.type, required: f.required === 1 || f.required === true };
    });
    const out = { primary, excelType: primary === 'item_id' ? 2 : 1, formList, editable: [], unsupported: null };
    const tops = orderedProperties(cfg.schema);
    if (tops.length !== 1 || !hasComponent(tops[0].schema, 'ArrayTable')) {
        out.unsupported = 'the form is not the one-table form (a single ArrayTable under schema.properties) that the page\'s enrolment steps fill';
        return out;
    }
    const items = tops[0].schema.items;
    if (!isObject(items) || items.type !== 'object') throw changed('the form\'s ArrayTable has no items object');
    for (const col of orderedProperties(items)) {
        if (!hasComponent(col.schema, 'ArrayTable.Column')) continue;
        const walk = (node, key) => {
            const isVoid = node?.type === 'void';
            const preview = hasComponent(node, 'Preview');
            if (key !== undefined && !isVoid && !preview) {
                if (isObject(node.properties) && Object.keys(node.properties).length) {
                    out.unsupported = `the form field ${key} has nested fields`;
                    return;
                }
                const v = node['x-validator'];
                const validators = isObject(v) ? Object.keys(v) : [];
                const unknown = validators.filter((x) => !KNOWN_VALIDATORS.includes(x));
                if (v !== undefined && !isObject(v)) out.unsupported = `the form field ${key} has a validator that is not an object`;
                else if (unknown.length) out.unsupported = `the form field ${key} has validators this tool does not reproduce: ${unknown.join(', ')}`;
                else if (node['x-component'] !== 'InputNumber') out.unsupported = `the form field ${key} is a ${JSON.stringify(node['x-component'])}: only InputNumber fields are built`;
                out.editable.push({
                    key, field: snakeKey(key), component: String(node['x-component']), required: isObject(v) && v.required === true,
                    minimum: isObject(v) && Number.isFinite(v.minimum) ? v.minimum : null, maximum: isObject(v) && Number.isFinite(v.maximum) ? v.maximum : null, validators,
                });
            }
            for (const child of orderedProperties(node)) walk(child.schema, child.key);
        };
        walk(col.schema, undefined);
    }
    return out;
}

/** `POST campaign/protocol_info` (`data`) → { hasSigned, contentLength, contentDigest, signTime }. The text itself is the platform's agreement: its length and a short digest say which one. */
export function parseProtocolInfo(data) {
    if (!isObject(data)) throw changed('the protocol_info answer has no data object');
    const signed = either(data, 'has_signed', 'hasSigned');
    if (typeof signed !== 'boolean') throw changed('the protocol_info answer has no has_signed true / false (the page reads a missing flag as "not signed"; this tool does not)');
    const info = either(data, 'protocol_info', 'protocolInfo');
    let content = null;
    if (info !== undefined && info !== null) {
        if (!isObject(info)) throw changed('the protocol_info answer\'s protocol_info is not an object');
        const c = either(info, 'protocol_content', 'protocolContent');
        if (c !== undefined && c !== null) {
            if (typeof c !== 'string') throw changed('the protocol_info answer\'s protocol_content is not text');
            content = c;
        }
    }
    const t = either(data, 'sign_time', 'signTime');
    return {
        hasSigned: signed,
        contentLength: content === null ? 0 : [...content].length,
        contentDigest: content === null || content === '' ? null : createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 12),
        signTime: typeof t === 'number' || typeof t === 'string' ? t : null,
    };
}

/**
 * `GET campaign/sub_activity/{id}/seller_guarantee` (`data`) → { verify, requirements: [{ type, name, value, required, shown, upToStandard, feeFen }], desc }.
 * Seen live (2026-10-13): {verify: false, guarantee_requirements: [{value: 0, type: 19, up_to_standard: false, extra_info: '{"inActivity":false,"price":<分>}', red_premium: <分>}], guarantee_desc}.
 * `extra_info` is JSON text; for the 运费宝 its `price` (分, the page: price / 100 元 per order) is the per-order service fee.
 */
export function parseGuarantee(data) {
    if (!isObject(data)) throw changed('the seller_guarantee answer has no data object');
    if (typeof data.verify !== 'boolean') throw changed('the seller_guarantee answer has no verify true / false');
    const list = either(data, 'guarantee_requirements', 'guaranteeRequirements');
    if (!Array.isArray(list)) throw changed('the seller_guarantee answer has no guarantee_requirements list');
    const requirements = list.map((r) => {
        if (!isObject(r)) throw changed('a guarantee requirement is not an object');
        if (!GUARANTEE_TYPES.includes(r.type)) throw changed(`a guarantee requirement has type ${JSON.stringify(r.type)}: the page knows ${GUARANTEE_TYPES.join(' / ')} only`);
        if (![0, 1, 2].includes(r.value)) throw changed(`the guarantee requirement of type ${r.type} has value ${JSON.stringify(r.value)}: the page knows 0 / 1 / 2 only`);
        const up = either(r, 'up_to_standard', 'upToStandard');
        if (typeof up !== 'boolean') throw changed(`the guarantee requirement of type ${r.type} has no up_to_standard true / false`);
        let feeFen = null;
        const extra = either(r, 'extra_info', 'extraInfo');
        if (typeof extra === 'string' && extra !== '') {
            let parsed;
            try { parsed = JSON.parse(extra); } catch { throw changed(`the guarantee requirement of type ${r.type} has an extra_info that is not JSON text`); }
            if (isObject(parsed) && Number.isFinite(parsed.price)) feeFen = parsed.price;
        }
        return { type: r.type, name: GUARANTEE_NAMES[r.type], value: r.value, required: r.value === 2, shown: r.value !== 0, upToStandard: up, feeFen };
    });
    const desc = either(data, 'guarantee_desc', 'guaranteeDesc');
    return { verify: data.verify, requirements, desc: typeof desc === 'string' ? desc : null };
}

/** `GET campaign/product_sku?item_id&sub_activity_id` (`data`) → the item's SKUs. Strict like the existing `activity-signup --skus`: a total that matches, every SKU of the item asked for. */
export function parseProductSkus(data, itemId) {
    if (!isObject(data) || !Array.isArray(data.skus)) throw changed('the product_sku answer has no skus list');
    if (data.total !== data.skus.length) throw changed(`the product_sku answer reports total ${JSON.stringify(data.total)} for ${data.skus.length} SKUs`);
    return data.skus.map((s) => {
        if (!isObject(s) || !isId(s.sku_id)) throw changed('a product_sku row has no sku_id');
        if (s.item_id !== itemId) throw changed(`a SKU of another item came back for item ${itemId}; nothing was judged`);
        for (const [k, t] of [['sign_up', 'boolean'], ['can_cover', 'boolean']]) {
            if (typeof s[k] !== t) throw changed(`the SKU ${s.sku_id} has no ${k} true / false`);
        }
        if (!Number.isFinite(s.price)) throw changed(`the SKU ${s.sku_id} has no numeric price`);
        if (s.activity_validate_price !== undefined && s.activity_validate_price !== null && !Number.isFinite(s.activity_validate_price)) throw changed(`the SKU ${s.sku_id}'s activity_validate_price is not a number`);
        return {
            skuId: s.sku_id, itemId: s.item_id, price: s.price, stock: Number.isFinite(s.stock) ? s.stock : null, signUp: s.sign_up, canCover: s.can_cover,
            activityValidatePrice: Number.isFinite(s.activity_validate_price) ? s.activity_validate_price : null,
        };
    });
}

/**
 * `POST campaign/sub_activity/{id}/pool-item` filtered by item_ids (`data`) → the item row, or null when the platform lists none. Seen live: total 1 + items for a listed item, `{total: 0}`
 * (no list) for an unknown id. A listed item that is not the one asked for means the platform ignored the filter: nothing can be judged.
 */
export function parsePoolItem(data, itemId) {
    if (!isObject(data)) throw changed('the pool-item answer has no data object');
    if (!Number.isSafeInteger(data.total) || data.total < 0) throw changed('the pool-item answer has no total');
    const listed = data.items === undefined || data.items === null ? null : data.items;
    if (data.total === 0) {
        if (listed === null || (Array.isArray(listed) && listed.length === 0)) return null;
        throw changed('the pool-item answer lists items although its total is 0');
    }
    if (!Array.isArray(data.items)) throw changed(`the pool-item answer has no items list although its total is ${data.total}`);
    const rows = data.items.filter((r) => isObject(r));
    if (rows.length !== data.items.length) throw changed('a pool-item row is not an object');
    if (rows.some((r) => r.item_id !== itemId)) throw changed('the pool-item answer lists items other than the one asked for: the platform did not apply item_ids; nothing was judged');
    const row = rows[0];
    if (!row) return null;
    return {
        itemId: row.item_id, canCover: typeof row.can_cover === 'boolean' ? row.can_cover : null, signUp: typeof row.sign_up === 'boolean' ? row.sign_up : null,
        itemStatus: Number.isSafeInteger(row.item_status) ? row.item_status : null,
    };
}

/** `GET campaign/sub_activity/{id}/sku/{sku}/price_requirement` (`data`) → the page's requirement groups ([] when the platform has none: `data: null`, seen live). */
export function parsePriceRequirements(data) {
    if (data === null || data === undefined) return [];
    if (!isObject(data)) throw changed('the price_requirement answer is not an object');
    const list = data.requirements;
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) throw changed('the price_requirement answer\'s requirements is not a list');
    return list.map((g) => {
        if (!isObject(g) || ![0, 1].includes(either(g, 'relation_type', 'relationType'))) throw changed('a price requirement group has no relationType 0 (AND) / 1 (OR)');
        const infos = either(g, 'price_compare_infos', 'priceCompareInfos');
        if (!Array.isArray(infos)) throw changed('a price requirement group has no priceCompareInfos list');
        return {
            relation: either(g, 'relation_type', 'relationType') === 0 ? 'AND' : 'OR',
            desc: typeof g.desc === 'string' ? g.desc : null,
            compares: infos.map((c) => {
                const rel = isObject(c) ? either(c, 'relation_type', 'relationType') : undefined;
                const price = isObject(c) ? either(c, 'compare_price', 'comparePrice') : undefined;
                if (![2, 3, 4, 5, 6].includes(rel) || !Number.isFinite(price)) throw changed('a price comparison has no relationType 2..6 (GT, GTE, LT, LTE, EQ) / comparePrice (分)');
                return { relationType: rel, comparePriceFen: price };
            }),
        };
    });
}

/**
 * The page's rule of a price against the requirement groups (`rt` / `rn`): each comparison, in 元 (comparePrice / 100), says what the typed price must be — GT (2): above it, GTE (3): at least,
 * LT (4): below it, LTE (5): at most, EQ (6): equal; a group is AND (every comparison) or OR (any). Returns a problem text or null. (The page treats an unknown relation as "valid"; the reader
 * above refuses an unknown relation instead.)
 */
export function priceRequirementProblem(groups, price) {
    const holds = (c) => {
        const a = c.comparePriceFen / 100;
        return { 2: a < price, 3: a <= price, 4: a > price, 5: a >= price, 6: a === price }[c.relationType];
    };
    const bad = groups.filter((g) => !(g.relation === 'AND' ? g.compares.every(holds) : g.compares.some(holds)));
    if (!bad.length) return null;
    return `报名价 ${price} 元 does not meet the platform's price requirement${bad.map((g) => (g.desc ? `: ${g.desc}` : '')).join('')} (${bad.map((g) => g.compares.map((c) => `${({ 2: '>', 3: '≥', 4: '<', 5: '≤', 6: '=' })[c.relationType]} ${c.comparePriceFen / 100}`).join(g.relation === 'AND' ? ' 且 ' : ' 或 ')).join('；')})`;
}

/**
 * The registered rows (`POST campaign/search-signup-target`, `data`) for one target. The list is absent next to `total: 0` (seen live). A row's id is `target_id` on the wire (the page
 * reads it camelCased); its status is the page's `m8` number. Rows whose target is another SKU (a keyword matches names too) are left out.
 * @returns {{ total: number, listed: number, rows: {targetId: string, status: number, activityPrice: number|null, activityStock: number|null, formValue: object|null}[] }}
 *   `listed` is how many rows the page of the answer held (rows of other targets included): a total above it means the keyword did not narrow the list to one page.
 */
export function parseRegisteredRows(data, targetId) {
    if (!isObject(data)) throw changed('the search-signup-target answer has no data object');
    if (!Number.isSafeInteger(data.total) || data.total < 0) throw changed('the search-signup-target answer has no total');
    const list = data.targets;
    if (list === undefined || list === null) {
        if (data.total === 0) return { total: 0, listed: 0, rows: [] };
        throw changed(`the search-signup-target answer has no targets list although its total is ${data.total}`);
    }
    if (!Array.isArray(list)) throw changed('the search-signup-target answer\'s targets is not a list');
    const rows = [];
    for (const r of list) {
        if (!isObject(r)) throw changed('a registered row is not an object');
        const id = either(r, 'target_id', 'targetId');
        if (typeof id !== 'string' || id === '') throw changed('a registered row has no target_id');
        if (id !== targetId) continue;
        const status = r.status;
        if (!Number.isSafeInteger(status)) throw changed(`the registered row of ${id} has no whole-number status`);
        const price = either(r, 'activity_price', 'activityPrice');
        const stock = either(r, 'activity_stock', 'activityStock');
        const fv = either(r, 'form_value', 'formValue');
        let formValue = null;
        if (typeof fv === 'string' && fv !== '') {
            try { const p = JSON.parse(fv); formValue = isObject(p) ? p : null; } catch { formValue = null; }
        }
        rows.push({
            targetId: id, status, activityPrice: typeof price === 'number' && Number.isFinite(price) ? price : typeof price === 'string' && YUAN_RE.test(price) ? Number(price) : null,
            activityStock: Number.isSafeInteger(stock) ? stock : null, formValue,
        });
    }
    return { total: data.total, listed: list.length, rows };
}

/** A decimal 元 number as whole 分 (rounded): 12.34 → 1234. */
export const yuanNumberToFen = (n) => Math.round(Number(n) * 100);

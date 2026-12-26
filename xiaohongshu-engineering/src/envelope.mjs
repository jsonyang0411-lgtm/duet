// Reading the business envelope of an ark answer.
//
// Seen live (2026-09-28): 乘风 /api/edith/ad/*, 订单 /api/edith/fulfillment/*, 数据中心 answer
// {code: 0, success: true, msg, data}; 商品 /api/edith/product/* answers {code: 200, success: true, msg: "ok", data}; 资金
// /api/suez/finance/* (2026-10-08) answers {success: true, statusCode: 200, errorCode, errorMsg, alertMsg, traceLogId, data} — no code, its words in errorMsg.
// So the success flag is the verdict when present, and the code must be one seen with success (0 or 200). Some
// answers nest a second verdict inside data ({data: {response: {success, msg}, …}}, e.g. the coupon and payment
// endpoints; or {data: {success, code, data}}, the marketing-data endpoints); that inner verdict is reported as
// `innerOk` and a false one makes the answer not ok.
//
// HTTP 200 is never business success on its own. The ark code treats HTTP 401 as "店铺登录状态已过期" and 403 as
// "no permission, log in again" (index.*.js function K); the launcher treats HTTP 461/471 as the anti-spam
// captcha and a verifytype header of 301/302 as "go log in". Those are the only login and risk-control
// evidence used here, plus the platform saying it in words.

const LOGIN_WORDS = /未登录|登录失效|登录过期|登录状态已过期|请登录|请先登录|重新登录|not\s*log(ged)?\s*in|login\s*required|session\s*(has\s*)?expired/i;

/** HTTP statuses the launcher routes to the captcha / anti-spam flow. */
export const RISK_STATUSES = Object.freeze([461, 471]);

/** Business codes seen live next to success: true. */
export const SUCCESS_CODES = Object.freeze([0, 200]);

/** Business codes seen live to mean "not logged in" on ark. Filled from captures; empty until then. */
export const KNOWN_LOGIN_CODES = Object.freeze([]);

function numericCode(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
    return null;
}

export function tryParseJson(text) {
    if (typeof text !== 'string' || text.length === 0) return { ok: false, value: null };
    try {
        return { ok: true, value: JSON.parse(text) };
    } catch {
        return { ok: false, value: null };
    }
}

/**
 * @param {string} text  the answer body
 * @param {object} [o]   { httpStatus, verifyType } — verifyType is the answer's `verifytype` header, if any
 * @returns {{ json, parsed, code, success, message, ok, innerOk, login, riskControl, httpStatus }}
 *   ok is null when the answer carries neither a code nor a success flag (never read that as success).
 */
export function readEnvelope(text, { httpStatus = null, verifyType = null } = {}) {
    const { ok: parsed, value: json } = tryParseJson(text);
    let code = null;
    let success = null;
    let message = '';
    let innerOk = null;
    if (parsed && json && typeof json === 'object' && !Array.isArray(json)) {
        code = numericCode(json.code);
        if (typeof json.success === 'boolean') success = json.success;
        for (const f of ['msg', 'message', 'errorMsg']) {
            if (typeof json[f] === 'string' && json[f].trim()) { message = json[f].trim(); break; }
        }
        // Two nested shapes seen live: {data: {response: {success, msg}, …}} (coupon, marketing-center, payment) and
        // {data: {success, code, data}} (marketing data, /mkt/*), where the outer 200/success can wrap an inner failure.
        const d = json.data;
        const wrapped = d && typeof d === 'object' && !Array.isArray(d) && typeof d.success === 'boolean' && numericCode(d.code) !== null && 'data' in d ? d : null;
        const inner = d?.response ?? wrapped;
        if (inner && typeof inner === 'object' && typeof inner.success === 'boolean') {
            innerOk = inner === wrapped ? inner.success && SUCCESS_CODES.includes(numericCode(inner.code)) : inner.success;
            // the inner verdict's words: `msg` (coupon, payment, marketing data) or `message` (the review service's {success, error_code, message}); a false verdict keeps them when the outer words are only "成功"
            const words = [inner.msg, inner.message].find((w) => typeof w === 'string' && w.trim());
            if (!innerOk && words) message = message && !/^(成功|ok|success)$/i.test(message) ? message : words.trim();
        }
    }
    let ok;
    if (code === null && success === null) ok = null;
    else if (success !== null) ok = success && (code === null || SUCCESS_CODES.includes(code)) && innerOk !== false;
    else ok = code === 0 && innerOk !== false;

    const riskControl = RISK_STATUSES.includes(httpStatus) || (verifyType !== null && verifyType !== '' && !['301', '302'].includes(String(verifyType)));
    const knownLoginCode = code !== null && KNOWN_LOGIN_CODES.includes(code);
    const loginWords = LOGIN_WORDS.test(message) || (!parsed && typeof text === 'string' && LOGIN_WORDS.test(text.slice(0, 2000)));
    const login = httpStatus === 401 || ['301', '302'].includes(String(verifyType ?? ''))
        || knownLoginCode || (loginWords && ok !== true);
    return { json: parsed ? json : null, parsed, code, success, message, ok, innerOk, login, riskControl, httpStatus };
}

/**
 * The structure of an answer, for telling "same answer" from "same-looking but empty". Object keys (sorted)
 * and array lengths, to a small depth; values are never included.
 */
export function shapeOf(value, depth = 3) {
    if (Array.isArray(value)) {
        return depth <= 0 ? `array(${value.length})` : { array: value.length, first: value.length ? shapeOf(value[0], depth - 1) : null };
    }
    if (value && typeof value === 'object') {
        if (depth <= 0) return `object(${Object.keys(value).length})`;
        const out = {};
        for (const k of Object.keys(value).sort()) out[k] = shapeOf(value[k], depth - 1);
        return out;
    }
    return value === null ? 'null' : typeof value;
}

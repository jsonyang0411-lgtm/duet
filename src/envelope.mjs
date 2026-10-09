// Reading the business envelope of a Douyin-family answer.
//
// The sites do not share one envelope. From the 阿明 sources: compass/fxg/buyin answer {code|st, msg, data},
// ec.snssdk.com answers {st, msg, data}, the ecombdapi/haohuo BFF answers {status_code, ...}, qianchuan
// answers {code, msg, data, extra}. So the code field is looked up by name, and which name was used is kept.
//
// HTTP 200 is never business success on its own, and a login problem is only claimed on explicit evidence:
// a code this project has seen mean "not logged in" on that site (none captured yet), or the platform saying
// so in words. Anything else stays what it is: an answer with a non-zero code and the platform's message.

const CODE_FIELDS = ['code', 'st', 'status_code', 'err_no', 'errno', 'status'];
const MESSAGE_FIELDS = ['msg', 'message', 'status_msg', 'err_msg', 'errmsg', 'prompts', 'description'];

const LOGIN_WORDS = /未登录|登录失效|登录过期|登录态|请登录|请先登录|重新登录|not\s*log(ged)?\s*in|login\s*required|session\s*(has\s*)?expired/i;

/** Codes seen live to mean "not logged in", per site. Filled from captures. */
export const KNOWN_LOGIN_CODES = Object.freeze({
    qianchuan: [], compass: [],
    // 2026-09-28: code 10008 「登录信息已失效，请重新登录~」 and st 10008 「账号未登录」 after the session was logged out.
    fxg: [10008],
    buyin: [], haohuo: [],
});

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

/** The words that go with a success code that is not 0 (see `okCodes`): the platform says nothing, or only this. */
const SUCCESS_WORD = 'success';

/**
 * Two options change how ONE endpoint's answer is read; both default to nothing and leave every other reader alone.
 *
 * `nested` names an object member ('data') to look in for the code and message when the top level carries none: the 千川
 * DMP endpoints answer { data: { status: 0, msg: 'success', … } } with nothing at the top. A top-level code always wins.
 *
 * `okCodes` lists business codes that mean success on that endpoint besides 0: the 抖店 business-chance gateway answers
 * { code: 200, message: '', data } on success. A listed code counts only when the answer says nothing in words — no
 * message at all (in any field this reader quotes), or exactly 'success' — so `code 200` with a complaint is still a
 * failure and the platform's words are reported as they are. It must arrive as a JSON number; a text "200" is not one.
 *
 * @returns {{ json: any, parsed: boolean, code: number|null, codeField: string|null, message: string,
 *             ok: boolean|null, login: boolean }}
 *   ok is null when the answer carries no recognisable code (the caller must not read that as success).
 */
export function readEnvelope(text, { httpStatus = null, siteId = null, nested = null, okCodes = [] } = {}) {
    if (!Array.isArray(okCodes) || okCodes.some((c) => !Number.isInteger(c))) throw new TypeError('okCodes is a list of integer business codes');
    const { ok: parsed, value: json } = tryParseJson(text);
    let code = null;
    let codeField = null;
    let codeIsNumber = false;
    let message = '';
    // Every non-empty text this reader could quote as the platform's words, in field order (the first one is `message`).
    const wordsIn = (obj) => MESSAGE_FIELDS.map((f) => obj[f]).filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim());
    let words = [];
    if (parsed && json && typeof json === 'object' && !Array.isArray(json)) {
        for (const f of CODE_FIELDS) {
            const n = numericCode(json[f]);
            if (n !== null) { code = n; codeField = f; codeIsNumber = typeof json[f] === 'number'; break; }
        }
        words = wordsIn(json);
        const inner = nested ? json[nested] : null;
        if (code === null && inner && typeof inner === 'object' && !Array.isArray(inner)) {
            for (const f of CODE_FIELDS) {
                const n = numericCode(inner[f]);
                if (n !== null) { code = n; codeField = `${nested}.${f}`; codeIsNumber = typeof inner[f] === 'number'; break; }
            }
            if (words.length === 0) words = wordsIn(inner);
        }
    }
    message = words[0] ?? '';
    const knownLoginCode = code !== null && siteId && (KNOWN_LOGIN_CODES[siteId] ?? []).includes(code);
    const loginWords = LOGIN_WORDS.test(message) || (!parsed && typeof text === 'string' && LOGIN_WORDS.test(text.slice(0, 2000)));
    // A listed success code that is not 0 counts only as the JSON NUMBER the endpoint was seen to send (a text "200" is a changed
    // answer, not a success), and only when NONE of the platform's texts says anything but the success word.
    const okByCode = code !== null && codeIsNumber && okCodes.includes(code) && words.every((w) => w === SUCCESS_WORD);
    return {
        json: parsed ? json : null,
        parsed,
        code,
        codeField,
        message,
        ok: code === null ? null : (code === 0 || okByCode),
        login: Boolean(knownLoginCode || (loginWords && (code === null || code !== 0))),
        httpStatus,
    };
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

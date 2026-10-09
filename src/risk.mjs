// Is this answer a verification or rate-limit wall? If so the caller stops sending requests to that platform.
//
// Only things that identify a wall are looked at; nothing is judged by scanning business content:
//   - HTTP 429 (the protocol's own "too many requests");
//   - ByteDance's verification header on the answer (`x-vc-bdturing-parameters`, set by its verification service
//     when a request must be verified first — known from the secsdk-captcha SDK the pages load, not yet seen in
//     an answer to this project's requests);
//   - a redirect to a verification host or path (`verify.*` captcha services);
//   - the platform's own message field (the envelope's message, never data rows) naming a rate limit or a
//     verification, together with a non-zero business code;
//   - 抖店's verification challenge answer: code 400012 together with data.need_verify and data.verify_uuid (see CHALLENGE_CODE).
// A product title with 滑块 in it, a buyer note about 验证码, a login page's SMS-code form: none of these is a wall.
// An HTML page in answer to an API request is not classified by its words: login pages carry the same words.
// It still fails the command as "not JSON", which stops the run just the same.
//
// 2026-09-29: only 当前环境存在风险 has been seen from a platform (an HTTP request without the page's signature); the other markers are the known ones.

import { pathOnly } from './sites.mjs';

const VERIFY_HOST = /(^|\.)verify\.(snssdk|zijieapi)\.com$|(^|\.)rmc\.bytedance\.com$/i;
const VERIFY_PATH = /\/(captcha|verifycenter|verify_center)(\/|$)/i;
// ByteDance's verification service (x-vc-bdturing-*) and the headers the 百应 page itself treats as a verification challenge: its response interceptor re-sends the request when
// x-buyin-sec-verify-code is set, and its telemetry reports x-buyin-sec-verify-code, x-vc-bdturing-parameters, bdturing-verify and tt_orcas_res together as "verification"
// (smallShop_14614dd942.js @3945730 and @3964591). Names only are looked at here (a value is never kept).
const BDTURING_HEADER = /^(x-vc-bdturing|x-buyin-sec-verify-code$|bdturing-verify$|tt_orcas_res$)/i;
// Words in a platform message that name a wall in front of the REQUEST — not a refusal of one object. "验证码错误" is a
// login-flow answer, "该商品因风控被拦截" or "当前商品已限流" is about one product: none of these stops a run.
const MESSAGE_WORDS = new RegExp([
    '人机验证', '滑块验证', '请(先)?完成.{0,8}验证', '触发.{0,4}(风控|限流|验证)', '(检测到|存在)异常(访问|请求|流量|行为)',
    '(访问|请求|操作|调用)(过于|太)频繁', '(访问|请求|调用)频率(过高|超限|限制)', '(请求|访问|接口)(被|已)?限流',
    // seen live 2026-09-29, answering a request sent without the page's signature / environment: 当前环境存在风险，请稍后重试
    '当前环境存在风险',
    'too many requests', 'rate limit', 'captcha',
].join('|'), 'i');
const RATE_WORDS = /频繁|频率|限流|too many|rate limit/i;
// 抖店's goods pages (ffa-goods main.72e835e5.js): a request that must be verified first answers
// { code: 400012, data: { need_verify, verify_uuid } }; the page opens a captcha with that id and, on success, sends the SAME request
// again with verify_uuid added. Read from the page's code, not yet seen in an answer to this project's requests. This tool never
// re-sends: the answer is a wall, the run stops. All three parts must be there — a 400012 without them is an ordinary refusal.
const CHALLENGE_CODE = 400012;

/**
 * Where an answer was redirected to, for riskSignal's redirect rule. One function for every caller (classifyWriteAnswer, readJson, `api`), because the two
 * transports keep a redirect in different ways: an HTTP transport does not follow redirects and keeps the Location (`r.redirect.to`); a page's
 * XMLHttpRequest follows them by itself and has no `redirect` — only `responseURL` says where the answer finally came from. That counts as a redirect when
 * its PATH differs from the request's (compared by path, not by the whole URL: the page's SDK appends a_bogus / verifyFp / fp to the query of its own
 * requests — the comparison the login checks make too). null when there is nothing to go by. riskSignal then decides whether the place is a verification page.
 */
export function redirectedTo(r, requestUrl) {
    if (r?.redirect?.to) return r.redirect.to;
    const final = r?.responseURL;
    if (typeof final !== 'string' || final === '') return null;
    return pathOnly(final) !== pathOnly(requestUrl ?? '') ? final : null;
}

/**
 * @param {object} a
 * @param {number|null} a.status         HTTP status
 * @param {string[]} [a.headerNames]     response header names (lower case is not required)
 * @param {string|null} [a.redirectTo]   absolute URL of a redirect's Location, if the answer was one
 * @param {{parsed: boolean, code: number|null, message: string, json?: any}} [a.env]  readEnvelope() of the body (json: the parsed body, read only for the challenge marker)
 * @returns {{kind: 'rate-limit'|'verification', evidence: string}|null}
 */
export function riskSignal({ status = null, headerNames = [], redirectTo = null, env = null } = {}) {
    if (status === 429) return { kind: 'rate-limit', evidence: 'HTTP 429 Too Many Requests' };
    const header = headerNames.find((n) => BDTURING_HEADER.test(n));
    if (header) return { kind: 'verification', evidence: `the answer carries the verification header ${header.toLowerCase()}` };
    if (redirectTo) {
        let u = null;
        try { u = new URL(redirectTo); } catch { /* not a URL: not a verification redirect */ }
        if (u && (VERIFY_HOST.test(u.hostname) || VERIFY_PATH.test(u.pathname))) {
            return { kind: 'verification', evidence: `redirect to a verification page (${u.origin}${u.pathname})` };
        }
    }
    if (env?.parsed && env.code === CHALLENGE_CODE) {
        const data = env.json?.data;
        if (data && typeof data === 'object' && data.need_verify && typeof data.verify_uuid === 'string' && data.verify_uuid !== '') {
            return { kind: 'verification', evidence: `the platform answered code ${CHALLENGE_CODE} with need_verify: a verification challenge (its id is not shown)` };
        }
    }
    if (env?.parsed && env.code !== null && env.code !== 0) {
        const hit = MESSAGE_WORDS.exec(env.message ?? '');
        if (hit) {
            return { kind: RATE_WORDS.test(hit[0]) ? 'rate-limit' : 'verification', evidence: `the platform said: ${env.message}` };
        }
    }
    return null;
}

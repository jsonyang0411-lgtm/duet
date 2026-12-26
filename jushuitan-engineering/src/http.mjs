// 直接发 HTTP。聚水潭分销版的接口只认请求头里的令牌，不要签名：
//   Authorization: <DISTRYBUTION_TOKEN>，Source: SUPPLIER，appCode: sc.scm121.com
// 平台的应答一律是 HTTP 200 + { success, code, message, data, total, hasNext }：
//   code "0000" 成功；"1006" 登录失效（"登录状态已失效"、"empty token"）。
import { CliError, loginError, riskError } from './errors.mjs';

export const BASE = 'https://pages.scm121.com';
const LOGIN_CODES = new Set(['1006']);
// 风控：code 1016「操作过于频繁」、1020xxx 要人机验证（2026-10 建寄样单时见过）
const RISK_CODES = /^(1016|1020\d*)$/;
const TIMEOUT_MS = Number(process.env.JST_TIMEOUT_MS) || 30000;

export function createClient({ token, fetchImpl = globalThis.fetch, base = BASE } = {}) {
  /**
   * 发一次请求，不重试。返回平台应答的完整对象（code 是 0000 的）。
   * write: true 时出错信息里会说明"可能已经发出"，调用方要先读、不要重发。
   */
  async function request(method, path, { body, query, write = false } = {}) {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers: {
          Authorization: token,
          Source: 'SUPPLIER',
          appCode: 'sc.scm121.com',
          Accept: 'application/json',
          'Content-Type': 'application/json;charset=UTF-8',
        },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const where = `${method} ${url.pathname}`;
      throw new CliError(write ? `${where} 没有拿到应答（${e.message}）：写入可能已经生效，先读再决定，不要重发` : `${where} 失败：${e.message}`, 1, write ? 'INDETERMINATE' : 'FAILED');
    }
    if (res.status === 401 || res.status === 403) throw loginError(`${url.pathname} 返回 HTTP ${res.status}：重新登录聚水潭`);
    if (res.status === 429) throw riskError(`${url.pathname} 返回 HTTP 429（限流）：停下，过一会儿再试`);
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      if (/captcha|验证码|滑块/i.test(text)) throw riskError(`${url.pathname} 返回了验证页：到浏览器里处理后再试，不要重试`);
      throw new CliError(`${url.pathname} 返回的不是 JSON（HTTP ${res.status}）`, 1, write ? 'INDETERMINATE' : 'FAILED');
    }
    if (LOGIN_CODES.has(String(data.code))) throw loginError(`聚水潭登录失效（${data.message}）：到调试版 Chrome 里重新登录`);
    // 限流：2026-10-26 连续翻页时见到 code 5000 + "[10001]请求太频繁啦，请稍后再试"
    if (RISK_CODES.test(String(data.code ?? '')) || /\[10001\]|请求太频繁|操作频繁|过于频繁|人机验证/.test(String(data.message ?? ''))) {
      throw riskError(`${url.pathname} 被限流（${data.message}）：停下，过几分钟再试，不要重试`);
    }
    if (data.code !== '0000' || data.success === false) {
      const err = new CliError(`${url.pathname} 被平台拒绝：${data.message ?? '(无说明)'}（code ${data.code}）`, 1, 'REFUSED');
      err.platform = { code: data.code, message: data.message };
      throw err;
    }
    return data;
  }
  return {
    get: (path, query) => request('GET', path, { query }),
    post: (path, body, opts = {}) => request('POST', path, { body, ...opts }),
  };
}

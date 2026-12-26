// 巨量百应的请求：不自己发，交给调试版 Chrome 里开着的百应页面去发（Runtime.evaluate 里 fetch），
// 这样带的是页面自己的登录和签名（百应的请求要页面的安全组件签名，脚本里拿不到也不该拿）。
// 聚水潭「一键邀约达人」背后就是采集插件在百应页面里调这些接口（2026-10-27 读插件代码确认）。
import { CliError, loginError, riskError } from './errors.mjs';

export const BUYIN = 'https://buyin.jinritemai.com';
const DEFAULT_CDP = 'http://127.0.0.1:9333';

function cdpEvaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onerror = () => reject(new CliError(`连不上百应标签页（${wsUrl}）`, 1, 'NO_BROWSER'));
    ws.onopen = () => ws.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true },
    }));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== 1) return;
      ws.close();
      const r = msg.result;
      if (msg.error || r?.exceptionDetails) reject(new Error(msg.error?.message || r.exceptionDetails.text || '页面里执行出错'));
      else resolve(r?.result?.value);
    };
  });
}

/** 找到开着的百应页面；没有就报错，让人先打开并登录。 */
async function findBuyinTab(endpoint) {
  let tabs;
  try {
    tabs = await (await fetch(`${endpoint}/json/list`)).json();
  } catch {
    throw new CliError(`连不上调试版 Chrome（${endpoint}）：先启动它`, 1, 'NO_BROWSER');
  }
  const pages = tabs.filter((t) => t.type === 'page' && t.url.startsWith(`${BUYIN}/`) && !t.url.includes('/login'));
  // 开着好几个百应标签页时用达人广场那页（邀约是在那里发的，网址上的 ewid 也从它的请求里取）
  const tab = pages.find((t) => t.url.includes('/servicehall/daren-square')) || pages[0];
  if (!tab) throw loginError(`调试版 Chrome（${endpoint}）里没有登录着的百应页面：打开 ${BUYIN}/dashboard 登录后重跑`);
  return tab;
}

/**
 * 百应页面上的请求器：{ get(path, query), post(path, body, query) }，返回平台 JSON 的 data。
 * evaluate 可以替换（测试用）：(expression) => 页面里执行的结果。
 */
export async function openBuyin({ endpoint = process.env.JST_CDP_ENDPOINT || DEFAULT_CDP, evaluate } = {}) {
  let run = evaluate;
  if (!run) {
    const tab = await findBuyinTab(endpoint);
    run = (expression) => cdpEvaluate(tab.webSocketDebuggerUrl, expression);
  }
  const call = async (method, path, query, body) => {
    const url = `${BUYIN}${path}${query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;
    const init = method === 'GET'
      ? { credentials: 'include' }
      : { method, credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) };
    const expression = `fetch(${JSON.stringify(url)}, ${JSON.stringify(init)})`
      + '.then(async (r) => ({ status: r.status, text: await r.text() }))';
    const { status, text } = await run(expression);
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new CliError(`${path} 回的不是 JSON（HTTP ${status}）`, 1, 'FAILED');
    }
    if (status === 401 || /登录/.test(json?.msg || '')) throw loginError(`百应登录失效（${json?.msg || status}）：到调试版 Chrome 里重新登录百应`);
    if (/频繁|验证码|风控|风险/.test(json?.msg || '')) throw riskError(`百应限流或风控：${json.msg}`);
    if (json?.code !== 0) throw new CliError(`${path} 被平台拒绝：${json?.msg || '没有说明'}（code ${json?.code}）`, 1, 'FAILED');
    return json.data;
  };
  return {
    get: (path, query) => call('GET', path, query),
    post: (path, body, query) => call('POST', path, query, body),
    // 页面自己发请求时网址上带的 ewid（页面把它当 event_param.web_did 发）：从页面已经发过的请求里取
    ewid: async () => String(await run(`(() => { const u = performance.getEntriesByType('resource').map((e) => e.name)`
      + `.filter((n) => n.startsWith(${JSON.stringify(BUYIN)}) && n.includes('ewid=')).pop();`
      + ` return u ? new URL(u).searchParams.get('ewid') || '' : ''; })()`) ?? ''),
  };
}

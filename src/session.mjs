// 登录令牌从哪来：
// 1. 默认从调试版 Chrome（JST_CDP_ENDPOINT，默认 http://127.0.0.1:9333）现取 DISTRYBUTION_TOKEN Cookie，只放在内存里；
// 2. 给了会话文件（--session-file 或 JST_SESSION_FILE）就读文件，不需要浏览器。
// 令牌不打印、不写日志；只有 session-export 会按 600 权限写文件。
import { readFileSync, writeFileSync } from 'node:fs';
import { loginError, CliError } from './errors.mjs';

export const TOKEN_COOKIE = 'DISTRYBUTION_TOKEN';
const DEFAULT_CDP = 'http://127.0.0.1:9333';

/** 解开 JWT 的载荷，只用来看有效期和账号；不是 JWT 就返回 null。 */
export function decodeToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** 令牌的过期时间（毫秒），看不出来就返回 null。 */
export function tokenExpiry(token) {
  const exp = decodeToken(token)?.exp;
  return typeof exp === 'number' ? exp * 1000 : null;
}

async function cdpCall(wsUrl, method, params = {}) {
  const ws = new WebSocket(wsUrl);
  try {
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error(`连不上 ${wsUrl}`));
    });
    return await new Promise((resolve, reject) => {
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id !== 1) return;
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      };
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally {
    ws.close();
  }
}

/** 从调试版 Chrome 读令牌：用浏览器级的连接读 Cookie，不需要开着聚水潭的标签页。 */
export async function tokenFromChrome(endpoint = process.env.JST_CDP_ENDPOINT || DEFAULT_CDP) {
  let version;
  try {
    version = await (await fetch(`${endpoint}/json/version`)).json();
  } catch {
    throw new CliError(`连不上调试版 Chrome（${endpoint}）：先启动它，或用 --session-file`, 1, 'NO_BROWSER');
  }
  const { cookies } = await cdpCall(version.webSocketDebuggerUrl, 'Storage.getCookies');
  const cookie = cookies.find((c) => c.name === TOKEN_COOKIE && c.domain.endsWith('scm121.com'));
  if (!cookie?.value) throw loginError(`调试版 Chrome（${endpoint}）里没有聚水潭的登录：打开 https://sc.scm121.com 登录后重跑`);
  return cookie.value;
}

export function tokenFromFile(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new CliError(`读不了会话文件 ${file}：${e.message}`, 2, 'USAGE');
  }
  if (!data.token) throw new CliError(`会话文件 ${file} 里没有 token`, 2, 'USAGE');
  return data.token;
}

/** 按参数和环境变量取令牌，过期的直接判登录失效，不发请求。 */
export async function loadToken({ sessionFile } = {}) {
  const file = sessionFile || process.env.JST_SESSION_FILE;
  const token = file ? tokenFromFile(file) : await tokenFromChrome();
  const expiry = tokenExpiry(token);
  if (expiry !== null && expiry <= Date.now()) {
    throw loginError(`聚水潭登录已在 ${new Date(expiry).toISOString()} 过期：到调试版 Chrome 里重新登录${file ? '，再重新导出会话文件' : ''}`);
  }
  return { token, source: file ? `file:${file}` : 'chrome', expiry };
}

export function writeSessionFile(file, token) {
  writeFileSync(file, JSON.stringify({ token, exportedAt: new Date().toISOString() }), { mode: 0o600 });
}

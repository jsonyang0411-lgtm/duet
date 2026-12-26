// 参数解析：--name value、--name=value、布尔开关 --flag。未声明的参数一律报错（退出码 2）。
import { usage } from './errors.mjs';

/**
 * spec: { 名字: 'string' | 'number' | 'boolean' }
 * 返回 { 名字: 值 }，没给的不出现。
 */
export function parseArgs(argv, spec) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw.startsWith('--')) throw usage(`多余的参数：${raw}`);
    let [name, inline] = raw.slice(2).split(/=(.*)/s, 2);
    const type = spec[name];
    if (!type) throw usage(`不认识的参数：--${name}（--help 看用法）`);
    if (type === 'boolean') {
      if (inline !== undefined) throw usage(`--${name} 是开关，不带值`);
      out[name] = true;
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined || (inline === undefined && value.startsWith('--'))) throw usage(`--${name} 要带一个值`);
    if (type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n)) throw usage(`--${name} 要是数字，收到 ${value}`);
      out[name] = n;
    } else {
      out[name] = value;
    }
  }
  return out;
}

/** 解析金额：支持 250000、25w、25万。 */
export function parseYuan(text, name) {
  if (text === undefined) return undefined;
  const m = String(text).trim().match(/^(\d+(?:\.\d+)?)\s*(w|万)?$/i);
  if (!m) throw usage(`${name} 要是金额（如 250000、25w、25万），收到 ${text}`);
  return Math.round(Number(m[1]) * (m[2] ? 10000 : 1));
}

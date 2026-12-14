// 在我自己的标签页里，用同一个连接连续执行一段步骤（步骤文件导出 default async (api) => {}）
// 用法: node seq.mjs <id前缀> <步骤文件.mjs>
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [prefix, stepsFile] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tab = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t) => t.type === 'page' && t.id.startsWith(prefix));
if (!tab) { console.log('没找到标签页'); process.exit(1); }
const ws = new WebSocket(tab.webSocketDebuggerUrl); let s = 0; const w = new Map(); const events = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && w.has(m.id)) { w.get(m.id)(m); w.delete(m.id); } else if (m.method) events.push(m); };
await new Promise((a, b) => { ws.onopen = a; ws.onerror = () => b(new Error('连接失败')); });
const send = (method, params = {}, ms = 20000) => new Promise((a, b) => {
    const id = ++s; const t = setTimeout(() => { w.delete(id); b(new Error(method + ' 超时')); }, ms);
    w.set(id, (m) => { clearTimeout(t); m.error ? b(new Error(m.error.message)) : a(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
});
await send('Page.bringToFront');
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true })).result?.value;
const clickxy = async (x, y, wait = 900) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); await sleep(wait); };
const hover = async (x, y, wait = 900) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(wait); };
// 找文字完全等于 text 的可见叶子元素；opts: { nth, after: 标签文字(只取其后的), box: [x1,y1,x2,y2] 限定区域, dx: 相对元素左边的偏移(点复选框用) }
const locate = async (text, opts = {}) => ev(`(()=>{const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};const leaf=(t)=>[...document.querySelectorAll('body *')].filter(e=>vis(e)&&(e.innerText||'').trim()===t&&![...e.children].some(c=>(c.innerText||'').trim()===t));let l=leaf(${JSON.stringify(text)});const o=${JSON.stringify(opts)};if(o.after){const lab=leaf(o.after)[o.afterNth||0];if(!lab)return null;l=l.filter(e=>lab.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING)}if(o.box){l=l.filter(e=>{const r=e.getBoundingClientRect();return r.x>=o.box[0]&&r.y>=o.box[1]&&r.right<=o.box[2]&&r.bottom<=o.box[3]})}const e=l[o.nth===undefined?0:(o.nth<0?l.length+o.nth:o.nth)];if(!e)return null;if(o.scroll!==false)e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:Math.round(o.dx===undefined?r.x+r.width/2:r.x+o.dx),y:Math.round(r.y+r.height/2),n:l.length,left:Math.round(r.x),right:Math.round(r.right)}})()`);
const clickText = async (text, opts = {}) => { let p = await locate(text, opts); if (!p) { console.log('  没找到', text); return false; } await sleep(350); p = await locate(text, { ...opts, scroll: false }); await clickxy(p.x, p.y, opts.wait); console.log('  点了', text, p.x, p.y, 'n=' + p.n); return true; };
const type = async (text) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, windowsVirtualKeyCode: 65, commands: ['selectAll'] }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4, windowsVirtualKeyCode: 65 }); await send('Input.insertText', { text }); await sleep(700); };
const key = async (k) => { const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8 }; await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: codes[k] }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: codes[k] }); await sleep(500); };
const shot = async (file) => { const sh = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); writeFileSync(file, Buffer.from(sh.data, 'base64')); console.log('  截图', file); };
const text = async (start, len = 600) => { const t = await ev(`document.body.innerText.replace(/\\n{2,}/g,'\\n')`); const i = start ? t.indexOf(start) : 0; return t.slice(Math.max(0, i), Math.max(0, i) + len); };
const steps = (await import(pathToFileURL(stepsFile).href)).default;
try { await steps({ ev, send, clickxy, hover, locate, clickText, type, key, shot, text, sleep, events }); } catch (e) { console.log('出错:', e.message); }
ws.close(); process.exit(0);

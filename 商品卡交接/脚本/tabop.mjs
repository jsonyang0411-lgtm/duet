// 操作我自己新开的标签页（不碰操作者的标签页）。
// 用法: node tabop.mjs new <网址>
//       node tabop.mjs <id前缀> click <文字> [第几个,默认最后]
//       node tabop.mjs <id前缀> pick <标签文字> <选项文字> [第几个标签,默认0]   点「标签」之后出现的第一个「选项」
//       node tabop.mjs <id前缀> clickxy x y | hover x y | type <文本> | key <键名> | text [起始词] | shot <文件> | eval <表达式> | close
import { writeFileSync } from 'node:fs';
const [a0, mode, x1, x2, x3] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function open(u) {
    const ws = new WebSocket(u); let s = 0; const w = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && w.has(m.id)) { w.get(m.id)(m); w.delete(m.id); } };
    const ready = new Promise((a, b) => { ws.onopen = a; ws.onerror = () => b(new Error('连接失败')); });
    const send = (method, params = {}, ms = 20000) => new Promise((a, b) => {
        const id = ++s; const t = setTimeout(() => { w.delete(id); b(new Error(method + ' 超时')); }, ms);
        w.set(id, (m) => { clearTimeout(t); m.error ? b(new Error(m.error.message)) : a(m.result); });
        ws.send(JSON.stringify({ id, method, params }));
    });
    return { ready, send, close: () => { try { ws.close(); } catch {} } };
}
const v = await (await fetch('http://127.0.0.1:9333/json/version')).json();
if (a0 === 'new') { const b = open(v.webSocketDebuggerUrl); await b.ready; const { targetId } = await b.send('Target.createTarget', { url: mode }); console.log(targetId); b.close(); process.exit(0); }
const tab = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t) => t.type === 'page' && t.id.startsWith(a0));
if (!tab) { console.log('没找到标签页'); process.exit(1); }
if (mode === 'close') { const b = open(v.webSocketDebuggerUrl); await b.ready; await b.send('Target.closeTarget', { targetId: tab.id }); b.close(); console.log('已关闭'); process.exit(0); }
const p = open(tab.webSocketDebuggerUrl); await p.ready; await p.send('Page.bringToFront');
const ev = async (x) => (await p.send('Runtime.evaluate', { expression: x, returnByValue: true })).result?.value;
const click = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); await sleep(1200); };
const LEAF = `const vis=e=>e.getBoundingClientRect().width>0;const leaf=(t)=>[...document.querySelectorAll('div,span,label,button,li,a,p,td')].filter(e=>vis(e)&&(e.innerText||'').trim()===t&&![...e.children].some(c=>(c.innerText||'').trim()===t));`;
const under = async (x, y) => ev(`(()=>{const el=document.elementFromPoint(${x},${y});return (el?.innerText||'').trim().slice(0,24)})()`);
if (mode === 'click') {
    const pos = await ev(`(()=>{${LEAF}const l=leaf(${JSON.stringify(x1)});const e=l[${x2 === undefined ? 'l.length-1' : Number(x2)}];if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),n:l.length}})()`);
    if (!pos) console.log('没找到', x1); else { await sleep(400); const q = await ev(`(()=>{${LEAF}const l=leaf(${JSON.stringify(x1)});const e=l[${x2 === undefined ? 'l.length-1' : Number(x2)}];const r=e.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`); await click(q.x, q.y); console.log('点了', x1, JSON.stringify({ ...q, n: pos.n })); }
}
if (mode === 'pick') {
    const expr = `(()=>{${LEAF}const labs=leaf(${JSON.stringify(x1)});const lab=labs[${x3 === undefined ? 0 : Number(x3)}];if(!lab)return {err:'没找到标签'};const opts=leaf(${JSON.stringify(x2)}).filter(e=>lab.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING);const o=opts[0];if(!o)return {err:'没找到选项'};o.scrollIntoView({block:'center'});const r=o.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),labs:labs.length,opts:opts.length}})()`;
    let pos = await ev(expr);
    if (pos.err) console.log(pos.err, x1, x2); else { await sleep(400); pos = await ev(expr); const u = await under(pos.x, pos.y); await click(pos.x, pos.y); console.log('点了', x1, '→', x2, JSON.stringify(pos), '坐标下:', u); }
}
if (mode === 'clickxy') { const u = await under(Number(x1), Number(x2)); await click(Number(x1), Number(x2)); console.log('点了', x1, x2, '坐标下:', u); }
if (mode === 'hover') { await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Number(x1), y: Number(x2) }); await sleep(1500); console.log('悬停', x1, x2); }
if (mode === 'type') { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, windowsVirtualKeyCode: 65, commands: ['selectAll'] }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4, windowsVirtualKeyCode: 65 }); await p.send('Input.insertText', { text: x1 }); await sleep(800); console.log('输入了', x1); }
if (mode === 'key') { const codes = { Enter: 13, Escape: 27, Tab: 9 }; await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: x1, code: x1, windowsVirtualKeyCode: codes[x1] }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: x1, code: x1, windowsVirtualKeyCode: codes[x1] }); await sleep(600); console.log('按键', x1); }
if (mode === 'text') { const t = await ev(`document.body.innerText.replace(/\\n{2,}/g,'\\n')`); const i = x1 ? t.indexOf(x1) : 0; console.log(t.slice(Math.max(0, i), Math.max(0, i) + Number(x2 || 1500))); }
if (mode === 'eval') console.log(JSON.stringify(await ev(x1)));
if (mode === 'shot') { const sh = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); writeFileSync(x1, Buffer.from(sh.data, 'base64')); console.log('截图', x1); }
p.close(); process.exit(0);

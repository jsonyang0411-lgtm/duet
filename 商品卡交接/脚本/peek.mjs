// 只读：读一个现有标签页的网址和文字，不切到前台、不点击、不导航
const [prefix, start, len] = process.argv.slice(2);
const tab = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t) => t.type === 'page' && t.id.startsWith(prefix));
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((a) => { ws.onopen = a; });
const ev = (x) => new Promise((res) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m.result.result?.value); }; ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: x, returnByValue: true } })); });
const t = await ev(`location.href.replace(/\\d{12,}/g,'…')+'\\n'+document.body.innerText.replace(/\\n{2,}/g,'\\n')`);
console.log(t.slice(Number(start || 0), Number(start || 0) + Number(len || 4000))); ws.close(); process.exit(0);

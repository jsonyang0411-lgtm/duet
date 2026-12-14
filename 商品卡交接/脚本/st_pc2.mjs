export default async ({ ev, clickxy, clickText, type, key, shot, sleep }) => {
    const inp = await ev(`(()=>{const i=[...document.querySelectorAll('input')].find(i=>/请输入商品名称\\/ID搜索/.test(i.placeholder||''));const r=i.getBoundingClientRect();return {x:Math.round(r.x+60),y:Math.round(r.y+r.height/2)}})()`);
    await clickxy(inp.x, inp.y, 400); await type(process.env.PID); await key('Enter'); await sleep(3500);
    const row = await ev(`(()=>{const e=[...document.querySelectorAll('body *')].find(e=>e.children.length===0&&(e.innerText||'').includes(${JSON.stringify(process.env.PID)})&&e.getBoundingClientRect().width>0&&e.tagName!=='INPUT');if(!e)return null;const y=e.getBoundingClientRect().y;const cb=[...document.querySelectorAll('input[type=checkbox]')].map(c=>c.getBoundingClientRect()).filter(r=>Math.abs(r.y-y)<50&&r.x>1400&&r.x<1600)[0];const tr=e.closest('tr');return {y:Math.round(y),cb:cb?{x:Math.round(cb.x+cb.width/2),y:Math.round(cb.y+cb.height/2)}:null,row:tr?(tr.innerText||'').replace(/\\n+/g,' | ').slice(0,200):''}})()`);
    console.log('  搜索结果行:', JSON.stringify(row));
    if (!row) { await shot(process.env.OUT + '/03-搜索商品.jpg'); return; }
    await clickxy(row.cb ? row.cb.x : 1534, row.cb ? row.cb.y : row.y + 2, 900);
    await shot(process.env.OUT + '/03-搜索并勾选商品.jpg');
    console.log('  ', await ev(`(document.body.innerText.match(/已选 \\d+\\/30/)||[''])[0]`));
    await clickText('下一步'); await sleep(3500);
    await shot(process.env.OUT + '/04-下一步.jpg');
    console.log((await ev(`(()=>{const d=[...document.querySelectorAll('[class*=drawer],[class*=modal],[role=dialog]')].filter(e=>e.getBoundingClientRect().width>300).pop();return d?(d.innerText||'').replace(/\\n+/g,' | ').slice(0,1200):'没有弹窗'})()`)));
};

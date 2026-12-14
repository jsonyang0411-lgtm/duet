export default async ({ ev, clickxy, clickText, type, shot, sleep, text }) => {
    // 勾选辰星一叶那一行的复选框
    const cb = await ev(`(()=>{const e=[...document.querySelectorAll('body *')].find(e=>e.children.length===0&&(e.innerText||'').trim()==='辰星一叶'&&e.getBoundingClientRect().x>1400);const y=e.getBoundingClientRect().y;const c=[...document.querySelectorAll('input[type=checkbox]')].map(c=>c.getBoundingClientRect()).filter(r=>Math.abs(r.y-y)<40&&r.x>1480&&r.x<1580)[0];return c?{x:Math.round(c.x+c.width/2),y:Math.round(c.y+c.height/2)}:{x:1533,y:Math.round(y+12)}})()`);
    await clickxy(cb.x, cb.y, 900);
    console.log('  ', await ev(`(document.body.innerText.match(/当前商品已选：\\d+\\/30/)||[''])[0]`));
    await shot(process.env.OUT + '/05-选抖音号.jpg');
    await clickText('确定'); await sleep(3000);
    // AIGC 关掉
    const ai = await ev(`(()=>{const e=[...document.querySelectorAll('body *')].find(e=>e.children.length===0&&(e.innerText||'').trim()==='AIGC动态创意');e.scrollIntoView({block:'center'});return true})()`); await sleep(500);
    const sw = await ev(`(()=>{const e=[...document.querySelectorAll('body *')].find(e=>e.children.length===0&&(e.innerText||'').trim()==='AIGC动态创意');const r=e.getBoundingClientRect();return {x:Math.round(r.x-22),y:Math.round(r.y+r.height/2),on:/已启用AIGC/.test(document.body.innerText)}})()`);
    if (sw.on) { await clickxy(sw.x, sw.y, 1200); }
    console.log('  AIGC 现在:', await ev(`/已启用AIGC/.test(document.body.innerText)?'开':'关'`), '| 弹窗:', await ev(`[...document.querySelectorAll('[class*=modal],[role=dialog]')].filter(e=>e.getBoundingClientRect().width>200).map(e=>(e.innerText||'').replace(/\\n+/g,' | ').slice(0,200)).join(' ## ')`));
    await shot(process.env.OUT + '/06-选完抖音号-AIGC.jpg');
    console.log((await text('选择要投放的商品', 420)).replace(/\n/g, '|'));
    console.log((await text('达人营销', 520)).replace(/\n/g, '|'));
    console.log((await text('营销目标与预算', 900)).replace(/\n/g, '|'));
};

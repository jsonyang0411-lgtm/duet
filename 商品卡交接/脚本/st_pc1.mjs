export default async ({ ev, clickxy, clickText, shot, sleep, text }) => {
    // 关掉功能提示气泡
    const x = await ev(`(()=>{const e=[...document.querySelectorAll('body *')].find(e=>/功能上线啦/.test(e.innerText||'')&&(e.innerText||'').length<200);if(!e)return null;const c=[...e.querySelectorAll('svg,[class*=close]')].pop();if(!c)return null;const r=c.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    if (x) await clickxy(x.x, x.y, 600);
    await clickText('添加商品'); await sleep(3500);
    await shot(process.env.OUT + '/02-添加商品弹窗.jpg');
    console.log((await ev(`(()=>{const d=[...document.querySelectorAll('[class*=drawer],[class*=modal],[role=dialog]')].filter(e=>e.getBoundingClientRect().width>300).pop();return d?(d.innerText||'').replace(/\\n+/g,' | ').slice(0,1500):'没有弹窗'})()`)));
};

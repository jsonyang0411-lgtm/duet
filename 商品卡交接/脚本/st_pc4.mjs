export default async ({ ev, clickxy, shot, sleep, text }) => {
    const find = () => ev(`(()=>{const e=[...document.querySelectorAll('body *')].filter(e=>(e.innerText||'').trim()==='AIGC动态创意'&&e.getBoundingClientRect().width>0).pop();if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:Math.round(r.x-22),y:Math.round(r.y+r.height/2),on:/已启用AIGC/.test(document.body.innerText)}})()`);
    await find(); await sleep(500); const sw = await find();
    console.log('  AIGC 开关:', JSON.stringify(sw));
    if (sw && sw.on) await clickxy(sw.x, sw.y, 1500);
    console.log('  AIGC 现在:', await ev(`/已启用AIGC/.test(document.body.innerText)?'开':'关'`), '| 弹窗:', await ev(`[...document.querySelectorAll('[class*=modal],[role=dialog]')].filter(e=>e.getBoundingClientRect().width>200).map(e=>(e.innerText||'').replace(/\\n+/g,' | ').slice(0,240)).join(' ## ')`));
    await shot(process.env.OUT + '/06-选完抖音号-AIGC.jpg');
    console.log((await text('选择要投放的商品', 360)).replace(/\n/g, '|'));
    console.log((await text('达人营销', 480)).replace(/\n/g, '|'));
    console.log((await text('营销目标与预算', 800)).replace(/\n/g, '|'));
    console.log((await text('增值权益', 300)).replace(/\n/g, '|'));
};

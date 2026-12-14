export default async ({ ev, clickxy, clickText, type, shot, sleep }) => {
    await clickText('仍要关闭', { nth: -1 }); await sleep(1200);
    console.log('  AIGC:', await ev(`/已启用AIGC/.test(document.body.innerText)?'开':'关'`));
    // ROI 目标输入框：标题「综合营销ROI目标」下面的第一个输入框
    const inputAfter = (label) => ev(`(()=>{const lab=[...document.querySelectorAll('body *')].filter(e=>e.children.length<=1&&(e.innerText||'').trim().startsWith(${JSON.stringify(label)})&&(e.innerText||'').trim().length<16&&e.getBoundingClientRect().width>0)[0];if(!lab)return null;lab.scrollIntoView({block:'center'});const ly=lab.getBoundingClientRect().y;const i=[...document.querySelectorAll('input')].filter(i=>{const r=i.getBoundingClientRect();return r.width>40&&r.y>ly-6&&r.y<ly+110&&i.type!=='checkbox'&&i.type!=='radio'}).sort((a,b)=>a.getBoundingClientRect().y-b.getBoundingClientRect().y)[0];if(!i)return null;const r=i.getBoundingClientRect();return {x:Math.round(r.x+30),y:Math.round(r.y+r.height/2),v:i.value}})()`);
    for (const [label, value] of [['综合营销ROI目标', '7'], ['投放日预算', '300']]) {
        await inputAfter(label); await sleep(500); const p = await inputAfter(label);
        if (!p) { console.log('  没找到输入框', label); continue; }
        await clickxy(p.x, p.y, 400); await type(value); const a = await inputAfter(label); console.log('  ', label, p.v, '→', a && a.v);
    }
    await clickxy(1500, 500, 800);
    await shot(process.env.OUT + '/07-ROI与预算.jpg');
    const t = await ev(`document.body.innerText.replace(/\\n{2,}/g,'\\n')`);
    const i = t.lastIndexOf('综合营销ROI目标怎么设置更合适'); console.log(t.slice(i, i + 700).replace(/\n/g, '|'));
    const j = t.indexOf('乘方专属权益升级'); console.log(t.slice(j, j + 260).replace(/\n/g, '|'));
    console.log('  计划名称:', await ev(`(()=>{const lab=[...document.querySelectorAll('body *')].filter(e=>e.children.length===0&&(e.innerText||'').trim()==='计划名称').pop();const ly=lab.getBoundingClientRect().y;const i=[...document.querySelectorAll('input')].filter(i=>Math.abs(i.getBoundingClientRect().y-ly)<80&&i.getBoundingClientRect().width>100)[0];return i?i.value:null})()`));
};

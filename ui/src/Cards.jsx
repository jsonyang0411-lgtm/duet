import { useState } from 'react'
import { Copy, MagnifyingGlassPlus, Minus, Plus, Stack, CalendarDots, Sun, Moon, Checks, CaretRight } from '@phosphor-icons/react'
import { useData, endpoint, clock, Empty, Notice, Modal, Badge } from './common'
import { Seg } from './components/ui'

function Photo({src,close}){
  const [zoom,change] = useState(1)
  return <Modal title="图片预览" close={close} wide>
    <div className="zoom actions"><button aria-label="缩小" disabled={zoom<=1} onClick={()=>change(zoom-.5)}><Minus/></button>
      <button onClick={()=>change(1)}>{zoom*100}%</button>
      <button aria-label="放大" disabled={zoom>=5} onClick={()=>change(zoom+.5)}><Plus/></button></div>
    <div className="photo"><img src={src} style={{width:zoom*100+'%'}} alt="卡片关联大图"/></div>
  </Modal>
}

function Detail({id,close}){
  const [card,error]=useData(endpoint+'cards/'+id,4000)
  const [photo,show]=useState('')
  const [copy,set]=useState('')
  const cmd='执行 '+id
  async function copyCommand(){
    try{await navigator.clipboard.writeText(cmd);set('已复制，回微信核对后发送')}catch{set('请手动复制「'+cmd+'」')}
  }
  return <Modal title={'确认卡 #'+id} close={close}>
    <Notice>{error}</Notice>
    {!card && !error && <Empty>正在读取卡片…</Empty>}
    {card?.items.map(it=><div className="cardItem" key={it.n}>
      <div className="flex"><b>{it.n}. {it.title}</b><Badge kind={it.waiting?'slow':'muted'}>{it.state}</Badge></div>
      {it.lines.map((line,i)=><p key={i} className={/⚠|提醒|需复核|风险|缺货|跨期/.test(line)?'risk':''}>{line}</p>)}
      {it.result && <p>结果　{it.result}</p>}
      {card.attachments.filter(x=>x.item===it.n).map((x,i)=><small key={i}>附件 {i+1} · {x.type} {x.size>0 && Math.ceil(x.size/1024)+' 千字节'}　</small>)}
      {card.images.filter(x=>x.item===it.n).map(x=>{
        const src = endpoint+'asset?card='+id+'&idx='+x.idx
        return <button key={x.idx} className="thumbnail" onClick={()=>show(src)}><img src={src} alt="卡片预览图"/><MagnifyingGlassPlus/></button>
      })}
    </div>)}
    {card?.items.some(it=>it.waiting) && !error && <footer><small>{copy || '仅复制指令，批准前请在微信核对最新卡片'}</small>
      <button className="btn primary" onClick={copyCommand}><Copy/>复制「{cmd}」</button></footer>}
    {photo && <Photo src={photo} close={()=>show('')}/>}
  </Modal>
}

export default function Cards({onCreator}){
  const [data,err]=useData(endpoint+'cards',4500)
  const [mode,select]=useState('waiting')
  const [id,show]=useState(0)
  const p=data?.operations
  return <>
    <Notice>{err}</Notice>
    <div className="columns">
      <section className="card">
        <div className="flex toolbar"><h2><Stack/>微信确认卡</h2>
          <Seg value={mode} onChange={select} options={[{label:'待确认',value:'waiting',count:data?.waiting.length},{label:'最近处理',value:'recent'}]}/>
        </div>
        {data?.[mode].map(c=><button className="cardRow" key={c.bundle} onClick={()=>show(c.bundle)}>
          <span className="number">#{c.bundle}</span>
          <div><b>{c.title}</b><p>{clock(c.at,true)} · {c.pending?c.pending+' 项待确认':'共 '+c.total+' 项'}</p></div><CaretRight/>
        </button>)}
        {!data?.[mode].length && <Empty>{!data?'正在读取…':!data.available?'尚无本机确认卡数据':mode==='waiting'?'暂无待确认卡':'暂无处理记录'}</Empty>}
      </section>
      <div className="stack">
        <section className="card pad"><h2><CalendarDots/>播前关注</h2>
          {p?.risks.map((r,i)=><div className="plan" key={i}><div className="flex">{r.creator_id ? <button className="creatorLink" onClick={()=>onCreator(r.creator_id)} aria-label={'查看达人档案 '+r.name}>{r.name}<CaretRight/></button> : <b>{r.name}</b>}<small>{r.date}</small></div><p className="risk">{r.issue}</p></div>)}
          {!p?.risks.length && <Empty>{p?<><Checks/>暂无待核对场次</>:'暂无播前巡检记录'}</Empty>}
        </section>
        <section className="card pad"><div className="flex"><h2>今日运营</h2><small>实时汇总</small></div>
          <div className="plan"><b><Sun/>早报</b><p>{p?.morning || '暂无台账数据'}</p></div>
          <div className="plan"><b><Moon/>晚报</b><p>{p?.evening || '暂无台账数据'}</p></div>
        </section>
      </div>
    </div>
    {id>0 && <Detail id={id} close={()=>show(0)}/>}
  </>
}

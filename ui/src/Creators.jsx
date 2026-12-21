import { useState } from 'react'
import { UsersThree, Handshake, Star, Clock, MagnifyingGlass, ArrowClockwise, CaretRight, CalendarBlank, Package, ChatCircleDots, IdentificationCard, CheckCircle, CaretLeft, Notebook } from '@phosphor-icons/react'
import { endpoint, useData, Empty, Notice } from './common'
import './styles/creators.css'

const filters = [
  ['全部达人',UsersThree,()=>true], ['合作中',Handshake,r=>r.active>0],
  ['待跟进',Clock,r=>r.todo || r.due || r.risk], ['核心达人',Star,r=>r.vip]
]
const sections = ['合作进度','档案资料','往来记录']
const size = 10
const day = stamp => stamp ? new Date(stamp*1000).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}) : '暂无日期'
const money = value => value==null ? '—' : '¥'+value.toLocaleString('zh-CN',{maximumFractionDigits:2})
const match = s => s.normalize('NFKC').replace(/\s/g,'').toLowerCase()

function Avatar({row}){
  return <div className={'portrait hue'+row.id%5} aria-hidden="true">{Array.from(row.name)[0]||'达'}</div>
}

function Details({row,refresh}){
  const [tab,select] = useState(0)
  const [info,err] = useData(endpoint+'creators/'+row.id,0,refresh)
  return <section className="card dossier">
    <div className="profile">
      <Avatar row={row}/>
      <div>
        <div className="identity"><h2>{row.name}</h2><small>#{row.id}</small>
          {row.vip && <span className="creatorTag gold"><Star weight="fill"/>核心达人</span>}
          {row.risk && <span className="creatorTag risk">持样风险</span>}</div>
        <p>{row.aliases.length ? '别名　'+row.aliases.join('、')+'　·　':''}更新于 {day(row.updated)}</p>
      </div>
    </div>
    <div className="profileTabs">{sections.map((s,i)=><button key={s} aria-pressed={tab===i} onClick={()=>select(i)}>{s}</button>)}</div>
    {err ? <Notice>{err}</Notice> : !info ? <Empty>正在读取档案…</Empty> :
      <div className="profileBody">
        {tab===0 && <>
          {info.tasks.length>0 && <div className="todoBox"><h3><Clock/>待办与承诺 · {info.tasks.length}</h3>
            {info.tasks.map((t,i)=><div key={i}><b>{t.kind}</b>　{t.text}</div>)}</div>}
          <h3><Handshake/>合作记录 <small>{info.deals.length} 次</small></h3>
          {!info.deals.length && <p>{info.pipeline?'还没有记录合作进度':'本机尚未建立合作台账'}，可在「往来记录」查看历史寄退样。</p>}
          {info.deals.map(d=><Deal key={d.id} deal={d}/>)}
          {!!info.deals.length && <small>寄样与退样按本机记录展示。当前持样数量需核对仓库入库记录。</small>}
        </>}
        {tab===1 && <>
          <h3><IdentificationCard/>平台账号</h3>
          {!!info.conflicts.length && <Notice>{info.conflicts.join('、')}有多个记录，使用前请核对。</Notice>}
          {!info.accounts.length && <p>尚未记录平台账号</p>}
          {info.accounts.map((a,i)=><div key={i} className="fact"><span>{a.kind}　{a.tail}</span>
            <small className={a.proof==='待核实'?'pendingProof':''}>{a.main?'主账号 · ':''}{a.proof}</small></div>)}
          <h3><ChatCircleDots/>关联聊天</h3>
          {!info.links.length && <p>尚未关联聊天</p>}
          {info.links.map((l,i)=><div key={i} className="fact"><span>{l.name}{l.shared && <b className="creatorTag gold">共用聊天</b>}</span><small>{l.kind} · {l.role}</small></div>)}
          <h3><Notebook/>偏好与备注</h3>
          {info.note && <p>{info.note}</p>}
          {!info.notes.length && !info.note && <p>暂无偏好和备注</p>}
          {info.notes.map((n,i)=><p key={i}>{n.kind}　{n.text}</p>)}
        </>}
        {tab===2 && <History rows={info.history}/>}
      </div>}
  </section>
}

function Deal({deal:d}){
  return <article className="collab">
    <div className="flex wrap"><div className="identity"><strong>{d.platform} · D{d.id}</strong>
      <span className="creatorTag">{d.stage}</span>{d.tag && <span className="creatorTag gold">{d.tag}</span>}</div>
      <small>{day(d.updated)}</small></div>
    <div className="dealStats">
      <span><CalendarBlank/>直播日期<b>{d.date||'未记录'}</b></span>
      <span><Package/>关联订单<b>{d.orders} 单</b></span>
      <span><Clock/>下次跟进<b>{d.stage==='结案'||!d.next?'—':day(d.next)}</b></span>
    </div>
    {!!d.selected.length && <p>选款编码　{d.selected.join('、')}</p>}
    {!!d.shipped.length && <p>寄出编码　{d.shipped.join('、')}</p>}
    {!!d.signed && <p>签收日期　{day(d.signed)}</p>}
    {!!d.reviewed && <p>复盘时近 30 日净成交 {money(d.net)}　佣金 {money(d.commission)}</p>}
    {d.scene!=null && <p>单场净成交 {money(d.scene)}　投入 {money(d.cost)}</p>}
    {(d.overdue||d.returning||d.issue) && <p className="pendingProof">{[d.overdue?'持样超期':'',d.returning?'退样待核收':'',d.issue].filter(Boolean).join(' · ')}</p>}
    {d.note && <p>备注　{d.note}</p>}
  </article>
}

function History({rows}){
  const [samples,set] = useState(false)
  const list = samples ? rows.filter(x=>['寄样','退样'].includes(x.kind)) : rows
  return <>
    <div className="flex wrap"><small>最近 50 条本机记录</small>
      <button className="btn" aria-pressed={samples} onClick={()=>set(!samples)}>{samples?'查看全部往来':'只看寄退样'}</button></div>
    {list.map((x,i)=><div className="pastEvent" key={i}><small>{day(x.at)}</small><div><b>{x.kind}</b><p>{x.text}</p></div></div>)}
    {!list.length && <Empty>暂无{samples?'寄退样':'往来'}记录</Empty>}
  </>
}

export default function Creators({initial}){
  const [refresh,bump] = useState(0)
  const [data,err] = useData(endpoint+'creators',0,refresh)
  const [query,search] = useState(initial?'#'+initial:'')
  const [platform,choose] = useState('')
  const [filter,change] = useState(0)
  const [page,move] = useState(0)
  const [selected,pick] = useState(null)
  if (err) return <div className="stack"><Notice>{err}</Notice><button className="btn" onClick={()=>bump(refresh+1)}>重新读取</button></div>
  if (!data) return <Empty>正在读取本机达人档案…</Empty>
  const rows=data.records
  const q=match(query)
  const found=rows.filter(r=>filters[filter][2](r) && (!platform||r.platforms.includes(platform)) &&
    (/^#\d+$/.test(q) ? q==='#'+r.id : !q || q===String(r.id) || [r.name,...r.aliases,...r.chats,...r.tails].some(s=>match(s).includes(q))))
  const index=Math.min(page,Math.max(0,Math.ceil(found.length/size)-1))
  const slice=found.slice(index*size,(index+1)*size)
  const row=slice.find(r=>r.id===selected) || slice[0]
  function reset(){move(0);pick(null)}
  return <>
    <div className="creatorFilters">{filters.map(([label,Icon,test],i)=>
      <button key={label} aria-pressed={filter===i} onClick={()=>{change(i);reset()}}>
        <Icon weight="duotone"/><span>{label}</span><b>{rows.filter(test).length}</b>
      </button>)}</div>
    <div className="creatorSearch">
      <label className="search"><MagnifyingGlass/><input aria-label="搜索达人" type="search" placeholder="姓名、别名、群名、档案编号或账号尾号" value={query}
        onChange={e=>{search(e.target.value);reset()}}/></label>
      <select value={platform} aria-label="达人平台" onChange={e=>{choose(e.target.value);reset()}}>
        <option value="">全部平台</option>{['抖音','小红书','视频号','快手'].map(p=><option key={p}>{p}</option>)}</select>
      <button className="btn" onClick={()=>bump(refresh+1)}><ArrowClockwise/>刷新</button>
    </div>
    {!row ? <section className="card"><Empty>{!data.available?'本机还没有达人档案库':rows.length?'未找到匹配的达人':'还没有达人档案'}</Empty></section> :
      <div className="directory">
        <section className="card roster">
          <div className="flex"><strong>达人列表 · {found.length}</strong><small>最近更新</small></div>
          {slice.map(r=><button key={r.id} aria-pressed={row.id===r.id} onClick={()=>pick(r.id)}>
            <Avatar row={r}/><span className="rosterName"><b>{r.name}{r.vip && <Star weight="fill"/>}</b>
              <small>{r.platforms.join(' / ')||'未关联平台'} · {r.stage||'暂无合作'}</small></span>
            {(r.todo||r.risk||r.due)?<span className="flagDot" title="待跟进" aria-label="待跟进"/>:null}
            <CaretRight/>
          </button>)}
          {found.length>size && <div className="flex pager">
            <button aria-label="上一页" disabled={!index} onClick={()=>move(index-1)}><CaretLeft/></button>
            {index+1} / {Math.ceil(found.length/size)}
            <button aria-label="下一页" disabled={(index+1)*size>=found.length} onClick={()=>move(index+1)}><CaretRight/></button>
          </div>}
        </section>
        <Details row={row} key={row.id} refresh={refresh}/>
      </div>}
  </>
}

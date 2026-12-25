import { post } from './api'
import { useState } from 'react'
import { ChartLine as Wave, CheckCircle, Clock, ChatCircleDots, Stack, Lightning, WarningCircle, Check, CaretDown, MagnifyingGlass, Waveform, ArrowUpRight, Radio } from '@phosphor-icons/react'
import { endpoint, useData, Badge, Empty, Notice, ago, clock } from './common'
import { Seg } from './components/ui'

const metrics = [['正在处理','active',ChatCircleDots],['待确认','waiting_cards',Stack],['今日已办','done',CheckCircle],
  ['95 分位耗时','p95_sec',Clock],['模型请求','model_calls',Lightning],['异常任务','errors',WarningCircle]]
const stages = ['收齐消息','读取档案','分析查证','生成方案','确认与执行']
const indices = {settling:0,reading:1,thinking:2,proposing:3,executing:4}
const filters = [{value:'all',label:'全部'},{value:'slow',label:'偏慢'},{value:'waiting',label:'重试中'},{value:'error',label:'步骤异常'}]
const duration = n => n == null ? '—' : (n < 1000 ? Math.round(n)+' 毫秒' : +(n/1000).toFixed(3)+' 秒')

const keys = [['dy','抖店 / 百应'],['jst','聚水潭'],['xhs','小红书'],['site','选款站']]
const verdicts = {ok:'在线',login_expired:'请补登',offline:'离线',unconfigured:'未配置'}

function Opening({data,offline}) {
  const [started,set] = useState(0)
  const [error,fail] = useState('')
  const row = data.opening || {}
  const pending = started > (row.checked_at || 0) && Date.now()/1000-started < 40
  const check = async () => {
    fail('')
    set(Date.now()/1000)
    try { await post(endpoint+'opening') }
    catch (e) { set(0); fail(e.message) }
  }
  return <section className="card opening">
    <div className="flex"><h2>后台登录</h2>
      <small>最近核实 {row.checked_at?ago(row.checked_at):'暂无'}　商品目录 {row.synced_at?ago(row.synced_at):'未同步'}</small>
      <button disabled={pending || offline || !data.fresh || data.preview} onClick={check}>{pending?'体检中…':'立即体检'}</button>
    </div>
    <div className="lights">{keys.map(([key,label])=>{
      const value = row.statuses?.[key]
      const stale = key==='dy' && value==='ok' && row.stale
      return <span key={key}><i className={stale?'offline':value}/>{label} <small>{stale?'目录过期':verdicts[value] || '未检测'}</small></span>
    })}</div>
    <Notice>{error || (started && !pending && started>(row.checked_at || 0) ? '未收到体检结果，请核对助手状态。':'')}</Notice>
  </section>
}

function Current({data,offline}) {
  const {active_jobs:jobs,queued,fresh,gateway,manager,stage} = data
  const idle = !jobs.length && !queued.length
  return <section className="card current">
    <div className="flex"><h2><Waveform weight="bold"/>正在做什么</h2><small>{jobs.length} 处理中 · {queued.length} 排队</small></div>
    {offline ? <Empty>与本机服务失去联系，等待恢复</Empty> : <>
      {idle && <div className="listen"><Radio weight="duotone"/><div><b>{!fresh ? manager.state==='stopped'?'助手已停止':'等待助手连接':stage==='degraded'?'已暂停，等待核对':'正在监听微信消息'}</b>
        <p>{fresh ? '上次轮询 '+ago(gateway.last_poll_at) : manager.gateway.reason}</p></div></div>}
      {jobs.map(j=><div className="job" key={j.id}>
        <div className="flex"><div className="who"><b>{j.chat_name}</b><span>{j.detail || j.stage_label}</span>
          {j.step>0 && j.stage==='thinking' && <small>第 {j.step} 轮</small>}</div>
          <span className="elapsed">{Math.max(0,Date.now()/1000-j.started_at).toFixed(1)} 秒</span></div>
        <ol className="progress">{stages.map((label,i)=><li key={label} className={i===indices[j.stage]?'here':i<indices[j.stage]?'past':''}>
          <span>{i<indices[j.stage]?<Check weight="bold"/>:i+1}</span>{label}
        </li>)}</ol>
      </div>)}
      {!!queued.length && <div className="queue">{queued.map((q,i)=><span key={i}><Clock/>{q.chat_name} · {q.reason} {q.wait_left_sec>0 && q.wait_left_sec+' 秒'}</span>)}</div>}
    </>}
  </section>
}

function Waterfall({row}) {
  const total = Math.max(1,row.elapsed_sec*1000,...row.spans.map(s=>s.offset_ms+s.duration_ms))
  const spans = [{kind:'total',label:'总耗时',duration_ms:row.elapsed_sec*1000,offset_ms:0},...row.spans]
  return <div className="waterfall">
    <div className="flex"><b>调用时间线</b><small>模型 {row.model_calls} 次　工具 {row.tool_calls} 次　输入 / 输出 {row.tokens_in} / {row.tokens_out} Token</small></div>
    {spans.map((s,i)=><div key={i} className={`span ${s.kind} ${s.status}`}>
      <span>{s.label}{s.reason ? ' · '+s.reason : s.status==='error' && ' · 失败'}</span>
      <div className="track"><i style={{left:Math.min(99.5,100*s.offset_ms/total)+'%',width:100*s.duration_ms/total+'%'}}/></div>
      <b>{duration(s.duration_ms)}</b>
      {s.kind==='llm' && <small>首包 {duration(s.ttft_ms)}　推理 {duration(s.think_ms)}　首次工具 {duration(s.first_tool_ms)}　输入 / 输出 {s.tokens_in} / {s.tokens_out}</small>}
    </div>)}
  </div>
}

function History(){
  const [term,setTerm] = useState('')
  const [filter,choose] = useState('all')
  const [open,toggle] = useState('')
  const [data,err] = useData(endpoint+'traces?'+new URLSearchParams({q:term,status:filter}),2400)
  return <section className="card history">
    <div className="flex toolbar"><h2><Wave/>调用记录</h2>
      <div className="actions"><label className="search"><MagnifyingGlass/><input aria-label="搜索调用记录" placeholder="搜索群、达人、工具或卡号" value={term} onChange={e=>setTerm(e.target.value)}/></label>
        <Seg value={filter} onChange={choose} options={filters}/></div>
    </div>
    <Notice>{err}</Notice>
    <div className="record head"><span>时间</span><span>会话</span><span>处理内容</span><span>耗时</span><span>状态</span></div>
    {data?.records.map(r=>{
      const id=r.id+'-'+r.at
      return <div key={id} className={'recordWrap '+(id===open?'isOpen':'')}>
        <button className="record" aria-expanded={id===open} onClick={()=>toggle(id===open?'':id)}>
          <time>{clock(r.at)}</time><strong>{r.chat_name}</strong><span>{r.summary || r.action_label}</span>
          <b>{duration(r.elapsed_sec*1000)}</b><Badge kind={r.status}>{r.badge}</Badge><CaretDown/>
        </button>
        {id===open && <Waterfall row={r}/>}
      </div>
    })}
    {!data?.records.length && <Empty>{!data?'正在读取记录…':term || filter!=='all'?'没有符合条件的记录':'有新任务时，最近的处理过程会出现在这里'}</Empty>}
  </section>
}

export default function Activity({data,go,offline}) {
  const m = {...data.today,active:data.active_jobs.length}
  return <>
    <section className="stats">{metrics.map(([name,key,Icon])=>{
      const Element = key==='waiting_cards' ? 'button':'div'
      return <Element key={key} className={'metric '+(key==='errors'&&m[key]>0?'red':'')}
        title={key==='errors'?'今日有失败步骤或未完成的任务数，每次处理只计一次':key==='p95_sec'?'今天 95% 的任务在该时间内完成':key==='done'?'今天至少完成一项操作的卡片数':undefined}
        onClick={Element==='button'?()=>go(1):undefined}>
        <span><Icon/>{name}{Element==='button' && <ArrowUpRight/>}</span>
        <strong>{offline?'—':m[key]??'—'}{key==='p95_sec' && m[key]!=null && <small> 秒</small>}</strong>
      </Element>
    })}</section>
    {!offline && (m.error_steps>0 || m.recovered_steps>0 || m.requeues>0) && <div className="stepCounts">
      <span>今日步骤统计</span><span>失败 {m.error_steps ?? 0} 步</span><span>重试成功 {m.recovered_steps ?? 0} 步</span><span>限流重排 {m.requeues ?? 0} 次</span>
    </div>}
    <Opening data={data} offline={offline}/>
    <Current data={data} offline={offline}/>
    <History/>
  </>
}

import { useState } from 'react'
import { ArrowClockwise, Pulse, Stack, Heartbeat, SlidersHorizontal, Play, Stop, WechatLogo, TerminalWindow, Sparkle } from '@phosphor-icons/react'
import { post } from './api'
import { endpoint, useData, Modal, Notice, Badge, Empty } from './common'
import Onboarding from './components/Onboarding'
import Activity from './Activity'
import Cards from './Cards'
import { Health, Settings, Logs } from './Settings'

const pages = [['实时运行',Pulse],['确认与跟进',Stack],['平台体检',Heartbeat],['本机设置',SlidersHorizontal]]
const states = {starting:'启动中',connecting:'连接中',running:'运行中',external_running:'外部运行',stopping:'收尾中',stopped:'已停止',backoff:'等待重试',failed:'启动失败'}

function Sidebar({page, go, count, openLogs, preview}) {
  return <aside>
    <div className="brand"><span className="mark"><WechatLogo weight="fill"/><Sparkle weight="fill"/></span>WeBot</div>
    <nav>{pages.map(([title,Icon],i)=><button key={title} aria-current={page===i?'page':undefined} className={page===i?'selected':''} onClick={()=>go(i)}>
      <Icon weight={page===i?'fill':'regular'}/>{title}{i===1 && count>0 && <em>{count}</em>}
    </button>)}</nav>
    <div className="sideBottom">
      <svg viewBox="0 0 200 114" aria-hidden="true">
        {Array.from({length:19},(_,i)=><path key={i} d={`M-10 ${36+i*3} Q42 ${118+i} 106 ${51+i*2} T218 ${35+i*4}`} fill="none" stroke="currentColor" strokeWidth=".7"/>)}
      </svg>
      <button onClick={openLogs}><TerminalWindow/>排错日志</button>
      <div className="local"><i/>{preview ? '离线演示' : '本机工作区'}</div>
    </div>
  </aside>
}

function Desktop() {
  const [page,go] = useState(0)
  const [dialog,show] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,fail] = useState('')
  const [refresh,bump] = useState(0)
  const [data,offline] = useData(endpoint+'live', 1700, refresh)
  const m = data?.manager || {}
  const state = m.state
  const external = state==='external_running'
  const running = ['starting','running','connecting','backoff','stopping'].includes(state)
  const lost = (external || state==='running') && !data?.fresh
  const down = data?.stage==='degraded'
  const link = m.gateway?.ok && !offline
  const action = async key => {
    show(''); setBusy(true); fail('')
    try { await post(endpoint+key) } catch(e){ fail(e.message) }
    finally { setBusy(false); bump(x=>x+1) }
  }
  const disabled = busy || external || state==='stopping' || !!offline || !state
  const stamp = new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})
  return <div className="shell">
    <Sidebar {...{page,go}} count={data?.today?.waiting_cards} openLogs={()=>show('logs')} preview={data?.preview}/>
    <main>
      <header className="top flex"><div><h1>{pages[page][0]}</h1><p>{stamp}</p></div>
        <div className="actions">
          <Badge kind={link?'ok':'muted'}>微信{link?'已连接':'未连接'}</Badge>
          <Badge kind={lost||down||state==='failed'||offline?'error':data?.fresh?'ok':'muted'}>
            助手{offline?'失联':lost?'心跳超时':down?'已暂停':states[state]||'连接中'}
          </Badge>
          {page===0 && !external && <><button className={'btn '+(running?'':'primary')} disabled={disabled}
            onClick={()=>running?show('stop'):action('start')}>{running?<Stop weight="fill"/>:<Play weight="fill"/>}{running?'停止助手':'启动助手'}</button>
            {running && <button className="btn icon" title="重启助手" aria-label="重启助手" disabled={disabled} onClick={()=>show('restart')}><ArrowClockwise/></button>}</>}
        </div>
      </header>
      <Notice>{offline || error || m.message || data?.alerts?.join(' · ')}</Notice>
      {!data ? <Empty>正在读取本机状态…</Empty> :
       page===0 ? <Activity data={data} go={go} offline={offline} /> :
       page===1 ? <Cards/> : page===2 ? <Health data={data}/> : <Settings data={data} openLogs={()=>show('logs')}/>}
    </main>
    {dialog==='logs' ? <Logs close={()=>show('')}/> : dialog && <Modal title={dialog==='stop'?'停止助手？':'重启助手？'} close={()=>show('')}>
      <p>助手会先完成手头的操作并保存进度。微信网关保持运行。</p>
      <footer><button className="btn" onClick={()=>show('')}>取消</button>
      <button className="btn primary" onClick={()=>action(dialog)}>{dialog==='stop'?'确认停止':'确认重启'}</button></footer>
    </Modal>}
  </div>
}

export default function App() {
  const [status,err] = useData('/api/onboarding/status', 0)
  const [finished,done]=useState(false)
  if (!status) return <Empty>{err || '正在连接本机工作区…'}{err && <button className="btn" onClick={()=>location.reload()}>重新连接</button>}</Empty>
  return status.onboarding_done || finished ? <Desktop/> : <Onboarding onDone={()=>done(true)}/>
}

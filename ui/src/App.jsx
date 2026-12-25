import { useState } from 'react'
import { UsersThree, Crown, SunHorizon, Lightning, ArrowClockwise, Pulse, Stack, Heartbeat, SlidersHorizontal, Play, Stop, WechatLogo, TerminalWindow, Sparkle } from '@phosphor-icons/react'
import { post } from './api'
import { endpoint, useData, Modal, Notice, Badge, Empty } from './common'
import Onboarding from './components/Onboarding'
import Activity from './Activity'
import Creators from './Creators'
import Cards from './Cards'
import { Health, Settings, Logs } from './Settings'

const pages = [['实时运行',Pulse],['确认与跟进',Stack],['达人档案',UsersThree],['平台体检',Heartbeat],['本机设置',SlidersHorizontal]]
const states = {starting:'启动中',connecting:'连接中',running:'运行中',external_running:'外部运行',stopping:'收尾中',stopped:'已停止',backoff:'等待重试',failed:'启动失败'}

function Sidebar({page, go, count, openLogs, preview, daily, delegated, toggle, toggleDaily, busy}) {
  return <aside>
    <div className="brand"><span className="mark"><WechatLogo weight="fill"/><Sparkle weight="fill"/></span>WeBot</div>
    <nav>{pages.map(([title,Icon],i)=><button key={title} aria-current={page===i?'page':undefined} className={page===i?'selected':''} onClick={()=>go(i)}>
      <Icon weight={page===i?'fill':'regular'}/>{title}{i===1 && count>0 && <em>{count}</em>}
    </button>)}</nav>
    <button className="dailyMode" role="switch" aria-label="日常自动" aria-checked={daily} disabled={busy || delegated}
      title={delegated?'请先收回全权托管':'发货通知、开场白、单张货盘和常规回复，默认可为归属唯一的无名群起名'} onClick={toggleDaily}>
      <span className="powerTop"><SunHorizon weight="fill"/><strong>日常自动</strong><i/></span>
      <span className="dailyNote">{delegated?'全权托管中':daily?'已开启 · 点击关闭':'发货 · 货盘 · 佣金问答'}</span>
    </button>
    <button className="delegation" role="switch" aria-label="全权托管" aria-checked={delegated} disabled={busy} onClick={toggle}>
      <span className="powerTop"><Crown weight="fill"/><i/></span>
      <strong>全权托管<Lightning weight="fill"/></strong>
      <span className="powerNote">{delegated?'接管中 · 点击收回':'一键开启 · 自主办理'}</span>
    </button>
    <div className="sideBottom">
      <svg viewBox="0 0 200 114" aria-hidden="true">
        {Array.from({length:19},(_,i)=><path key={i} d={`M-10 ${36+i*3} Q42 ${118+i} 106 ${51+i*2} T218 ${35+i*4}`} fill="none" stroke="currentColor" strokeWidth=".7"/>)}
      </svg>
      <button onClick={openLogs}><TerminalWindow/>排错日志</button>
      <div className="local"><i/>{preview ? '离线演示' : daily ? '日常自动中' : '本机工作区'}</div>
    </div>
  </aside>
}

function Desktop() {
  const [page,setPage] = useState(0)
  const [creator,setCreator] = useState(null)
  const go = (index, id=null) => { setPage(index); setCreator(id) }
  const [dialog,show] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,fail] = useState('')
  const [demo,setDemo] = useState('')
  const [refresh,bump] = useState(0)
  const [data,offline] = useData(endpoint+'live', 1700, refresh)
  const m = data?.manager || {}
  const state = m.state
  const external = state==='external_running'
  const running = ['starting','running','connecting','backoff','stopping'].includes(state)
  const lost = (external || state==='running') && !data?.fresh
  const down = data?.stage==='degraded'
  const link = m.gateway?.ok && !offline
  const delegated = data?.preview ? demo==='full' && state==='running' : !!m.delegated
  const daily = data?.preview ? demo==='daily' && state==='running' :
    !!(!offline && !delegated && data?.fresh && (state==='running' || external) && data.mode?.autonomy==='daily')
  const toggleDaily = async () => {
    fail('')
    if (delegated) return
    if (!daily && (state!=='running' || !data?.fresh || !link || down))
      return fail('请先在本窗口启动助手，等待微信连接和心跳恢复。')
    if (data.preview) return daily ? setDemo('') : show('daily')
    const control = window.pywebview?.api?.set_daily
    if (!control) return fail('请在 WeBot 桌面窗口操作日常自动。')
    if (!m.can_daily) return fail('请用配套新版桌面启动助手，或通过店主微信私聊操作。')
    setBusy(true)
    try {
      if (!await control(!daily)) fail(daily?'未确认关闭，请核对日常自动状态。':'未开启日常自动。')
    } catch { fail('未能核实日常自动状态，请检查桌面连接。') }
    finally { setBusy(false); bump(x=>x+1) }
  }
  const toggle = async () => {
    fail('')
    if (!delegated && (state!=='running' || !data.fresh || !link || down))
      return fail('请先在本窗口启动助手，等待微信连接和心跳恢复。')
    if (data.preview) return delegated ? setDemo('') : show('demo')
    const control = window.pywebview?.api?.set_delegation
    if (!control) return fail('请在 WeBot 桌面窗口操作全权托管。')
    if (!delegated && !m.can_delegate) return fail('请核对桌面端与助手版本，并由本窗口启动助手。')
    setBusy(true)
    try {
      if (!await control(!delegated)) fail(delegated?'未确认关闭，请核对助手状态。':'未开启全权托管。')
    } catch { fail('未能核实授权状态，请检查桌面连接。') }
    finally { setBusy(false); bump(x=>x+1) }
  }
  const action = async key => {
    setDemo('')
    show(''); setBusy(true); fail('')
    try { await post(endpoint+key) } catch(e){ fail(e.message) }
    finally { setBusy(false); bump(x=>x+1) }
  }
  const disabled = busy || external || state==='stopping' || !!offline || !state
  const stamp = new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})
  return <div className="shell">
    <Sidebar {...{page,go,daily,delegated,toggle,toggleDaily,busy}} count={data?.today?.waiting_cards} openLogs={()=>show('logs')} preview={data?.preview}/>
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
       page===1 ? <Cards onCreator={id=>go(2,id)}/> : page===2 ? <Creators key={creator} initial={creator}/> : page===3 ? <Health data={data}/> : <Settings data={data} daily={daily} delegated={delegated} openLogs={()=>show('logs')}/>}
    </main>
    {dialog==='daily' ? <Modal title="开启日常自动？" close={()=>show('')}>
      <p>已有待批卡和开启前已排队的发货通知不会自动发出。</p>
      <p>新查到的发货，核实后自动发送。同一轮、同一平台账号、同一聊天的多笔发货合成一条。</p>
      <p>可发送简单回复。达人在私聊或单达人合作群主动询问时，可报标准 25% 佣金、直播日常价 9 折、已核实的当期活动及截止日和赠品小配件。</p>
      <p>可自动发新好友开场白和货盘。货盘只发一张对应平台的 TOP30 图，平台不明须确认。</p>
      <p>默认仅为归属唯一的无名群自动起名，可在配置中关闭。</p>
      <p>特批、建单和平台操作仍需确认。仅本次运行有效。</p>
      <p className="ok">离线演示只模拟开关，不会发送消息。</p>
      <footer><button className="btn" onClick={()=>show('')}>取消</button>
      <button className="btn primary" onClick={()=>{setDemo('daily');show('')}}>开启日常自动</button></footer>
    </Modal> : dialog==='demo' ? <Modal title="开启全权托管？" close={()=>show('')}>
      <p>助手将自主查证、回复、接案、承诺价格、建单及写入平台，无需逐项确认。已执行的操作无法撤回。</p>
      <p>仅处理监听范围内的新提议，停止或重启后失效。</p>
      <p className="ok">当前为离线演示，仅模拟开关，不会发送消息或操作平台。</p>
      <footer><button className="btn" onClick={()=>show('')}>取消</button>
      <button className="btn primary" onClick={()=>{setDemo('full');show('')}}>开启全权托管</button></footer>
    </Modal> : dialog==='logs' ? <Logs close={()=>show('')}/> : dialog && <Modal title={dialog==='stop'?'停止助手？':'重启助手？'} close={()=>show('')}>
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

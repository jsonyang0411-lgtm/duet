import { useState } from 'react'
import { WechatLogo, Storefront, Truck, MusicNotes, BookOpen, Images, Database, FolderOpen, ArrowsClockwise, TerminalWindow, Globe } from '@phosphor-icons/react'
import { endpoint, useData, Badge, Modal, Notice, Empty, clock } from './common'
import { post } from './api'
import { Seg, Switch } from './components/ui'

const checks = [
  ['wechat','微信网关',WechatLogo],['jst','聚水潭',Truck],['dy','抖店与百应',MusicNotes],
  ['xhs','小红书千帆',BookOpen],['wx_shop','微信小店',Storefront],['site','选款网站',Globe],
  ['hat_index','双模型帽子图库',Images],['backup','最近备份',Database]
]
export function Health({data}){
  const g = data.manager.gateway
  const all = {...data.health,wechat:{status:g.ok?'ok':'warn',label:g.reason,checked_at:data.gateway.last_poll_at}}
  return <>
    <div className="flex"><h2>连接与数据状态</h2><small>按最近一次实际检查显示</small></div>
    <div className="checks">{checks.map(([key,label,Icon])=>{
      const h=all[key] || {}
      const time=h.synced_at||h.last_at||h.checked_at
      return <section className="card" key={key}>
        <div className="flex"><h2><Icon weight="duotone"/>{label}</h2>
          <Badge kind={h.status==='warn'?'slow':h.status || 'muted'}>{{ok:'正常',warn:'需关注',error:'异常'}[h.status] || '未检测'}</Badge></div>
        <p>{h.label || '暂无检测结果'}</p><small>{time ? (key==='backup'?'上次成功　':key==='hat_index'?'上次同步　':key==='wechat'?'上次轮询　':'上次检查　')+clock(time,true) : '暂无时间记录'}</small>
      </section>
    })}</div>
  </>
}

export function Logs({close}){
  const [verbose,set]=useState(false)
  const [data,error]=useData(endpoint+'logs?console='+(verbose?1:0),3000)
  const lines = verbose?data?.console:data?.events
  return <Modal title="排错日志" close={close}><Seg value={verbose} onChange={set} options={[{value:false,label:'运行动态'},{value:true,label:'脱敏控制台'}]}/>
    <Notice>{error}</Notice>
    {lines?.length?<pre>{lines.join('\n')}</pre>:<Empty>暂无日志</Empty>}
  </Modal>
}

function Option({name,hint,children}){
  return <div className="option flex"><div><b>{name}</b>{hint && <p>{hint}</p>}</div>{children}</div>
}

const gatewayFields={CLAUDE_RELAY:'微信网关',CLAUDE_RELAY_PORT:'本机端口',SEND_QUIET:'安静发送',SEND_WAIT_IDLE:'等待电脑空闲',SEND_QUEUE:'排队发送',SEND_CONFIRM:'发送后核对'}
function GatewaySettings(){
  const [data,err]=useData('/api/advanced')
  const [changes,set]=useState({})
  const [notice,reply]=useState('')
  const fields=data?.groups.flatMap(g=>g.fields).filter(f=>f.key in gatewayFields) || []
  const save=async()=>{
    try {await post('/api/advanced',{values:changes});reply('已保存修改的网关参数，重启网关后生效')}catch(e){reply(e.message)}
  }
  return <><Notice>{err}</Notice>
    {fields.map(f=>{
      const local=data.local_overrides.includes(f.key)
      const value=changes[f.key]??f.value
      const update=x=>set({...changes,[f.key]:x})
      return <Option key={f.key} name={gatewayFields[f.key]} hint={local?'本机专属配置优先生效':''}>
        {f.type==='onoff'?<Switch checked={value==='on'} disabled={local} label={gatewayFields[f.key]} onChange={x=>update(x?'on':'off')}/>:
          <input type="number" min="1" max="65535" value={value} disabled={local} onChange={e=>update(e.target.value)}/>}
      </Option>
    })}
    <footer><small>{notice}</small><button className="btn" disabled={!Object.keys(changes).length} onClick={save}>保存网关参数</button></footer>
  </>
}

export function Settings({data,openLogs,delegated,daily}){
  const [base,error]=useData(endpoint+'settings')
  const [changes,set]=useState({})
  const [text,tell]=useState('')
  const [check,result]=useState()
  const [busy,setBusy]=useState(false)
  const [advanced,expand]=useState(false)
  const cfg={...base,...changes}
  const q=cfg.quiet_hours
  const update=(key,value)=>{set(old=>({...old,[key]:value}));tell('')}
  const edit=patch=>update('quiet_hours',{...q,...patch})
  const save=async()=>{
    setBusy(true)
    try {await post(endpoint+'settings',changes);tell('已保存。样式和静默时段在下次托管启动时生效')}catch(e){tell(e.message)}
    finally{setBusy(false)}
  }
  const inspect=async()=>{
    setBusy(true)
    try {result(await post(endpoint+'upgrade/check'))}catch(e){result({error:e.message})}
    finally{setBusy(false)}
  }
  const pick=async()=>{
    const choice=await window.pywebview.api.choose_repository()
    if(choice)update('agent_repo_dir',choice)
  }
  const mode = delegated ? '全权托管' : daily ? '日常自动' : {manual:'手动',semi:'半自动',full:'全自动'}[data.mode.autonomy]
  if(!base)return <Empty>{error || '正在读取设置…'}</Empty>
  return <div className="stack settings">
    <section className="card pad"><div className="flex"><h2>助手偏好</h2><small>当前托管模式　{mode || '暂无记录'}</small></div>
      <Option name="日常自动" hint="本次运行可自动发运单、简单回复和新好友开场白。货盘按平台只发一张 TOP30 图，平台不明须确认。私聊或单达人合作群主动问时可报标准 25% 佣金和直播机制。默认仅为归属唯一的无名群自动起名，可在配置中关闭。">
        <small style={{whiteSpace:"nowrap"}}>店主微信私聊发送「{daily?'关闭':'开启'}日常自动」</small></Option>
      <Option name="微信卡片样式"><Seg value={cfg.card_style} onChange={x=>update('card_style',x)}
        options={[{value:'clean',label:'极简'},{value:'compact',label:'紧凑'},{value:'verbose',label:'完整'}]}/></Option>
      <Option name="打开桌面端时启动助手" hint="微信网关就绪后自动启动，其他窗口已运行时只查看状态">
        <Switch label="自动启动" checked={cfg.auto_start_agent} onChange={x=>update('auto_start_agent',x)}/></Option>
      <Option name="静默时段" hint="微信中单独设置的时段优先生效，不在此处调整自动权限">
        <div className="actions">{q.enabled&&<><input type="time" aria-label="静默开始" value={q.start} onChange={e=>edit({start:e.target.value})}/>至
          <input type="time" aria-label="静默结束" value={q.end} onChange={e=>edit({end:e.target.value})}/></>}
          <Switch label="静默时段" checked={q.enabled} onChange={enabled=>edit({enabled})}/></div></Option>
      <Option name="助手仓库目录"><div className="actions paths"><input aria-label="助手仓库目录" value={cfg.agent_repo_dir} onChange={e=>update('agent_repo_dir',e.target.value)}/>
        {window.pywebview?.api && <button className="btn" onClick={pick}><FolderOpen/>选择</button>}</div></Option>
      <Option name="运行程序路径"><div className="paths"><input aria-label="运行程序路径" value={cfg.agent_python} onChange={e=>update('agent_python',e.target.value)}/></div></Option>
      <footer><small role="status">{text}</small><button className="btn primary" disabled={!Object.keys(changes).length || busy} onClick={save}>保存本机设置</button></footer>
    </section>
    <section className="card pad"><div className="flex"><h2>版本与兼容性</h2><button className="btn" disabled={busy} onClick={inspect}><ArrowsClockwise/>检查更新</button></div>
      <p>对照本机保存的远端版本，不联网、不安装更新。</p>
      {check && (check.error?<Notice>{check.error}</Notice>:<div className="report">
        <p>{check.revision?'当前版本 '+check.revision:'未识别仓库版本'}　{check.behind==null?'暂无可比较版本':check.behind?'落后 '+check.behind+' 次提交':'当前版本没有落后'}{check.dirty?' · 有未提交改动':''}</p>
        <p>微信网关　{check.gateway}</p><p>{check.configured?'已找到助手配置':'未找到助手配置'}　{check.config_changed?'助手配置有更改　':''}{check.changed?'桌面配置有外部修改　':''}
        {check.overrides?.length?'桌面单独设置了'+check.overrides.map(x=>x==='card_style'?'卡片样式':'静默时段').join('、'):'使用助手原有偏好'}</p>
      </div>)}
    </section>
    <details className="card pad" onToggle={e=>expand(e.currentTarget.open)}><summary>微信收发与网关参数</summary>{advanced && <GatewaySettings/>}</details>
    <button className="btn" onClick={openLogs}><TerminalWindow/>查看排错日志</button>
  </div>
}

import { useEffect, useRef, useState } from 'react'
import { X } from '@phosphor-icons/react'
import { get } from './api'

export const endpoint = '/api/agent/'
export function useData(path, interval = 0, refresh = 0) {
  const [data, set] = useState()
  const [error, fail] = useState('')
  useEffect(() => {
    if (!path) return
    let timer, ended = false
    async function load() {
      try {
        const result = await get(path)
        if (!ended) { set(result); fail('') }
      } catch (e) { if (!ended) fail(e.message) }
      if (interval && !ended) timer = setTimeout(load, interval)
    }
    load()
    return () => { ended = true; clearTimeout(timer) }
  }, [path, interval, refresh])
  return [data, error]
}
export function clock(at, full = false) {
  if (!at) return '暂无记录'
  const d = new Date(at * 1000)
  return (full ? d.toLocaleDateString('zh-CN') + ' ' : '') + d.toLocaleTimeString('zh-CN', {hour12:false})
}
export const ago = at => at ? Math.max(0, Math.floor(Date.now()/1000 - at)) + ' 秒前' : '等待首次连接'
export function Modal({title, close, wide, children}) {
  const ref = useRef()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
    <div><div className="flex modalTop"><h2>{title}</h2><button className="icon" aria-label="关闭" onClick={close}><X/></button></div>
    {children}</div>
  </dialog>
}
export const Badge = ({kind, children}) => <span className={'badge '+kind}><i/>{children}</span>
export const Empty = ({children}) => <div className="empty">{children}</div>
export const Notice = ({children}) => children ? <div role="alert" className="notice">{children}</div> : null

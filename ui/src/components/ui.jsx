import { useRef, useState } from 'react'
import { Info, Plus, X, WarningCircle, Warning } from '@phosphor-icons/react'

export function Field({ label, envKey, hint, error, warn, children, id, className = '' }) {
  return (
    <div className={`field ${className}`}>
      {(label || envKey) && (
        <div className="f-head">
          {label && (id ? <label htmlFor={id}>{label}</label> : <span className="f-name">{label}</span>)}
          {envKey && <span className="f-key">{envKey}</span>}
        </div>
      )}
      {children}
      {error ? <div className="f-err" role="alert">{error}</div> : warn ? <div className="f-warn">{warn}</div> : null}
      {hint && <div className="f-hint">{hint}</div>}
    </div>
  )
}

export function TextInput({ value, onChange, mono, ...rest }) {
  return (
    <input
      className={`input${mono ? ' mono' : ''}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      spellCheck={false}
      {...rest}
    />
  )
}

export function Switch({ checked, onChange, label, disabled, id }) {
  return (
    <button
      type="button" role="switch" id={id}
      className="switch"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  )
}

export function Seg({ options, value, onChange, small, label }) {
  return (
    <div className={`seg${small ? ' sm' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value} type="button"
          aria-pressed={String(o.value) === String(value) ? 'true' : 'false'}
          onClick={() => onChange(o.value)}
          title={o.title}
        >
          {o.label}{o.count !== undefined && <span className="n">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Chip editor; Enter adds (IME-safe), duplicates are ignored. */
export function ChipsInput({ value, onChange, placeholder = '输入后按回车添加', minItems = 0, allLabel, addLabel = '添加', split = true }) {
  const list = Array.isArray(value) ? value : []
  const [text, setText] = useState('')
  const composing = useRef(false)
  const add = () => {
    // Keywords may be pasted as a list; names (groups, contacts) are taken whole.
    const parts = (split ? text.split(/[,，]/) : [text]).map((s) => s.trim()).filter(Boolean)
    if (!parts.length) return
    const next = [...list]
    for (const p of parts) if (!next.includes(p)) next.push(p)
    onChange(next)
    setText('')
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="chips">
        {!list.length && allLabel && <span className="chip all">{allLabel}</span>}
        {list.map((item) => (
          <span className="chip" key={item}>
            <span title={item}>{item}</span>
            <button
              type="button" aria-label={`删除 ${item}`}
              disabled={list.length <= minItems}
              title={list.length <= minItems ? `至少保留 ${minItems} 个` : '删除'}
              onClick={() => onChange(list.filter((x) => x !== item))}
            ><X weight="bold" /></button>
          </span>
        ))}
      </div>
      <div className="chip-add">
        <input
          className="input" value={text} placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !composing.current && !e.nativeEvent.isComposing) { e.preventDefault(); add() }
          }}
        />
        <button type="button" className="btn" onClick={add} disabled={!text.trim()}><Plus weight="bold" />{addLabel}</button>
      </div>
    </div>
  )
}

export function Note({ kind = '', icon, children }) {
  const Ico = icon || (kind === 'warn' ? Warning : kind === 'need' ? WarningCircle : Info)
  return <div className={`note ${kind}`}><Ico weight="bold" /><div>{children}</div></div>
}

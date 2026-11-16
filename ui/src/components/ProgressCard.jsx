import { useState } from 'react'
import { CaretDown, CaretRight } from '@phosphor-icons/react'
import { fmtClock } from '../lib/relay'
import { MODE_TAGS, bossIntroduced } from '../lib/prm'
import { GO_LABELS, progressGroups } from '../lib/progress'
import { Card, Empty } from './ui'

// 进度表 (2026-11-16, the operator's design): the 合作单 page's top card, in three groups (lib/progress.js says what goes
// where). 要你处理的: one row per thing that waits, with who / what, one line of why, when, and a button that goes there
// (待审批, her deal card, the 「老板拉的群」 card, 登记达人). 进行中: a table of the creators under way (a row opens her deal
// card, as the full list's did). 刚加上、还没回的: closed at first, only its count; opened, compact rows. No notes field
// (declined for now). Display only. A table becomes stacked rows when the card is narrow (phone width).

export function ProgressCard({ d, openId, onOpen, onGo }) {
  const [freshOpen, setFreshOpen] = useState(false)
  if (!d) {
    return <Card title="进度表" eyebrow="PROGRESS" className="prm-progress"><Empty title="正在读取…" /></Card>
  }
  const { todo, going, fresh, stopped } = progressGroups(d)
  const sub = [`要你处理的 ${todo.length} 件`, `进行中 ${going.length} 位`, `刚加上、还没回的 ${fresh.length} 位`,
    stopped ? `已停用 ${stopped} 位（在下面的全部名单里）` : ''].filter(Boolean).join(' · ')
  return (
    <Card title="进度表" eyebrow="PROGRESS" className="prm-progress" sub={sub}>
      <div className="stack" style={{ gap: 18 }}>
        <section className="prm-pg prm-pg-todo" aria-label="要你处理的">
          <div className="prm-pg-head">
            <b>要你处理的</b><span className={`tag ${todo.length ? 'warn' : 'off'}`}>{todo.length}</span>
          </div>
          {todo.length
            ? <div className="prm-todo-list">{todo.map((t) => <TodoRow key={t.key} t={t} onGo={onGo} />)}</div>
            : <div className="prm-pg-empty">现在没有要你处理的事：草稿、提醒、等你选人的群出来时都列在这里。</div>}
        </section>

        <section className="prm-pg prm-pg-going" aria-label="进行中">
          <div className="prm-pg-head"><b>进行中</b><span className="dim">{going.length} 位 · 走得最远的在前</span></div>
          {going.length
            ? <ProgressTable rows={going} openId={openId} onOpen={onOpen} />
            : <div className="prm-pg-empty">{(d.parties || []).length
              ? '还没有进行中的达人：她回了话、寄了样，就会出现在这里。'
              : '还没有登记达人：在下面的「登记达人」里登记。'}</div>}
        </section>

        <section className="prm-pg prm-pg-fresh" aria-label="刚加上、还没回的">
          <button type="button" className="prm-pg-toggle" aria-expanded={freshOpen ? 'true' : 'false'}
            onClick={() => setFreshOpen((o) => !o)}>
            {freshOpen ? <CaretDown /> : <CaretRight />}<b>刚加上、还没回的</b><span className="dim">{fresh.length} 位</span>
            <span className="dim prm-pg-hint">{freshOpen ? '收起' : '点开看名单'}</span>
          </button>
          {freshOpen && (fresh.length
            ? <ProgressTable rows={fresh} openId={openId} onOpen={onOpen} compact />
            : <div className="prm-pg-empty">没有刚加上、还没回的达人。</div>)}
        </section>
      </div>
    </Card>
  )
}

/** One thing that waits: its tag, who / what, one line of why (the whole of it in the tooltip), when, the way there. */
function TodoRow({ t, onGo }) {
  return (
    <div className={`prm-todo${t.tone === 'need' ? ' need' : ''}`}>
      <span className={`tag ${t.tone === 'cy' ? 'dash' : t.tone}`}>{t.tag}</span>
      <div className="prm-todo-main">
        <div className="prm-todo-what"><b>{t.who}</b> {t.what}</div>
        <div className="prm-todo-why" title={t.why}>{t.why}</div>
      </div>
      <span className="prm-todo-at num dim">{t.at ? fmtClock(t.at) : '—'}</span>
      <button type="button" className="btn sm" onClick={() => onGo(t)}
        aria-label={`${t.who} ${t.what}：${GO_LABELS[t.go.to]}`}>{GO_LABELS[t.go.to]}<CaretRight /></button>
    </div>
  )
}

/** 进行中 (and, ``compact``, 刚加上、还没回的): one row per creator; the row (or its caret) opens her deal card. */
function ProgressTable({ rows, openId, onOpen, compact = false }) {
  return (
    <div className={`prm-ptable-wrap${compact ? ' compact' : ''}`}>
      <table className={`table prm-ptable${compact ? ' compact' : ''}`}>
        <thead>
          <tr>
            <th>达人</th>
            {compact ? <th>登记</th> : <th>到哪一步</th>}
            {!compact && <th>寄样</th>}
            <th>最后动静</th>
            <th>待办</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => <ProgressRow key={r.p.id} r={r} open={openId === r.p.id} onOpen={onOpen} compact={compact} />)}
        </tbody>
      </table>
    </div>
  )
}

function ProgressRow({ r, open, onOpen, compact }) {
  const { p, sample, last, todo } = r
  const deal = p.deal || {}
  const toggle = () => { if (deal.id) onOpen(p.id) }
  return (
    <tr className={`prm-prow${open ? ' open' : ''}`} onClick={toggle}>
      <td className="prm-pcell-who">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {deal.id && (
            <button type="button" className="icon-btn sm" aria-expanded={open ? 'true' : 'false'}
              aria-label={open ? `收起 ${p.name}` : `展开 ${p.name}`} onClick={(e) => { e.stopPropagation(); toggle() }}>
              {open ? <CaretDown /> : <CaretRight />}
            </button>
          )}
          <b>{p.name}</b>
          {p.auto && <span className="tag warn" title="新加的好友，机器人自动登记的（PRM_AUTO_REGISTER）">自动登记</span>}
          {bossIntroduced(p) && <span className="tag cy" title="老板拉群介绍给我们的达人（老板拉的群）">老板介绍</span>}
          {deal.mode && deal.mode !== 'copilot' && <span className={`tag ${MODE_TAGS[deal.mode] || ''}`}>{deal.mode_label}</span>}
        </div>
      </td>
      {compact ? (
        <td data-label="登记" className="num">{p.authorized_at ? fmtClock(p.authorized_at) : '—'}</td>
      ) : (
        <td data-label="到哪一步">
          {deal.stage_label || '—'}
          {deal.stage_proposal && deal.stage_proposal !== deal.stage && <div className="dim">AI 建议：{deal.stage_proposal_label}</div>}
        </td>
      )}
      {!compact && (
        <td data-label="寄样" title={sample.title}>
          {sample.known
            ? <><span className={sample.tone ? `prm-sample ${sample.tone}` : 'prm-sample'}>{sample.main}</span>
              {sample.sub && <div className="mono dim prm-sample-sub">{sample.sub}</div>}</>
            : <span className="dim">—</span>}
        </td>
      )}
      <td data-label="最后动静" title={last?.what || ''}>
        {last
          ? <><span className="num">{fmtClock(last.at)}</span>{last.who ? <span> · {last.who}</span> : last.what ? <div className="dim ellipsis prm-last-what">{last.what}</div> : null}</>
          : <span className="dim">—</span>}
      </td>
      <td data-label="待办" className="prm-pcell-todo" title={todo ? `${todo.what}：${todo.why}` : ''}>
        {todo ? <span className={todo.tone === 'need' ? 'f-err' : ''}>{todo.short || todo.what}</span> : <span className="dim">—</span>}
      </td>
    </tr>
  )
}

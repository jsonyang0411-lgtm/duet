import { useEffect, useRef, useState } from 'react'
import {
  ArrowClockwise, UserPlus, Prohibit, ArrowCounterClockwise, CaretDown, CaretRight, Eye, EyeSlash, Truck, Check, HandWaving,
  UsersThree, Copy, PencilSimple, Package, IdentificationCard, LinkSimple,
} from '@phosphor-icons/react'
import { useToast } from '../store/toast'
import { fmtClock } from '../lib/relay'
import {
  usePrm, partyAction, dealAction, revealNumbers, setupProblems, eventText, MODE_TAGS, ACTORS, DRAFT_NOTE_MAX, draftNoteText,
  CONFIRM_HINT,
  saveDraftNote, bossIntroduced,
} from '../lib/prm'
import { PageHead, Card, Note, Empty, Field, TextInput, TextArea, Select, Seg, Confirm } from './ui'
import { AdvancedFields } from './AdvancedPanel'
import { FriendAddPasteCard } from './FriendAddCard'
import { BossGroupsCard, othersLine } from './BossGroupsCard'
import { ProgressCard } from './ProgressCard'
import { navigate } from '../lib/router'

// 合作单: the creators whose private messages get drafted replies (PRM_COPILOT).
// Registering one here means the creator agreed to be contacted on WeChat; their
// messages then go, silently, to the Mac for a draft that waits in 待审批. A deal
// opens (below the card it was opened from, so it fits any width) into its stage, its mode (copilot /
// a person has it / paused), its 起草备注 for the Mac, the sample shipment, the numbers
// and the audit trail.
// 进度表 (2026-11-16, ProgressCard.jsx): the page's top card, in three groups (要你处理的 / 进行中 / 刚加上、还没回的);
// a row of 进行中 opens her deal card under it. The 「登记达人」 card and the full list (「全部名单」, every creator with
// 停用 / 恢复) are closed at first, one click away; 要你处理的's 「去登记」 opens the first, 「看群」 goes to the
// 「老板拉的群」 card.
// 自动模式 on (switched on 待审批): one warn line at the top says so.
// 老板拉的群 (PRM_BOSS_GROUPS): the card at the top (BossGroupsCard.jsx); a creator taken over from such a group is
// tagged 老板介绍 in the list, and her deal's 三方群 block says 老板拉的群 (``three_party.by`` "boss").
// 接手任何合作群 (2026-11-09): a group the admin linked by hand (「接群」 in WeChat) says 手动接的群 instead: in her 三方群
// block when it is her 三方群 (``by`` "manual": the boss is in it), else in a line of its own (``deal.linked_groups``) with
// 「不接了」 (deal action ``group_unlink``).

/** Scroll a card of this page into view and mark it for a moment (``.prm-flash``). */
function flash(selector) {
  const el = document.querySelector(selector)
  if (!el) return
  el.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  el.classList.remove('prm-flash')
  void el.offsetWidth                     // (restarts the mark when it is pressed twice)
  el.classList.add('prm-flash')
  setTimeout(() => el.classList.remove('prm-flash'), 1600)
}

export default function DealsPanel() {
  const { data, err, reload } = usePrm(6000)
  const [open, setOpen] = useState(null)            // {id, from: 'progress' | 'list'}: the deal card shown, and where
  const [registerOpen, setRegisterOpen] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const current = (data?.parties || []).find((p) => p.id === open?.id && p.deal?.id)
  const toggle = (from) => (id) => setOpen((o) => (o?.id === id ? null : { id, from }))
  const go = (t) => {
    if (t.go.to === 'review') navigate('review')
    else if (t.go.to === 'deal') setOpen({ id: t.go.id, from: 'progress' })
    else if (t.go.to === 'boss') flash('.prm-boss-groups')
    else if (t.go.to === 'register') { setRegisterOpen(true); setTimeout(() => flash('.prm-register'), 0) }
  }
  const card = current && <DealCard key={current.id} p={current} d={data} onClose={() => setOpen(null)} onDone={reload} />
  return (
    <div className="main-scroll scroll">
      <div className="page">
        <PageHead
          no="04" en="CREATORS" title="合作单"
          sub="登记达人的 wxid：他们的私聊不再自动回复，由 Mac 起草，运营在「待审批」里决定发不发"
          actions={<button type="button" className="btn sm" onClick={reload}><ArrowClockwise />刷新</button>}
        />
        {err && <Note kind="need">{err}</Note>}
        {setupProblems(data).map(([kind, text]) => <Note key={text} kind={kind}>{text}</Note>)}
        {data?.enabled && data?.auto_mode?.on && (
          <div className="prm-auto-note" style={{ marginBottom: 12 }}>
            <Note kind="warn">自动模式开着（{fmtClock(data.auto_mode.since)} 打开）：满足安全条件的草稿不经审批直接发给达人；在「待审批」页顶上关掉。</Note>
          </div>
        )}
        <ProgressCard d={data} openId={open?.id} onOpen={toggle('progress')} onGo={go} />
        {open?.from === 'progress' && card}
        <BossGroupsCard d={data} onDone={reload} />
        <RegisterCard d={data} onDone={reload} open={registerOpen} setOpen={setRegisterOpen} />
        <FriendAddPasteCard d={data} onDone={reload} />
        <PartiesCard d={data} open={open?.id} setOpen={toggle('list')} expanded={listOpen} setExpanded={setListOpen} onDone={reload} />
        {open?.from === 'list' && card}
        <div className="stack" style={{ gap: 12, marginTop: 16 }}>
          <AdvancedFields only={['prm']} onSaved={reload} />
        </div>
      </div>
    </div>
  )
}

/** 「展开」 / 「收起」 of a card that is closed at first (登记达人, 全部名单); ``what``: the card, for a screen reader. */
function Fold({ open, setOpen, what }) {
  return (
    <button type="button" className="btn sm" aria-expanded={open ? 'true' : 'false'} aria-label={`${open ? '收起' : '展开'}${what}`}
      onClick={() => setOpen(!open)}>{open ? <><CaretDown />收起</> : <><CaretRight />展开</>}</button>
  )
}

/** 登记达人, closed at first (2026-11-16: the 进度表 is the page's top; its 「去登记」 opens this when new friends wait). */
function RegisterCard({ d, onDone, open, setOpen }) {
  const fresh = (d?.candidates || []).filter((c) => c.new)
  const sub = open ? undefined : (fresh.length
    ? `新加的好友 ${fresh.length} 位还没登记；也可以手动填 wxid 登记`
    : '手动登记一位达人：填 wxid 和称呼，或从最近的私聊里选')
  return (
    <Card title="登记达人" eyebrow="REGISTER" className={`prm-register${open ? '' : ' prm-folded'}`} sub={sub}
      actions={<Fold open={open} setOpen={setOpen} what="登记达人" />}>
      {open && <RegisterForm d={d} onDone={onDone} />}
    </Card>
  )
}

function RegisterForm({ d, onDone }) {
  const toast = useToast()
  const [wxid, setWxid] = useState('')
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [douyin, setDouyin] = useState('')
  const [busy, setBusy] = useState(false)
  const withDouyin = !!d?.friend_add_status?.enabled          // 加百应达人微信 on: who she is on 抖音 (optional)
  // New friends first (src/wechat/new_friends.py: tagged, their greeting masked, how they came), then
  // the other recent private chats. Registering is a person's decision (a new friend may be a supplier
  // or an acquaintance), unless PRM_AUTO_REGISTER is on: then the bot registers every new friend itself
  // (tagged 自动登记 in the list below) and only those it left (a stopped one, an error) are offered here.
  const candidates = d?.candidates || []
  const fresh = candidates.filter((c) => c.new)
  const picked = candidates.find((c) => c.wxid === wxid.trim())
  const hours = d?.catchup_hours ?? 12
  const pick = (value) => {
    const c = candidates.find((x) => x.wxid === value)
    if (c) {
      setWxid(c.wxid); setName((n) => n || c.name)
      if (withDouyin && c.friend_add?.aweme_id) setDouyin(c.friend_add.aweme_id)   // 加微信: her 抖音号 comes along
    }
  }
  const add = async () => {
    setBusy(true)
    try {
      const r = await partyAction({ action: 'add', wxid: wxid.trim(), name: name.trim(), note: note.trim(),
        ...(withDouyin && douyin.trim() ? { douyin_id: douyin.trim() } : {}) })
      toast.ok(r?.catch_up
        ? `已登记 ${name.trim()}：加好友以来对方发的消息会合成一份草稿（还没说话就写一份开场白），在「待审批」里等你看过再发`
        : `已登记 ${name.trim()}`)
      setWxid(''); setName(''); setNote(''); setDouyin('')
      onDone()
    } catch (e) { toast.err(e.message) } finally { setBusy(false) }
  }
  return (
    <>
      <div className="stack" style={{ gap: 10 }}>
        {d?.enabled && d?.auto_register && (
          <Note kind="warn">
            新好友自动登记已打开（PRM_AUTO_REGISTER）：机器人认出的每个新加的好友都会自动登记成达人（下面的名单里标「自动登记」），
            加好友以来的消息合成一份草稿（还没说话的写一份开场白），在「待审批」里等人看过再发；之后的草稿和别的达人一样走自动发送门槛和下班时段自动回复。
            客户、快递、同事这些不是达人的人也会被登记：在下面点「停用」去掉，停用的不会再被自动登记。管理员和能用 cc 的人从不登记。
          </Note>
        )}
        {fresh.length > 0 && (
          <div className="stack prm-new-friends" style={{ gap: 8 }}>
            <b>新加的好友</b>
            {fresh.map((c) => (
              <div key={c.wxid} className="row prm-new-friend" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <span className="tag cy">新好友</span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div>
                    <b>{c.name}</b> <span className="mono dim">{c.wxid}</span>
                    {c.inactive && <span className="tag off" style={{ marginLeft: 6 }} title="登记过、又停用了：再登记就是重新启用">已停用</span>}
                    {c.friend_add && <span className="tag warn" style={{ marginLeft: 6 }}>{`${c.friend_add.level_label || '可能是她'}：百应的${c.friend_add.nickname || '达人'}（#${c.friend_add.id}）`}</span>}
                  </div>
                  <div className="dim">{c.how_label}{c.added_at ? ` · ${fmtClock(c.added_at)} 加上的` : ''}</div>
                  <div className={c.verify_text ? '' : 'dim'} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                    验证消息：{c.verify_text || '（没有）'}
                  </div>
                </div>
                <button type="button" className="btn sm" aria-label={`选 ${c.name}`} onClick={() => pick(c.wxid)}>选这个</button>
              </div>
            ))}
          </div>
        )}
        {candidates.length > 0 && (
          <Field label="从最近的私聊里选" hint="新加的好友排在最前面（标着「新好友」）；其余是机器人号最近有私聊的人（达人副驾驶打开、机器人运行后才有这个列表）">
            <Select value="" onChange={pick} aria-label="从最近的私聊里选"
              options={[{ value: '', label: '选一个…' }, ...candidates.map((c) => ({ value: c.wxid, label: `${c.new ? '新好友 · ' : ''}${c.name}（${c.wxid}）` }))]} />
          </Field>
        )}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <Field label="wxid" hint="对方的微信内部号，形如 wxid_xxx" className="grow">
            <TextInput mono value={wxid} onChange={setWxid} placeholder="wxid_xxx" aria-label="达人 wxid" />
          </Field>
          <Field label="称呼" hint="运营怎么称呼这位达人（最多 30 字）" className="grow">
            <TextInput value={name} onChange={setName} placeholder="比如：小美" aria-label="称呼" />
          </Field>
          <Field label="备注（可选）" className="grow">
            <TextInput value={note} onChange={setNote} placeholder="比如：618 防晒" aria-label="备注" />
          </Field>
          {withDouyin && (
            <Field label="抖音号（可选）" hint="知道她的抖音号就填：Mac 起草时按它带上邀约背景" className="grow">
              <TextInput mono value={douyin} onChange={setDouyin} placeholder="dy_xxx" aria-label="达人抖音号（可选）" />
            </Field>
          )}
        </div>
        {picked?.new && (
          <Note kind="warn">
            {`${picked.name} 是新加的好友（${picked.how_label || '说不清是怎么加的'}）。登记后，加好友以来对方发的消息（验证消息也算，`
              + `${hours > 0 ? `最多 ${hours} 小时内的` : '只算最近 5 分钟的'}）会合成一份草稿，在「待审批」里等人看过再发；`
              + '对方还没说过话（比如刚通过我们的好友申请），就写一份开场白，也是等人看过再发。不是达人（比如供应商、熟人）就不要登记。'}
          </Note>
        )}
        <Note>登记表示这位达人已同意由我们在微信上联系。登记后，对方的私聊不会再收到自动回复：机器人不回任何话，只在「待审批」里给运营一份草稿。</Note>
        <div><button type="button" className="btn primary" disabled={busy || !wxid.trim() || !name.trim()} onClick={add}><UserPlus />登记</button></div>
      </div>
    </>
  )
}

/** 全部名单 (the 「已登记的达人」 table as before: every creator, stopped ones too, with 停用 / 恢复), closed at first. */
function PartiesCard({ d, open, setOpen, expanded, setExpanded, onDone }) {
  const toast = useToast()
  const parties = d?.parties || []
  const stopped = parties.filter((p) => !p.active).length
  const toggle = async (p) => {
    try {
      await partyAction({ action: p.active ? 'disable' : 'enable', id: p.id })
      toast.ok(p.active ? `${p.name} 已停用：之后的消息不再起草` : `${p.name} 已恢复`)
      onDone()
    } catch (e) { toast.err(e.message) }
  }
  const sub = `已登记的达人 ${parties.length} 位${stopped ? `，其中已停用 ${stopped} 位` : ''}：停用 / 恢复在这里`
  return (
    <Card title="全部名单" eyebrow="DEALS" className={`prm-parties${expanded ? '' : ' prm-folded'}`} sub={d ? sub : undefined}
      actions={<Fold open={expanded} setOpen={setExpanded} what="全部名单" />}>
      {expanded && !d && <Empty title="正在读取…" />}
      {expanded && d && !parties.length && <Empty title="还没有登记达人">在上面的「登记达人」里填 wxid 和称呼，点「登记」。</Empty>}
      {expanded && parties.length > 0 && (
        <div className="scroll" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th style={{ width: 28 }} /><th>达人</th><th>阶段</th><th>模式</th><th>已确认的信息</th><th>要注意</th><th>最近消息</th><th /></tr></thead>
            <tbody>
              {parties.map((p) => {
                const deal = p.deal || {}
                const slots = Object.entries(deal.slots || {})
                const shown = open === p.id
                return (
                  <tr key={p.id} className={p.active ? '' : 'dim'}>
                    <td>
                      {deal.id && (
                        <button type="button" className="icon-btn sm" aria-expanded={shown ? 'true' : 'false'}
                          aria-label={shown ? `收起 ${p.name}` : `展开 ${p.name}`} onClick={() => setOpen(p.id)}>
                          {shown ? <CaretDown /> : <CaretRight />}
                        </button>
                      )}
                    </td>
                    <td>
                      <b>{p.name}</b>
                      {p.auto && <span className="tag warn" style={{ marginLeft: 6 }} title="新加的好友，机器人自动登记的（PRM_AUTO_REGISTER）；不是达人的点「停用」">自动登记</span>}
                      {bossIntroduced(p) && <span className="tag cy" style={{ marginLeft: 6 }} title="老板拉群介绍给我们的达人（老板拉的群，PRM_BOSS_GROUPS）：她在那个群里说的话起草，审过发到群里">老板介绍</span>}
                      <div className="mono dim">{p.wxid}</div>{p.note && <div className="dim">{p.note}</div>}{!p.active && <span className="tag off">已停用</span>}
                    </td>
                    <td>
                      {deal.stage_label || '—'}
                      {deal.stage_proposal && deal.stage_proposal !== deal.stage && <div className="dim">AI 建议：{deal.stage_proposal_label}</div>}
                    </td>
                    <td>
                      {deal.mode && <span className={`tag ${MODE_TAGS[deal.mode] || ''}`}>{deal.mode_label}</span>}
                      {deal.mode_until && <div className="dim">到 {fmtClock(deal.mode_until)}</div>}
                    </td>
                    <td className="ellipsis" style={{ maxWidth: 260 }} title={slots.map(([k, v]) => `${k}：${v}`).join('\n')}>
                      {slots.length ? slots.map(([k, v]) => `${k}：${v}`).join('；') : '—'}
                    </td>
                    <td>{deal.attention ? <span className="f-err">{deal.attention}</span> : '—'}</td>
                    <td className="num">{deal.last_message_at ? fmtClock(deal.last_message_at) : '—'}</td>
                    <td>
                      <button type="button" className="btn sm ghost" onClick={() => toggle(p)}>
                        {p.active ? <><Prohibit />停用</> : <><ArrowCounterClockwise />恢复</>}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

/** 「发选款链接」 (2026-11-13).  PRM_SAMPLE_SITE_TIERS (2026-11-18): the deal's ``site_tier`` says her 档位 and how many
 * hats her link may carry; a 10-hat link (二档 / 三档) asks first whether her conditions are settled; none: the button is
 * off and says what is missing, unless a click looks it up first (``ask``: the co-pilot's worker; the bot's answer then
 * says to click again in a minute).  Without ``site_tier`` (the switch off) the block is as before. */
function SiteLinkBlock({ p, busy, run }) {
  const deal = p.deal
  const tier = deal.site_tier
  const [asking, setAsking] = useState(false)
  const off = !p.active || deal.mode !== 'copilot'
  const send = () => run({ action: 'site_link' }, (out) => out.max
    ? `已请 Mac 建选款链接（最多选 ${out.max} 顶），带链接的那句话会出现在「待审批」里`
    : '已请 Mac 建选款链接，带链接的那句话会出现在「待审批」里')
  return (
    <div className="stack prm-site-link" style={{ gap: 6 }}>
      <b>发选款链接</b>
      <div className="f-hint">
        让她自己在网页上选样品、填收货信息：点「发选款链接」，Mac 给她建一个专属链接，带链接的那句话在「待审批」里等你看过再发，不会自动发。
        她提交以后，寄样单草稿会自己出现在「待审批」里（款是她自己在我们的目录里点的，不用对图），点一次「批准并执行」就建单并审核。
      </div>
      {tier && (tier.max > 0
        ? <div className="f-hint prm-site-tier">{tier.say}</div>
        : <div className={`${tier.ask ? 'f-hint' : 'f-err'} prm-site-tier`}>{tier.why}</div>)}
      <div>
        <button type="button" className="btn" disabled={busy || off || (tier && !(tier.max > 0) && !tier.ask)}
          onClick={() => (tier && tier.max > 3 ? setAsking(true) : send())}>
          <LinkSimple />发选款链接
        </button>
        {off && <span className="dim" style={{ marginLeft: 8 }}>{!p.active ? '已停用的达人不发' : '先恢复副驾驶'}</span>}
      </div>
      {asking && (
        <Confirm title={`给 ${p.name} 发最多选 ${tier.max} 顶的选款链接？`} confirmLabel="条件说定了，发链接" cancelLabel="再想想" busy={busy}
          onConfirm={() => { setAsking(false); send() }} onCancel={() => setAsking(false)}>
          {tier.say}。条件说没说定机器人核对不了：说定了再发。带链接的那句话还会在「待审批」里等你看过才发。
        </Confirm>
      )}
    </div>
  )
}

/** The opened deal, as its own card under the list (shown where the click was, at any width). */
function DealCard({ p, d, onClose, onDone }) {
  const ref = useRef(null)
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }) }, [])
  return (
    <div ref={ref} style={{ marginTop: 16 }}>
      <Card title={`${p.name} 的合作单`} eyebrow={`DEAL #${p.deal.id}`} className="prm-deal-card"
        sub={`${p.deal.stage_label || '—'} · ${p.deal.mode_label || ''}`}
        actions={<button type="button" className="btn sm ghost" onClick={onClose}><CaretDown />收起</button>}>
        <DealDetail p={p} d={d} onDone={onDone} />
      </Card>
    </div>
  )
}

function DealDetail({ p, d, onDone }) {
  const toast = useToast()
  const deal = p.deal
  const stages = d?.stages || {}
  const modes = d?.modes || {}
  const shipmentStates = d?.shipment_states || {}
  const [stage, setStage] = useState(deal.stage)
  const [carrier, setCarrier] = useState('')
  const [waybill, setWaybill] = useState('')
  const [status, setStatus] = useState(deal.shipment?.status || 'transit')
  const [numbers, setNumbers] = useState(null)
  const [busy, setBusy] = useState(false)
  // A change made elsewhere (AI suggestion adopted, a waybill, another console) shows up here.
  useEffect(() => setStage(deal.stage), [deal.stage])
  useEffect(() => setStatus(deal.shipment?.status || 'transit'), [deal.shipment?.status])
  // ``done``: the toast, or a function of the bot's answer that gives it (「不接了」: is the group read now)
  const run = async (body, done) => {
    setBusy(true)
    try {
      const out = await dealAction({ deal_id: deal.id, ...body })
      toast.ok(typeof done === 'function' ? done(out || {}) : done)
      onDone()
    } catch (e) { toast.err(e.message) } finally { setBusy(false) }
  }
  const runParty = async (body, done) => {
    setBusy(true)
    try {
      await partyAction(body)
      toast.ok(done)
      onDone()
    } catch (e) { toast.err(e.message) } finally { setBusy(false) }
  }
  const reveal = async () => {
    try {
      const r = await revealNumbers(p.id)
      setNumbers(r.numbers || [])
    } catch (e) { toast.err(e.message) }
  }
  return (
    <div className="stack prm-deal" style={{ gap: 14 }}>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="阶段" className="grow">
          <Select value={stage} onChange={setStage} aria-label={`${p.name} 的阶段`}
            options={Object.entries(stages).map(([k, v]) => ({ value: k, label: v }))} />
        </Field>
        <button type="button" className="btn" disabled={busy || stage === deal.stage} onClick={() => run({ action: 'stage', stage }, `已改成「${stages[stage]}」`)}><Check />改阶段</button>
        {deal.stage_proposal && deal.stage_proposal !== deal.stage && (
          <button type="button" className="btn primary" disabled={busy} onClick={() => run({ action: 'adopt' }, `已采纳：${deal.stage_proposal_label}`)}>采纳 AI 建议：{deal.stage_proposal_label}</button>
        )}
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <b>谁来回复</b>
          <Seg small value={deal.mode} label={`${p.name} 的模式`}
            onChange={(mode) => run({ action: 'mode', mode }, `已切换：${modes[mode]}`)}
            options={Object.entries(modes).map(([k, v]) => ({ value: k, label: v }))} />
          {deal.mode !== 'copilot' && (
            <button type="button" className="btn sm primary" disabled={busy} onClick={() => run({ action: 'mode', mode: 'copilot' }, '已恢复副驾驶')}>恢复副驾驶</button>
          )}
        </div>
        <div className="f-hint">
          {deal.mode === 'human' && `人工接管中${deal.mode_until ? `（到 ${fmtClock(deal.mode_until)} 自动恢复）` : ''}：达人的消息只记录、不起草，恢复后下一份草稿会带上这段时间双方说过的话。`}
          {deal.mode === 'paused' && '暂停中：达人的消息只记录、不起草，直到点「恢复副驾驶」。'}
          {deal.mode === 'copilot' && `副驾驶：Mac 起草，运营审批。你用这个微信号亲手回了达人，会自动切到人工接管 ${d?.takeover_min || 120} 分钟${d?.group_keep_copilot ? '（在机器人接手的群里亲手打的不算：副驾驶照常开着，她等审的群草稿会带上你的话重写）' : ''}。`}
        </div>
      </div>

      <DraftNoteBlock p={p} onDone={onDone} photoCheck={!!d?.draft_context} />

      {(!deal.last_message_at || deal.unanswered) && (
        <div className="stack prm-opening" style={{ gap: 6 }}>
          <b>开场白</b>
          {deal.last_message_at ? (
            <div className="f-hint">
              她说过话（比如加好友时的「我是…」），可我们还没正式回过她：她那份草稿没发，最多只有机器人自动回的「稍等」。
              点「写开场白」，Mac 按 kb 写我们正式的第一句（和别的开场白一样直接发货盘图），在「待审批」里等你看过再发。
            </div>
          ) : (
            <div className="f-hint">
              她还没跟我们说过话。点「写开场白」，Mac 按 kb 里的破冰写法写一句先打招呼的话，在「待审批」里等你看过再发。
              新加的好友通过以后一直没说话，系统会自己写一份，不用点；加好友过了很久才登记的，系统不知道她之前说没说过，不自己写，会留一条提示请你看一眼微信。
            </div>
          )}
          <div>
            <button type="button" className="btn" disabled={busy || !p.active || deal.mode !== 'copilot'}
              onClick={() => run({ action: 'opening' }, '已请 Mac 写开场白，写好会出现在「待审批」里')}>
              <HandWaving />写开场白
            </button>
            {(!p.active || deal.mode !== 'copilot') && <span className="dim" style={{ marginLeft: 8 }}>{!p.active ? '已停用的达人不写' : '先恢复副驾驶'}</span>}
          </div>
        </div>
      )}

      {/* 补发货盘 (the deal action huopan, 2026-11-04): send her the 货盘 again and ask which styles she likes */}
      <div className="stack prm-huopan" style={{ gap: 6 }}>
        <b>补发货盘</b>
        <div className="f-hint">
          聊过以后一直没下文、想再推一次款：点「补发货盘」，Mac 按 kb 写一两句，附上货盘图（对方是商务、助理时再加 Excel），问她看中哪几款，在「待审批」里等你看过再发（不会自动发）。
          7 天内发过货盘的不再发，Mac 会说哪天发过。
        </div>
        <div>
          <button type="button" className="btn" disabled={busy || !p.active || deal.mode !== 'copilot'}
            onClick={() => run({ action: 'huopan' }, '已请 Mac 写补发货盘的草稿，写好会出现在「待审批」里')}>
            <Package />补发货盘
          </button>
          {(!p.active || deal.mode !== 'copilot') && <span className="dim" style={{ marginLeft: 8 }}>{!p.active ? '已停用的达人不发' : '先恢复副驾驶'}</span>}
        </div>
      </div>

      {/* 发选款链接 (the deal action site_link, 2026-11-13): her link of the 选款网站; only while PRM_SAMPLE_SITE_MIN is on */}
      {d.sample_site?.min > 0 && <SiteLinkBlock p={p} busy={busy} run={run} />}

      {/* 直播手卡 (the deal action handcards, PRM_HANDCARDS, 2026-11-09): the Mac makes her cards, a person looks first */}
      {d?.handcards && <HandcardsBlock p={p} busy={busy} run={run} />}

      {d?.three_party?.enabled && <ThreePartyBlock p={p} d={d} busy={busy} run={run} />}
      {(deal.linked_groups || []).length > 0 && <LinkedGroups groups={deal.linked_groups} bg={d?.boss_groups} busy={busy} run={run} />}
      {(deal.unconfirmed_groups || []).length > 0 && <UnconfirmedGroups groups={deal.unconfirmed_groups} busy={busy} run={run} />}
      {deal.reach && <ReachLine reach={deal.reach} />}

      <div className="stack" style={{ gap: 6 }}>
        <b>寄样</b>
        {deal.shipment
          ? <div><Truck style={{ verticalAlign: -2 }} /> {deal.shipment.carrier} <span className="mono">{deal.shipment.waybill}</span> · {deal.shipment_status_label}</div>
          : <div className="dim">还没有运单号。</div>}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="快递公司"><TextInput value={carrier} onChange={setCarrier} placeholder="顺丰" aria-label={`${p.name} 的快递公司`} /></Field>
          <Field label="运单号" className="grow"><TextInput mono value={waybill} onChange={setWaybill} placeholder="SF1234567890123" aria-label={`${p.name} 的运单号`} /></Field>
          <button type="button" className="btn primary" disabled={busy || !carrier.trim() || !waybill.trim()}
            onClick={() => run({ action: 'shipment', carrier: carrier.trim(), waybill: waybill.trim() }, '已记下运单号，发货通知草稿在「待审批」里')}>
            填运单号并起草发货通知
          </button>
        </div>
        {deal.shipment && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Field label="物流状态">
              <Select value={status} onChange={setStatus} aria-label={`${p.name} 的物流状态`}
                options={Object.entries(shipmentStates).map(([k, v]) => ({ value: k, label: v }))} />
            </Field>
            <button type="button" className="btn" disabled={busy} onClick={() => run({ action: 'shipment_status', status }, `物流已更新：${shipmentStates[status]}`)}>更新物流</button>
          </div>
        )}
        {(deal.purged_at || deal.purge_due_at) && (
          <div className="f-hint">
            {deal.purged_at && `收件信息已在 ${fmtClock(deal.purged_at)} 按规定清除（地址只留省市，号码只留打码的）。`}
            {deal.purge_due_at && `${deal.delivered_at && !deal.purged_at ? `${fmtClock(deal.delivered_at)} 签收；` : ''}`
              + `${fmtClock(deal.purge_due_at)} 后自动清除收件信息（地址、手机号、证件号）；签收满 90 天或 90 天没有动静就清。`}
          </div>
        )}
      </div>

      {deal.links?.length > 0 && (
        <div className="stack prm-links" style={{ gap: 6 }}>
          <b>抖音号</b>
          {deal.links.map((l) => (
            <div key={l.account} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>{l.source === 'friend_add' ? '来自百应邀约' : '登记时填的'}：抖音号 <span className="mono">{l.account}</span>
                {l.add_id ? `（加微信 #${l.add_id}）` : ''}{l.invited_at ? `，${String(l.invited_at).slice(5, 16).replace('T', ' ')} 发卡` : ''}</span>
              <button type="button" className="btn sm ghost" disabled={busy}
                onClick={() => runParty({ action: 'unlink', id: p.id, account: l.account }, `已取消关联 ${l.account}`)}>取消关联</button>
            </div>
          ))}
        </div>
      )}

      {(p.has_numbers || deal.legend?.length > 0) && (
        <div className="stack" style={{ gap: 6 }}>
          <b>号码</b>
          {deal.legend?.length > 0 && <div className="f-hint">{deal.legend.map((l) => `${l.token} = ${l.masked}`).join('；')}</div>}
          {numbers
            ? (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {numbers.length ? numbers.map((n) => <span key={n.token} className="tag mono">{n.token} {n.cleared ? '（已清除）' : n.value}</span>) : '没有号码'}
                <button type="button" className="btn sm ghost" onClick={() => setNumbers(null)}><EyeSlash />隐藏</button>
              </div>
            )
            : <div><button type="button" className="btn sm" onClick={reveal}><Eye />显示完整号码</button> <span className="dim">每次查看都会记下来</span></div>}
        </div>
      )}

      {deal.events?.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <b>操作记录</b>
          {deal.events.map((ev) => (
            <div key={ev.id} className="prm-event">
              <span className="num dim">{fmtClock(ev.at)}</span> <span className="dim">{ACTORS[ev.actor] || ev.actor}</span> {eventText(ev, stages, modes, shipmentStates)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** 起草备注 (the deal action draft_note, 2026-10-31): what the operators tell the Mac about this creator, say her WeChat
 *  signature's 「直接发链接和 brief、不接语音」. Every draft of hers follows it, the 开场白 too; unlike her 备注 (which the
 *  bot writes for a friend it registered) only an operator writes it. Saved empty, it is cleared; an error stays here.
 *  ``photoCheck`` (PRM_DRAFT_CONTEXT on, ``draft_context`` of GET /api/prm): the hint that a held hat is confirmed with
 *  「对过图了」 on its draft, never in the note. */
function DraftNoteBlock({ p, onDone, photoCheck }) {
  const toast = useToast()
  const saved = p.deal.draft_note || ''
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(saved)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!editing) setText(saved) }, [saved, editing])
  const length = draftNoteText(text).length
  const hint = '写给 Mac 起草时看的，比如她签名里的要求：直接发链接和 brief、不接语音'
  const cancel = () => { setEditing(false); setText(saved); setError('') }
  const save = async () => {
    if (length > DRAFT_NOTE_MAX) { setError(`起草备注最多 ${DRAFT_NOTE_MAX} 个字（现在 ${length} 个）`); return }
    setBusy(true)
    try {
      await saveDraftNote(p.deal.id, text)
      toast.ok(length ? '起草备注已保存：之后她的草稿都照它写' : '起草备注已清掉')
      setEditing(false)
      setError('')
      onDone()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="stack prm-draft-note" style={{ gap: 6 }}>
      <b>起草备注</b>
      {/* PRM_DRAFT_CONTEXT only (review C-8): with the switch off no sample order holds a hat for photos */}
      {photoCheck && <span className="f-hint prm-confirm-hint">{CONFIRM_HINT}</span>}
      {editing ? (
        <>
          <Field hint={`${hint}。空着保存就是清掉。`} error={error}>
            <TextArea value={text} rows={3} aria-label={`${p.name} 的起草备注`} aria-invalid={error ? 'true' : undefined}
              placeholder="比如：直接发链接和 brief，感兴趣的会回复；勿催视频，不接语音"
              onChange={(value) => { setText(value); setError('') }} />
          </Field>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn primary" disabled={busy} onClick={save}><Check />保存</button>
            <button type="button" className="btn" disabled={busy} onClick={cancel}>取消</button>
            <span className={length > DRAFT_NOTE_MAX ? 'f-err' : 'dim'}>{length}/{DRAFT_NOTE_MAX} 字</span>
          </div>
        </>
      ) : (
        <>
          <div className={saved ? '' : 'dim'} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{saved || '（没有）'}</div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn sm" onClick={() => setEditing(true)}><PencilSimple />{saved ? '改备注' : '写备注'}</button>
            <span className="f-hint">{hint}</span>
          </div>
        </>
      )}
    </div>
  )
}

/** 接手任何合作群 (2026-11-09): the groups the admin linked to her by hand that are not her 三方群 (no boss in them, or
 *  her deal has a 三方群 of its own): each says it is drafted in, and 「不接了」 stops it (deal action ``group_unlink``).
 *  One the bot's own scan linked (群自己接上, ``auto``) says so. */
function LinkedGroups({ groups, bg, busy, run }) {
  return (
    <div className="stack prm-linked-groups" style={{ gap: 6 }}>
      <b>手动接的群</b>
      {groups.map((g) => (
        <div key={g.chat} className="row prm-linked-group" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span><UsersThree style={{ verticalAlign: -2 }} /> 「{g.name || '（没有群名）'}」（{fmtClock(g.at)} {g.auto ? '机器人自动接的' : '接手'}）</span>
          <span className="f-hint">她在群里说的话照常起草，回复发在群里，群里的人都看得到；{othersLine(bg)}</span>
          <button type="button" className="btn sm ghost" disabled={busy}
            onClick={() => run({ action: 'group_unlink', chat: g.chat }, `记下了：「${g.name || '这个群'}」不接了，群里的话不再起草`)}>不接了</button>
        </div>
      ))}
    </div>
  )
}

/** PRM_REACH_LAST_SPOKE (2026-11-11; a creator with a linked group): where what the bot starts itself for her would go now
 *  (a shipping notice, a 专属佣金 step, 写开场白 / 补发货盘 / 做手卡, 签收后问一句) and why (``deal.reach``). */
const REACH_KINDS = '机器人主动发的消息（发货通知、专属佣金、写开场白、补发货盘、做手卡、签收后问一句）'
function reachText(r) {
  if (!r) return ''
  if (r.where === 'none') return `${REACH_KINDS}现在发不出去：她不是我们的微信好友，也不在接手的群里了。`
  if (r.where === 'group') {
    const why = r.why === 'last_spoke' ? '她那边最近是在这个群里说的话' : '她没有和我们的私聊'
    return `${REACH_KINDS}现在发在群「${r.name || '（没有群名）'}」里：${why}，群里的人都看得到。`
  }
  const why = r.why === 'unknown' ? '机器人现在读不出她有没有私聊，先按私聊算' : r.why === 'never' ? '她还没说过话' : r.why === 'elsewhere' ? '她最近说话的那个群机器人现在不在里面起草（她退了群，或者群不接了）'
    : '她最近是在私聊里说的话'
  return `${REACH_KINDS}现在发在她的私聊里：${why}。`
}

/** 群自己接上 (review 2026-11-11 #2): a group the scan linked by itself that nobody confirmed: every draft there waits;
 *  「是她的群」 confirms it (deal action ``group_confirm``; the admin's 「确认接群 群名」 and a draft sent by a person do too).
 *  老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK, 2026-11-13): a 老板拉的群 the scan took over by choosing whom the deal
 *  hangs on (``picked``: why) is one too; who it hangs on is changed on the 老板拉的群 card at the page's top. */
function UnconfirmedGroups({ groups, busy, run }) {
  return (
    <div className="stack prm-unconfirmed-groups" style={{ gap: 6 }}>
      {groups.map((g) => (
        <div key={g.chat} className="row prm-unconfirmed-group" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="f-hint">{g.picked
            ? `「${g.name || '（没有群名）'}」是机器人自己选人接手的老板拉的群（${g.picked}），还没人确认：确认以前这个群的草稿都等你看过再发；挂错了人到页顶「老板拉的群」里改挂。`
            : `「${g.name || '（没有群名）'}」是机器人自动接的，还没人确认是她的群：确认以前这个群的草稿都等你看过再发。`}</span>
          <button type="button" className="btn sm" disabled={busy}
            onClick={() => run({ action: 'group_confirm', chat: g.chat }, `记下了：「${g.name || '这个群'}」是她的群`)}>是她的群</button>
        </div>
      ))}
    </div>
  )
}

function ReachLine({ reach }) {
  return <div className="f-hint prm-reach">{reachText(reach)}</div>
}

// 做手卡 (PRM_HANDCARDS): the products of her latest 抖店 sample order the bot made are ticked; other 抖店 product ids may be
// typed; none at all: the Mac takes the ones she picked from her case file (or makes none and says why).
function HandcardsBlock({ p, busy, run }) {
  const deal = p.deal
  const order = deal.card_items
  const fromOrder = order?.shop === 'dy' ? order.items : []
  const [ticked, setTicked] = useState(() => fromOrder.map((i) => i.item_id))
  const [extra, setExtra] = useState('')
  const items = [...new Set([...ticked, ...extra.split(/[\s,，、;；]+/).filter(Boolean)])]
  const off = !p.active || deal.mode !== 'copilot'
  const tick = (id, on) => setTicked((t) => (on ? [...t, id] : t.filter((x) => x !== id)))
  return (
    <div className="stack prm-handcards" style={{ gap: 6 }}>
      <b>直播手卡</b>
      <div className="f-hint">
        她要上播、要手卡：点「做手卡」，Mac 照老板模板把勾上的款做成图片版手卡（一款一张，价格、尺码、颜色按商品目录，库存写「充足」），
        附在草稿里，在「待审批」里等你看过再发（不会自动发）。什么都不勾、不填，Mac 按案卷里她选的款做。
      </div>
      {order && order.shop !== 'dy' && <div className="dim">她最近的寄样单是小红书店的：手卡只做抖店的款，在下面填抖店的商品 ID。</div>}
      {fromOrder.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <span className="dim">她最近的寄样单{order.order ? ` ${order.order}` : ''}（{fmtClock(order.at)}）里的款：</span>
          {fromOrder.map((i) => (
            <label key={i.item_id} className="row" style={{ gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={ticked.includes(i.item_id)} aria-label={`做手卡：商品 ${i.item_id}`}
                onChange={(e) => tick(i.item_id, e.target.checked)} />
              <span className="mono">{i.item_id}</span>{i.skus > 0 && <span className="dim">（寄了 {i.skus} 个 SKU）</span>}
            </label>
          ))}
        </div>
      )}
      <Field label="其他商品 ID（抖店，空格隔开）">
        <TextInput mono value={extra} onChange={setExtra} placeholder="3000000000000000001" aria-label={`${p.name} 做手卡的其他商品 ID`} />
      </Field>
      <div>
        <button type="button" className="btn" disabled={busy || off}
          onClick={() => run({ action: 'handcards', items }, items.length
            ? `已请 Mac 做 ${items.length} 款手卡，做好会出现在「待审批」里`
            : '已请 Mac 按案卷里她选的款做手卡，做好会出现在「待审批」里')}>
          <IdentificationCard />做手卡
        </button>
        {off && <span className="dim" style={{ marginLeft: 8 }}>{!p.active ? '已停用的达人不做' : '先恢复副驾驶'}</span>}
      </div>
    </div>
  )
}

/** 三方群 (src/prm/three_party.py, 2026-10-30): 「拉三方群」 makes the group in this PC's WeChat (her and PRM_GROUP_WITH,
 *  picked in 「发起群聊」 and read back before 「完成」; nothing is said in it and it is not renamed: the suggested name is
 *  there to copy); 「先试一下」 picks them and cancels.  A run that may or may not have made it asks 「建好了 / 没建成」.
 *  A group the boss made with her and us (``by`` "boss", 老板拉的群, PRM_BOSS_GROUPS) is hers already: it says so and what
 *  the bot does there (her lines drafted, sent in the group), without the name to copy (the boss named it); one the admin
 *  linked by hand (``by`` "manual", 接手任何合作群) says 手动接的群 the same way.  Both have 「不接了」 (deal action
 *  ``group_unlink`` without a chat, 2026-11-09): no more drafting there, it stays her 三方群, read only (「群已经不在了」 is for
 *  a group that is gone). */
function ThreePartyBlock({ p, d, busy, run }) {
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const tp = d.three_party || {}
  const g = p.deal.three_party || {}
  const names = (tp.with || []).join('、')
  const suggested = String(tp.name_template || '{昵称}').replace('{昵称}', p.name)
  const working = tp.busy === p.deal.id
  const making = g.state === 'creating'
  const why = tp.why || (!p.active ? '已停用的达人不拉群' : '') || (tp.busy && !working ? '另一个群正在建，等它好了再点' : '')
  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(suggested)
      toast.ok(`群名已复制：在手机微信里打开这个群 › 群聊名称，粘贴「${suggested}」`)
    } catch { toast.err(`没能放进剪贴板：群名是「${suggested}」`) }
  }
  const tried = g.tried
  const gone = (
    <button type="button" className="btn sm ghost" disabled={busy}
      onClick={() => run({ action: 'group_none' }, '记下了：这位达人现在没有三方群')}>群已经不在了</button>
  )
  // 「不接了」 (2026-11-09): the toast says what the bot answered (``reading``: this PC reads the group now); a 老板拉的群
  // with PRM_BOSS_GROUPS off is not drafted in anyway (the bot would refuse): no button then
  const unlinked = (out) => (out.reading
    ? '记下了：这个群不接了，群里她的话不再起草；它还是她的三方群，机器人只读'
    : '记下了：这个群不接了，群里她的话不再起草；它还是她的三方群，这台电脑读不了群，群里的话交不到她私聊的草稿')
  const unlink = (
    <button type="button" className="btn sm ghost" disabled={busy}
      onClick={() => run({ action: 'group_unlink' }, unlinked)}>不接了</button>
  )
  const bossOn = !!d?.boss_groups?.enabled
  return (
    <div className="stack prm-group" style={{ gap: 6 }}>
      <b>三方群</b>
      {g.state === 'created' && g.by === 'boss' && (
        <>
          <div><UsersThree style={{ verticalAlign: -2 }} /> 老板拉的群（{fmtClock(g.at)} 发现）{g.chat_name ? `：微信里叫「${g.chat_name}」` : ''}</div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="f-hint">老板把她和我们拉进了这个群，之后由我们跟她对接：她在群里说的话照常起草，回复发在群里，老板也看得到；{othersLine(d?.boss_groups, { boss: true })}群里的话也会交给她私聊的草稿。{bossOn ? '「不接了」：不再起草，它还是她的三方群，机器人只读。' : ''}</span>
            {bossOn && unlink}
            {gone}
          </div>
        </>
      )}
      {g.state === 'created' && g.by === 'manual' && (
        <>
          <div><UsersThree style={{ verticalAlign: -2 }} /> {g.why === '自动接的群' ? '自动接的群' : '手动接的群'}（{fmtClock(g.at)} 接手）{g.chat_name ? `：微信里叫「${g.chat_name}」` : ''}</div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="f-hint">{g.why === '自动接的群' ? '群里只有她一位登记过的达人，机器人自己接手了这个群' : '运营在微信里接手了这个群（「接群」）'}：她在群里说的话照常起草，回复发在群里，群里的人都看得到；{othersLine(d?.boss_groups, { boss: true })}群里的话也会交给她私聊的草稿。「不接了」：不再起草，它还是她的三方群，机器人只读。</span>
            {unlink}
            {gone}
          </div>
        </>
      )}
      {g.state === 'created' && g.by !== 'boss' && g.by !== 'manual' && (
        <>
          <div><UsersThree style={{ verticalAlign: -2 }} /> 三方群已建好（{fmtClock(g.at)}{g.made ? '' : '，手动标的'}）{g.chat_name ? `：微信里叫「${g.chat_name}」` : ''}</div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="f-hint">建议在手机微信里把群名改成「{suggested}」（机器人不改群名，也不在群里说话）。</span>
            <button type="button" className="btn sm" onClick={copyName}><Copy />复制群名</button>
            {gone}
          </div>
          {g.reading
            ? <div className="f-hint prm-group-reading">机器人在读这个群（只读，不在群里说话）：群里谁说了什么，会交给她私聊的草稿，群里谈定的以群里为准。</div>
            : <div className="f-hint prm-group-reading">{g.made ? '这台电脑读不了群' : '机器人不知道这是哪个群（手动标的）'}，读不到群里的话：群里谈定了什么，写进这张合作单的「起草备注」，她私聊的草稿才知道。</div>}
        </>
      )}
      {g.state === 'unsure' && (
        <>
          <Note kind="warn">不确定建没建成：{g.why}</Note>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={busy} onClick={() => run({ action: 'group_made' }, '记下了：三方群建好了')}><Check />建好了</button>
            <button type="button" className="btn" disabled={busy} onClick={() => run({ action: 'group_none' }, '记下了：没建成，可以再拉一次')}>没建成</button>
          </div>
        </>
      )}
      {(making || working) && (
        <Note kind="warn">{making ? '正在这台电脑的微信里建群' : '正在试（不建群）'}：大约半分钟，请别动键盘鼠标。</Note>
      )}
      {(!g.state || g.state === 'failed') && !working && (
        <>
          {g.state === 'failed' && <Note kind="need">上次没建成：{g.why}</Note>}
          <div className="f-hint">
            谈到寄样时拉三方群：机器人在这台电脑微信的「发起群聊」里搜她和 {names}，各自恰好搜到一个才勾上，读一遍已选的人没错才点「完成」。
            它不在群里说话，也不改群名。第一次用之前可以先点「先试一下」：勾上再取消，不建群。
          </div>
          {tried && (
            <div className={tried.ok ? 'f-hint' : 'f-err'}>{fmtClock(tried.at)} 试过：{tried.message}</div>
          )}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn primary" disabled={busy || !!why} onClick={() => setAsking(true)}><UsersThree />拉三方群</button>
            <button type="button" className="btn" disabled={busy || !!why} onClick={() => run({ action: 'group_try' }, '在试了：大约半分钟，别动键盘鼠标')}>先试一下（不建群）</button>
            <button type="button" className="btn sm ghost" disabled={busy}
              onClick={() => run({ action: 'group_made' }, '记下了：三方群建好了')}>已经手动建好了</button>
            {why && <span className="dim">{why}</span>}
          </div>
        </>
      )}
      {asking && (
        <Confirm title={`给 ${p.name} 拉三方群？`} confirmLabel="拉群" cancelLabel="再想想" busy={busy}
          onConfirm={() => { setAsking(false); run({ action: 'group' }, '开始建群了：大约半分钟，别动键盘鼠标') }}
          onCancel={() => setAsking(false)}>
          机器人会在这台电脑的微信里点「+」›「发起群聊」，搜她在微信里的名字和 {names}，各自恰好搜到一个才勾上，读一遍已选的人没错才点「完成」。
          接下来大约半分钟它会操作微信窗口，请别动键盘鼠标。点一次只建一个群，不会自动重试。机器人不会在群里说话；
          群建好以后，请在手机上把群名改成「{suggested}」。
        </Confirm>
      )}
    </div>
  )
}

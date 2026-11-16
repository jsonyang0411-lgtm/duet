import { fmtClock } from './relay'
import { handSampleLine, inGroup } from './prm'

// 进度表 (the 合作单 page's top card, 2026-11-16; the operator chose the design): what GET /api/prm already carries,
// sorted into three groups. Display only: nothing here changes a stage or what the bot does.
//   要你处理的 — one row per thing that waits for a person (``todoItems``), each with where to go for it;
//   进行中 — the creators who wrote to us, are past the greeting or have a sample order (``progressGroups``);
//   刚加上、还没回的 — never wrote, still at the start (a deal starts at 意向沟通 when she is registered), no sample order.
// Stopped creators are in none of them (the full list below has them).

/** How far along a stage is: 进行中 lists the furthest first; 搁置 and 结案 come after every open one. */
export const STAGE_RANK = {
  new: 0, talk: 1, agreed: 2, address: 3, to_ship: 4, shipped: 5, transit: 6, ship_error: 6, delivered: 7,
  brief: 8, draft: 9, revise: 10, published: 11, hold: -1, closed: -2,
}
/** The stages a creator who never wrote counts as just added at (registering her opens a deal at 意向沟通). */
const START_STAGES = ['new', 'talk']
/** Stages that say the sample went out though the bot knows no order or waybill (an operator set them). */
const SHIPPED_STAGES = ['shipped', 'transit', 'delivered', 'ship_error']

/** Where a row of 要你处理的 takes the operator, and its button's words. */
export const GO_LABELS = { review: '去待审批', deal: '打开合作单', boss: '看群', register: '去登记' }
const REVIEW = { to: 'review' }

const groupName = (g) => `「${g?.name || '没有群名'}」`
/** "SF…0123": a waybill or an order number shortened for the table (the whole one is in its tooltip). */
export function shortNo(no) {
  const s = String(no || '')
  if (s.length <= 8) return s
  const head = /^[A-Za-z]+/.exec(s)
  return `${head ? head[0] : ''}…${s.slice(-4)}`
}
/** Her deal's notices less what other rows say already (their texts), the separators tidied ('' = nothing left). */
function leftover(text, said) {
  let rest = String(text || '')
  for (const t of said) if (t) rest = rest.split(t).join('')
  return rest.split('；').map((s) => s.trim()).filter(Boolean).join('；')
}
/** What a waiting draft is, in the 待审批 page's words. */
function draftKind(pk) {
  const what = pk.channel === 'buyin' ? '百应私信' : pk.platform ? (pk.platform.label || '平台动作') : pk.opening ? '开场白'
    : pk.huopan ? '补发货盘' : pk.handcards ? '手卡' : pk.signed ? '签收后问一句' : (pk.kind_label || '回复')
  return inGroup(pk) ? `群里的${what}` : what
}

/** 要你处理的: every thing that waits for a person, the most pressing kind first, the oldest first within a kind. A
 *  row: ``{key, tag, tone, who, what, why, at, go: {to, id?}, partyId?}`` (``short``: the line 进行中 shows for her). */
export function todoItems(d) {
  if (!d) return []
  const parties = d.parties || []
  const out = []
  const add = (rank, item) => out.push({ rank, ...item })
  const partyOfDeal = new Map(parties.filter((p) => p.deal?.id).map((p) => [p.deal.id, p]))

  // red platform actions (the 待审批 page lists them until 我已处理)
  for (const pk of d.platform_alerts || []) {
    add(0, { key: `pf:${pk.id}`, tag: '平台动作', tone: 'need', partyId: pk.party_id, who: pk.party_name,
      what: `${pk.platform?.label || '平台动作'}要人工处理`, why: pk.error || '平台动作没有核验成功，回复没有发给达人',
      at: pk.platform?.execution?.finished_at || pk.decided_at || pk.created_at, go: REVIEW })
  }

  // groups that wait for a person: the 「老板拉的群」 card's, and the deals' own
  const bg = d.boss_groups || {}
  if (bg.enabled) {
    for (const g of bg.pending || []) {
      add(1, { key: `bg:${g.chat}`, tag: '老板拉的群', tone: 'warn', who: groupName(g),
        what: g.why ? '机器人没自己接手，要你看一眼' : '要你选群里哪个是她', why: g.why || '群里不止一个人可能是她：选了机器人才接手',
        at: g.found_at, go: { to: 'boss' } })
    }
  }
  for (const g of bg.manual || []) {
    const scan = g.by === 'scan'
    add(1, { key: `ask:${g.chat}`, tag: scan ? '合作群' : '接群', tone: 'warn', who: groupName(g),
      what: scan ? '机器人问这个群是哪位达人的' : g.rehook ? '你发的「接群」：改挂到谁' : '你发的「接群」：选群里哪个是达人',
      why: g.why || (g.until ? `${fmtClock(g.until)} 前有效` : '在卡片上选'), at: null, go: { to: 'boss' } })
  }
  const picked = new Set()
  for (const g of bg.picked || []) {
    picked.add(g.chat)
    add(1, { key: `pick:${g.chat}`, tag: '老板拉的群', tone: 'warn', partyId: partyOfDeal.get(g.deal_id)?.id, who: groupName(g),
      what: '机器人自己选人接手的，还没确认',
      why: `合作单「${g.call || '—'}」挂在「${g.hook?.name || '没有名字'}」身上${g.how ? `（${g.how}）` : ''}：确认以前这个群的草稿都等你看`,
      at: null, go: { to: 'boss' }, short: '群还没确认' })
  }
  for (const p of parties) {
    if (!p.active || !p.deal) continue
    for (const g of p.deal.unconfirmed_groups || []) {
      if (picked.has(g.chat)) continue
      add(2, { key: `uc:${p.id}:${g.chat}`, tag: '群', tone: 'warn', partyId: p.id, who: p.name,
        what: g.picked ? '机器人自己选人接手的群还没确认' : '机器人自动接的群，还没确认是她的群',
        why: `${groupName(g)}：确认以前这个群的草稿都等你看过再发`, at: null, go: { to: 'deal', id: p.id }, short: '群还没确认' })
    }
    if (p.deal.three_party?.state === 'unsure') {
      add(2, { key: `tp:${p.id}`, tag: '三方群', tone: 'warn', partyId: p.id, who: p.name, what: '不确定三方群建没建成',
        why: p.deal.three_party.why || '在合作单里点「建好了」或「没建成」', at: p.deal.three_party.at, go: { to: 'deal', id: p.id } })
    }
  }
  for (const a of d.group_alerts || []) {
    add(2, { key: `gl:${a.deal_id}:${a.chat}`, tag: '群', tone: 'warn', partyId: a.party_id, who: a.party_name,
      what: '不接的群里还有话没回', why: a.text, at: a.at, go: REVIEW })
  }

  // drafts waiting in 待审批: one row per creator
  const waiting = new Map()
  for (const pk of d.pending || []) {
    if (pk.status !== 'pending') continue
    waiting.set(pk.party_id, [...(waiting.get(pk.party_id) || []), pk])
  }
  for (const [pid, list] of waiting) {
    const flagged = list.find((pk) => pk.needs_attention && pk.reason)
    add(3, { key: `dr:${pid}`, tag: '草稿', tone: 'cy', partyId: pid, who: list[0].party_name,
      what: `${list.length} 份草稿等你审`,
      why: [...new Set(list.map(draftKind))].join('、') + (flagged ? `；要注意：${flagged.reason}` : ''),
      at: Math.min(...list.map((pk) => pk.created_at || Infinity)), go: REVIEW })
  }

  // holding lines the night window (or 自动模式) sent for drafts the model flagged
  for (const a of d.night_alerts || []) {
    add(4, { key: `nt:${a.deal_id}:${a.packet}`, tag: '过渡话', tone: 'warn', partyId: a.party_id, who: a.party_name,
      what: a.auto ? '自动模式回了过渡的话' : '夜间自动回了过渡的话', why: a.text, at: a.at, go: REVIEW })
  }

  // our hand-made sample orders whose waybill went into no deal
  if (d.hand_samples_problem) {
    add(5, { key: 'hs:problem', tag: '寄样单', tone: 'warn', who: '手动建的寄样单', what: '现在查不了',
      why: d.hand_samples_problem, at: null, go: REVIEW })
  }
  for (const h of d.hand_samples || []) {
    add(5, { key: `hs:${h.order_no}`, tag: '寄样单', tone: 'warn', who: h.party_name || h.nickname || '没登记的达人',
      what: '手动建的寄样单发货了，没填进合作单', why: handSampleLine(h), at: h.sent_at, go: REVIEW })
  }

  // per creator: she wrote and never had a real line from us; what her deal's notices still say
  const said = new Map()           // what the rows above say of her already (left out of her notices' row)
  const tell = (pid, text) => { if (pid != null && text) said.set(pid, [...(said.get(pid) || []), text]) }
  for (const a of d.night_alerts || []) tell(a.party_id, a.text)
  for (const a of d.group_alerts || []) tell(a.party_id, a.text)
  for (const [pid, list] of waiting) for (const pk of list) if (pk.needs_attention) tell(pid, pk.reason)
  for (const p of parties) {
    if (!p.active || !p.deal) continue
    if (p.deal.unanswered) {
      add(6, { key: `ua:${p.id}`, tag: '没回她', tone: 'warn', partyId: p.id, who: p.name, what: '她说了话，我们还没正式回过她',
        why: '没有草稿在等：打开合作单，点「写开场白」', at: p.deal.last_message_at, go: { to: 'deal', id: p.id } })
    }
    const rest = leftover(p.deal.attention, said.get(p.id) || [])
    if (rest) {
      add(7, { key: `at:${p.id}`, tag: '要注意', tone: 'warn', partyId: p.id, who: p.name, what: '合作单上的提醒', why: rest,
        at: null, go: { to: 'deal', id: p.id }, short: rest })
    }
  }

  // 加微信 records a person has to see to (the 待审批 page's 「加微信」 cards; waiting for her, or the bot, is not)
  for (const r of d.friend_adds || []) {
    if (!r.listed) continue
    const cand = r.candidate?.wxid ? r.candidate : null
    if (['waiting', 'adding', 'requested'].includes(r.state) && !cand && !r.remark_hint) continue
    add(8, { key: `fa:${r.id}`, tag: '加微信', tone: 'cy', who: r.nickname || `加微信 #${r.id}`,
      what: cand ? '新加的好友可能是她，要你确认' : r.remark_hint ? '建议在手机上给她设备注' : `百应达人留了联系方式（${r.state_label}）`,
      why: cand ? `${cand.level_label || '可能是她'}：新好友「${cand.name || cand.wxid}」` : r.remark_hint ? `备注：${r.remark_hint}`
        : (r.reason_text || '在「待审批」下面的「加微信」里处理'),
      at: r.updated_at, go: REVIEW })
  }

  // new friends nobody registered (the 登记达人 card lists them; stopped ones were stopped on purpose)
  const fresh = (d.candidates || []).filter((c) => c.new && !c.inactive)
  if (fresh.length) {
    const names = fresh.slice(0, 3).map((c) => c.name).join('、') + (fresh.length > 3 ? ` 等 ${fresh.length} 位` : '')
    add(9, { key: 'fresh', tag: '新好友', tone: 'cy', who: names, what: `${fresh.length} 位新加的好友还没登记`,
      why: d.auto_register ? '新好友自动登记没登记上：在「登记达人」里看一眼' : '要不要登记你决定：登记了她的私聊才起草，不是达人就不登记',
      at: Math.max(...fresh.map((c) => c.added_at || 0)) || null, go: { to: 'register' } })
  }

  // 抖音百应私信 (the 待审批 page's lines)
  if (d.buyin_sync_min && d.buyin) {
    if (d.buyin.status?.text) {
      add(10, { key: 'by:status', tag: '百应', tone: 'warn', who: '百应私信', what: '现在读不了', why: d.buyin.status.text, at: null, go: REVIEW })
    }
    if (d.buyin.unmatched_count > 0) {
      add(10, { key: 'by:unmatched', tag: '百应', tone: 'pend', who: '百应私信', what: `${d.buyin.unmatched_count} 位没登记的达人发了消息`,
        why: '到百应里看（登记了抖音号的达人才会起草）', at: null, go: REVIEW })
    }
  }
  return out.sort((a, b) => a.rank - b.rank || (a.at ?? Infinity) - (b.at ?? Infinity) || String(a.key).localeCompare(String(b.key)))
}

/** 寄样: what the bot knows of her sample order, ``{known, main, sub, title, tone}`` (``known`` false: "—"). From her
 *  newest order the 聚水潭 sync keeps (``deal.sample``), the deal's waybill (``deal.shipment``, typed in or filled by the
 *  sync), her verified order when the sync is off (``deal.card_items``), a sample-order draft waiting, or a stage an
 *  operator set. It cannot know an order made by hand before its waybill is in her deal, nor where a parcel is
 *  beyond what someone marked (运输中, 已签收) or the sync read. */
export function sampleState(p, d) {
  const deal = p.deal || {}
  const s = deal.sample
  const ship = deal.shipment
  const bill = (carrier, no) => [carrier, shortNo(no)].filter(Boolean).join(' ')
  const full = [s?.order && `寄样单 ${s.order}${s.status_label ? `：${s.status_label}` : ''}`,
    s?.packages && `拆成了 ${s.packages.of} 个包裹，发出了 ${s.packages.out} 个`,
    s?.waybill && `聚水潭的运单号 ${[s.carrier, s.waybill].filter(Boolean).join(' ')}`,
    ship && `合作单上的运单号 ${ship.carrier} ${ship.waybill}（${deal.shipment_status_label || ''}）`].filter(Boolean).join('；')
  if (s?.status === 'SIGNED' || ship?.status === 'delivered') {
    const at = s?.signed_at || deal.delivered_at
    return { known: true, main: `已签收${at ? ` ${fmtClock(at)}` : ''}`, sub: ship ? bill(ship.carrier, ship.waybill) : bill(s?.carrier, s?.waybill), title: full, tone: 'ok' }
  }
  if (s?.status === 'DELETED') return { known: true, main: '寄样单被删了', sub: `寄样单 ${shortNo(s.order)}`, title: full, tone: 'need' }
  if (s?.packages) {
    return { known: true, main: `发了 ${s.packages.out}/${s.packages.of} 包`, sub: bill(s.carrier, s.waybill), title: full, tone: 'warn' }
  }
  if (ship) {
    return { known: true, main: deal.shipment_status_label || '已寄出', sub: bill(ship.carrier, ship.waybill), title: full,
      tone: ship.status === 'ship_error' ? 'need' : '' }
  }
  if (s) {
    return { known: true, main: s.status_label || '已建单', sub: s.waybill ? bill(s.carrier, s.waybill) : `寄样单 ${shortNo(s.order)}`, title: full, tone: '' }
  }
  if (deal.card_items?.order) {
    return { known: true, main: '已建单', sub: `寄样单 ${shortNo(deal.card_items.order)}`, tone: '',
      title: `寄样单 ${deal.card_items.order}（${fmtClock(deal.card_items.at)} 建的；聚水潭那边到哪一步了这里不知道：寄样单同步没开）` }
  }
  const draft = (d?.pending || []).find((pk) => pk.party_id === p.id && pk.tool === 'jst.sample_order')
  if (draft) {
    const run = draft.status === 'executing'
    return { known: true, main: run ? '正在建寄样单' : '寄样单草稿等你审', sub: `草稿 #${draft.id}`, tone: run ? '' : 'warn',
      title: run ? '寄样单草稿批准了，Mac 正在聚水潭里建单' : '寄样单草稿在「待审批」里等你批准并执行' }
  }
  if (SHIPPED_STAGES.includes(deal.stage)) {
    return { known: true, main: deal.stage_label, sub: '没有运单号', tone: '', title: `阶段是「${deal.stage_label}」，合作单上没有运单号` }
  }
  return { known: false, main: '—', sub: '', title: '机器人不知道她的寄样单', tone: '' }
}

/** 最后动静: the newest line between her and us the page knows of (``who`` 她 / 我们), else the newest thing on her deal
 *  (``what``: its record's words), else when she was registered. Our replies count from the recent ones listed. */
export function lastStir(p, recent) {
  const deal = p.deal || {}
  const lines = []
  if (deal.last_message_at) lines.push({ at: deal.last_message_at, who: '她' })
  for (const pk of recent || []) if (pk.party_id === p.id && pk.status === 'sent' && pk.sent_at) lines.push({ at: pk.sent_at, who: '我们' })
  for (const ev of deal.events || []) {
    if (['operator_message', 'holding_reply'].includes(ev.kind)) lines.push({ at: ev.at, who: '我们' })
    else if (ev.kind === 'creator_message') lines.push({ at: ev.at, who: '她' })
    else if (ev.kind === 'buyin_message') lines.push({ at: ev.at, who: ev.detail?.from === 'shop' ? '我们（百应）' : '她（百应）' })
  }
  const line = lines.sort((a, b) => b.at - a.at)[0]
  if (line) return line
  const ev = [...(deal.events || [])].sort((a, b) => b.at - a.at)[0]
  if (ev) return { at: ev.at, who: '', what: ev.name }
  return p.authorized_at ? { at: p.authorized_at, who: '', what: '登记' } : null
}

/** Did she ever write to us (WeChat, a group, 百应) as far as the page can tell? */
function wrote(p, d) {
  const deal = p.deal || {}
  if (deal.last_message_at) return true
  if ((deal.events || []).some((ev) => ev.kind === 'creator_message' || (ev.kind === 'buyin_message' && ev.detail?.from !== 'shop'))) return true
  return (d?.pending || []).some((pk) => pk.party_id === p.id && pk.channel === 'buyin')
}

/** The three groups: ``{todo, going, fresh, stopped}``; a row of ``going`` / ``fresh`` is ``{p, sample, last, todo}``
 *  (``todo``: the first thing of 要你处理的 that is hers). */
export function progressGroups(d) {
  const todo = todoItems(d)
  const first = new Map()
  for (const t of todo) if (t.partyId != null && !first.has(t.partyId)) first.set(t.partyId, t)
  const going = []
  const fresh = []
  let stopped = 0
  for (const p of d?.parties || []) {
    if (!p.active) { stopped += 1; continue }
    const row = { p, sample: sampleState(p, d), last: lastStir(p, d?.recent), todo: first.get(p.id) || null }
    const justAdded = !p.deal || (!wrote(p, d) && START_STAGES.includes(p.deal.stage) && !row.sample.known)
    ;(justAdded ? fresh : going).push(row)
  }
  const rank = (r) => STAGE_RANK[r.p.deal?.stage] ?? 0
  going.sort((a, b) => rank(b) - rank(a) || (b.last?.at || 0) - (a.last?.at || 0))
  fresh.sort((a, b) => (b.p.authorized_at || 0) - (a.p.authorized_at || 0))
  return { todo, going, fresh, stopped }
}

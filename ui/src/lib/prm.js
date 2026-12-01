import { useCallback, useEffect, useState } from 'react'
import { get, post } from '../api'
import { fmtClock } from './relay'

// GET /api/prm: the PRM copilot's creators, the drafts waiting for a person and
// the recent ones (src/web/server.py _prm_state). Polled while a page shows it.

export const PACKET_STATES = {
  pending: ['待审批', 'cy'],
  executing: ['平台执行中', 'pend'],
  approved: ['发送中', 'pend'],
  sending: ['发送中', 'pend'],
  sent: ['已发出', 'ok'],
  failed: ['没发出去', 'need'],
  dropped: ['不发', 'off'],
  superseded: ['已过时', 'off'],
  no_reply: ['不用回复', 'off'],
}

export function usePrm(intervalMs = 5000) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    try { setData(await get('/api/prm')); setErr('') } catch (e) { setErr(e.message) }
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, intervalMs)
    return () => clearInterval(t)
  }, [load, intervalMs])
  return { data, err, reload: load }
}

// ``version``: the content the card showed (/api/prm's ``version`` of the draft, 2026-12-01): a decision for another one is
// refused (``code`` version_changed: a 「做事」 order prepared again keeps its number), the card reloads
export const decide = (id, action, text, version) => post('/api/prm/packets', {
  id, action, ...(text === undefined ? {} : { text }), ...(version === undefined ? {} : { version }),
})
/** The draft's content changed after its card was shown (``decide``'s refusal): its dialogs close, the page reloads. */
export const versionChanged = (e) => e?.data?.code === 'version_changed'

// Platform actions (src/prm/platforms.py): the Mac's preview verdict and an execution's outcome.
export const VERDICT_TAGS = {
  ready: 'ok', blocked: 'need', invalid: 'need', unavailable: 'off', login: 'need', wall: 'need',
  wrong_account: 'need', error: 'need',
}
export const outcomeTag = (outcome) => (outcome === 'VERIFIED_SUCCESS' ? 'ok' : 'need')
/** 批准并执行 (text: the reply as edited; undefined = as drafted). */
export const executePlatform = (id, text, version) => decide(id, 'execute', text, version)
export const repreview = (id) => decide(id, 'repreview')
// 抖音百应私信的草稿（PRM_BUYIN_SYNC_MIN）：机器人发不了，运营复制以后自己到百应里发。
/** The reply with the full numbers (text: as edited; undefined = as drafted); every copy is written down. */
export const copyBuyin = (id, text) => decide(id, 'copy', text)
/** The operator sent it in 百应 by hand (text: what went out, when it was edited). */
export const buyinSent = (id, text) => decide(id, 'manual_sent', text)
export const ackPlatform = (id) => decide(id, 'ack')
export const partyAction = (body) => post('/api/prm/parties', body)
export const dealAction = (body) => post('/api/prm/deals', body)
// 起草备注 (the deal action draft_note, 2026-10-31): what the operators tell the Mac about this creator; every draft of
// hers (the 开场白 too) follows it. Saved empty, it is cleared; the bot collapses each line's blanks, drops empty lines,
// keeps the line breaks (2026-11-09) and at most 300 characters. It confirms no hat for a sample order (「对过图了」 does).
export const DRAFT_NOTE_MAX = 300
/** The note as the bot keeps it (store.draft_note_text): its length is what the limit counts. */
export const draftNoteText = (text) => String(text || '').split(/\r\n|\r|\n/)
  .map((line) => line.split(/\s+/).filter(Boolean).join(' ')).filter(Boolean).join('\n')
/** How the operators let a sample order's hat go that the Mac could not check by photo (PRM_DRAFT_CONTEXT): not here. */
export const CONFIRM_HINT = '寄样单里没对过图的那顶不在备注里确认：对过图后，在控制台这份草稿上点这顶旁边的「对过图了」'
export const saveDraftNote = (dealId, text) => dealAction({ deal_id: dealId, action: 'draft_note', text: draftNoteText(text) })
// 「对过图了」 (PRM_DRAFT_CONTEXT, 2026-11-09): a hat the Mac held for photos on a waiting sample order, confirmed for the
// deal after comparing the pictures (the next 「重新预览」 takes it), and its 「撤销」.
export const photoConfirm = (dealId, packetId, code) => dealAction({ deal_id: dealId, action: 'photo_confirm', packet: packetId, code })
export const photoUnconfirm = (dealId, code) => dealAction({ deal_id: dealId, action: 'photo_unconfirm', code })
/** 自动模式 (POST /api/prm/auto): the 下班时段 rules at any hour, until switched off. */
export const setAutoMode = (on) => post('/api/prm/auto', { on })
/** The full numbers behind a creator's placeholders; every look is written down (8.2). */
export const revealNumbers = (partyId) => post('/api/prm/reveal', { party_id: partyId })
/** 「知道了」 on a line of one of our hand-made 聚水潭 sample orders (POST /api/prm/hand-samples): not shown again. */
export const handSampleSeen = (orderNo) => post('/api/prm/hand-samples', { order_no: orderNo, action: 'seen' })
/** A hand-made sample order's line: "寄样单 YP… 已发货：顺丰速运 SF…（小美 · 抖音：没登记的达人）". */
export function handSampleLine(h) {
  const who = [h.party_name || h.nickname || '', h.platform_label || ''].filter(Boolean).join(' · ')
  const what = [h.carrier, h.waybill].filter(Boolean).join(' ')
  return `寄样单 ${h.order_no} 已发货${what ? `：${what}` : ''}${who || h.why ? `（${[who, h.why].filter(Boolean).join('：')}）` : ''}`
}

// 加百应达人微信（PRM_FRIEND_ADD，src/prm/friend_adds.py）：一次确认 = 一次好友申请，号码只显示打码的，显示完整 / 复制都记一笔。
/** POST /api/prm/friend-adds {action, id?, ...}: paste / add / edit / sent_by_phone / sent_already / not_sent / wait_her / drop / link / not_her / link_on_accept / reveal / remark_done. */
export const friendAddAction = (body) => post('/api/prm/friend-adds', body)
export const FRIEND_ADD_TAGS = {
  offered: 'cy', needs_view: 'warn', waiting: 'pend', adding: 'pend', requested: 'ok', not_found: 'warn', known: 'ok',
  failed: 'warn', unsure: 'warn', blocked: 'need', linked: 'ok', dropped: 'off', expired: 'off',
}
/** "今天控制台已加 3/10 · 上一次 14:02 · 2 分钟内不能再加". */
export function friendAddStatusLine(st) {
  if (!st || !st.enabled) return ''
  const parts = [`今天控制台已加 ${st.today ?? 0}/${st.cap ?? 10}`]
  if (st.last_at) parts.push(`上一次 ${fmtClock(st.last_at)}`)
  if (st.wait_sec > 0) parts.push(st.wait_sec < 120 ? `${st.wait_sec} 秒内不能再加` : `约 ${Math.round(st.wait_sec / 60)} 分钟内不能再加`)
  return parts.join(' · ')
}
/** "备注：抖音-小鹿（已填进好友申请）": the remark (备注) a 加微信 record gives her in our WeChat, and whether the add typed
 *  it into the application window ('' without a remark). */
export function remarkLine(r) {
  if (!r?.remark) return ''
  let note = ''
  if (r.remark_set) note = r.state === 'linked' ? '' : '（已填进好友申请）'
  else if (r.last_attempt && r.state === 'requested') note = '（申请窗口里没认出「备注」栏，这次没填上）'
  return `备注：${r.remark}${note}`
}
/** A 百应 draft's line of the 加微信 record made from its conversation: "她在这个会话里留了联系方式（微信号 ab****yz）→
 *  「加微信 #12」：已发申请，等她通过（见下面）" ('' without one; the 加微信 cards are below the drafts). */
export function buyinFriendAddLine(fa) {
  if (!fa) return ''
  const m = fa.masked || {}
  const said = [m.wechat ? `微信号 ${m.wechat}` : '', m.phone ? `手机 ${m.phone}` : ''].filter(Boolean).join('、')
  return `她在这个会话里留了联系方式${said ? `（${said}）` : ''}→「加微信 #${fa.id}」：${fa.label}${fa.open ? '（见下面）' : ''}`
}
/** "10-29 11:00 发的邀约卡（小达人，4 款，卡上没开专属佣金）" ('' without an invite). */
export function inviteLine(inv) {
  if (!inv || !(inv.invited_at || inv.plan_id)) return ''
  const at = typeof inv.invited_at === 'number' ? fmtClock(inv.invited_at) : String(inv.invited_at || '').slice(5, 16).replace('T', ' ')
  const bits = [inv.category_label, inv.products ? `${inv.products} 款` : '',
    inv.commission_rate > 0 ? `卡上开了 ${inv.commission_rate}% 专属佣金` : (inv.commission_rate === 0 ? '卡上没开专属佣金' : '')].filter(Boolean)
  return `${at ? `${at} ` : ''}发的邀约卡${bits.length ? `（${bits.join('，')}）` : ''}${inv.plan_id ? ` · 清单 ${inv.plan_id}` : ''}`
}

// 老板拉的群（PRM_BOSS_GROUPS，src/prm/boss_groups.py）：老板（PRM_GROUP_WITH）把他微信里的达人和我们这个号拉进一个小群，之后由我们
// 跟她对接。群里除了老板和我们只有一个人时机器人自己接手；不止一个时「合作单」顶上问哪个是她。只有她在群里说的话起草，和私聊的草稿一个
// 规矩（先审、门槛、下班时段、自动模式）发在群里，老板也看得到。
/** POST /api/prm/boss-groups/pick {chat, wxid}: she is this member of the pending group: the bot takes it over. */
export const pickBossGroup = (chat, wxid) => post('/api/prm/boss-groups/pick', { chat, wxid })
/** POST /api/prm/boss-groups/ignore {chat}: not a creator's group: never offered again, and stays silent like any group. */
export const ignoreBossGroup = (chat) => post('/api/prm/boss-groups/ignore', { chat })
/** A draft that goes out in a boss group (``channel`` "group" of a packet; any other value, or none, is her private chat). */
export const inGroup = (p) => p?.channel === 'group'
/** A creator the boss introduced in a group he made with us (``source`` "boss_group" of the party or of her deal). */
export const bossIntroduced = (p) => p?.source === 'boss_group' || p?.deal?.source === 'boss_group'
/** The 「老板拉的群」 card's line of counts: "已接手 2 个群；1 个群在等她进群或者等群里有消息（…）；1 个群要你选哪个是她" (one
 *  sentence that says so when nothing was found yet). A group waits for her to come in, for its first lines, or while
 *  her 三方群 is being made (second review 2026-10-31): the bot looks again at each scan. */
export function bossGroupsLine(bg) {
  const linked = bg?.linked || 0
  const waiting = bg?.waiting || 0
  const pending = (bg?.pending || []).length
  if (!linked && !waiting && !pending) return '还没有发现老板新拉的群。'
  return [`已接手 ${linked} 个群`,
    waiting ? `${waiting} 个群在等她进群或者等群里有消息（机器人每分钟再看一次）` : '',
    pending ? `${pending} 个群要你选哪个是她` : ''].filter(Boolean).join('；')
}

export const MODE_TAGS = { copilot: 'cy', human: 'warn', paused: 'off' }
/** Who did it (deal_events.actor). */
export const ACTORS = { console: '控制台', system: '系统', operator: '运营（微信里）', creator: '达人', mac: 'Mac',
  admin: '管理员（微信里）' }

/** One audit line: "改阶段 意向沟通 → 已寄出" etc. */
export function eventText(ev, stages = {}, modes = {}, shipmentStates = {}) {
  const d = ev.detail || {}
  switch (ev.kind) {
    case 'stage': return `${ev.name}：${stages[d.from] || d.from || '—'} → ${stages[d.to] || d.to}`
    case 'mode': return `${ev.name}：${modes[d.from] || d.from || '—'} → ${modes[d.to] || d.to}`
    case 'shipment': return `${ev.name}：${d.carrier} ${d.waybill}`
    case 'shipment_status': return `${ev.name}：${d.waybill} ${shipmentStates[d.status] || d.status}`
    case 'operator_message': case 'creator_message': case 'holding_reply': return `${ev.name}：${d.text || ''}`
    case 'reveal': return `${ev.name}：${(d.tokens || []).join('、') || '没有号码'}`
    case 'wrong': return `${ev.name}：#${d.packet}`
    case 'purge': return `${ev.name}：${Object.entries(d).map(([k, v]) => `${k} ${v}`).join('，')}`
    case 'purge_case': return `${ev.name}：${d.ok ? '完成' : '没成功'} ${d.result || ''}`
    case 'platform_execute': return `${ev.name}：#${d.packet} ${d.action || ''}（Mac 任务 #${d.job}）`
    case 'platform_result': return `${ev.name}：#${d.packet} ${d.outcome || ''}${d.link ? ` ${d.link}` : ''}`
    case 'platform_preview': return `${ev.name}：#${d.packet}`
    case 'platform_ack': return `${ev.name}：#${d.packet}`
    case 'buyin_message': return `${ev.name}：${d.text || ''}`
    case 'buyin_copy': case 'buyin_sent': return `${ev.name}：#${d.packet}${d.edited ? '（改过）' : ''}`
    case 'buyin_draft_failed': return `${ev.name}：#${d.job} ${d.why || ''}`
    default: return ev.name
  }
}

/** 下班时段自动回复 (``night`` of GET /api/prm): [note kind, the status line]; ``auto``: 自动模式 (the switch at the
 * top of 待审批) is what puts its rules in force now (no window, or now outside it). */
export function nightStatus(n) {
  if (n.error) return ['need', `下班时段自动回复：${n.error}`]
  const auto = n.auto ? '自动模式开着，照下班时段的规则自动发' : ''
  if (!n.on && !auto) return ['', '下班时段自动回复：关着']
  const head = `下班时段自动回复：${n.on ? n.window : '关着'}`
  const now = [n.on && (n.inside ? '现在是下班时段' : '现在是上班时段'), auto].filter(Boolean).join('；')
  return n.suspended ? ['warn', `${head}（${now}；暂停，不自动发）`] : [auto ? 'warn' : 'cy', `${head}（${now}）`]
}

/** How many WeChat messages a reply goes out as (the bot's ``reply_parts``, src/prm/service.py): its paragraphs (a blank
 * line between two), at most ``most`` (``reply_parts`` of GET /api/prm; the ones past it join the last one). */
export function replyPartCount(text, most) {
  const parts = String(text || '').replace(/\r\n/g, '\n').split(/\n[ \t　]*\n/).filter((p) => p.trim())
  return Math.min(parts.length, Math.max(1, most || 1))
}

/** One creator of the 百应 line below: her nickname, and when the conversation is our invite (the Mac's invite ledger), her 抖音号 and when. */
function buyinWho(u) {
  const inv = u?.invited
  if (!inv) return u?.name || ''
  const when = String(inv.invited_at || '').slice(5, 16).replace('T', ' ')
  return `${u.name || '（没有昵称）'}（我们邀约的 · 抖音号 ${inv.aweme_id}${when ? ` · ${when} 邀约` : ''}）`
}

/** What the 待审批 page says of the 百应 private messages: why they cannot be read, who wrote that is not on the list
 *  (our invites marked; how many of them left a contact: the 加微信 cards below), how many of a colleague's invites
 *  answered (only counted: not ours to handle), how many contact cards came in conversations that are not ours. */
export function buyinNotes(d) {
  const b = d?.buyin
  if (!b || !d?.buyin_sync_min) return []
  const out = []
  if (b.status?.text) out.push(['warn', b.status.text])
  if (b.unmatched_count > 0) {
    const names = (b.unmatched || []).map(buyinWho).filter(Boolean)
    const left = b.contacts_left > 0 ? `；其中 ${b.contacts_left} 位留了联系方式，见下面的「加微信」` : ''
    out.push(['', `百应里有 ${b.unmatched_count} 位没登记的达人发了消息，到百应里看${names.length ? `：${names.join('、')}` : ''}（登记了抖音号的达人才会起草）${left}`])
  }
  if (b.others_invited > 0) out.push(['', `另有 ${b.others_invited} 位是店里同事邀约的（卡片不是我们这边发的），她们的回复不归我们管`])
  if (b.others_contacts > 0) out.push(['', `别人邀约的会话里有 ${b.others_contacts} 张联系方式卡片，不归我们处理`])
  return out
}

/** What the 待审批 page says of 老板拉的群: the groups where a person has to say which member she is ([] = none, or off). */
export function bossGroupNotes(d) {
  const bg = d?.boss_groups
  const pending = (bg?.enabled && bg.pending) || []
  if (!pending.length) return []
  // a group held for its own reason (her 三方群, 不是新拉的群, a boss name not found …) says so on the card
  const why = pending.some((g) => g?.why)
  return [['warn', `老板拉了 ${pending.length} 个新群，${why ? '要你看一眼' : '群里不止一个人可能是她'}：`
    + '到「合作单」页顶上的「老板拉的群」里选哪个是她，选了机器人才接手。']]
}

/** 微信里审批草稿 (PRM_WECHAT_REVIEW, src/prm/wechat_review.py; ``wechat_review`` of GET /api/prm): [note kind, the line]
 *  at the top of 待审批, or null while the switch is off. The drafts waiting here also go to the admin's WeChat, where
 *  the admin answers them (a platform action: 「执行」); why they cannot (no ADMIN_WXID, the bot stopped) when they
 *  cannot; the drafts that may or may not have reached it (``unsure``), could not be told (``unsent``) or were waiting
 *  before the switch was first on (``older``): this page's. */
export function wechatReviewNote(d) {
  const w = d?.wechat_review
  if (!w?.on) return null
  if (w.why) return ['warn', w.why]
  const more = []
  if (w.unsure > 0) more.push(`有 ${w.unsure} 份发到微信时机器人停了（或者出错），不确定管理员收到没有：微信里没看到的请在这里处理`)
  if (w.unsent > 0) more.push(`有 ${w.unsent} 份试了几次都没发到微信，请在这里处理`)
  if (w.older > 0) more.push(`打开开关以前就在等的 ${w.older} 份没发到微信，请在这里处理`)
  return ['', `草稿也发到管理员微信里了：引用通知回 1 发出、2 不发、改 + 你的话，带平台动作的回「执行」${more.map((m) => `；${m}`).join('')}`]
}

/** What is wrong with the setup, in the order a person has to fix it ([] = ready). */
export function setupProblems(d) {
  if (!d) return []
  const out = []
  if (!d.enabled) out.push(['need', '达人副驾驶没打开：在「合作单」页下面的设置里打开，再重启机器人。'])
  if (d.enabled && !d.running) out.push(['warn', '机器人没在运行：达人的消息收不到，草稿也发不出去。'])
  if (d.running && !(d.worker_kinds || []).includes('prm')) {
    out.push(['warn', 'Mac 还没表示能写草稿：在 Mac 的 config.json 里配好 prm_workspace（里面要有 kb/），重启 worker。在这之前达人的消息会一直排队。'])
  }
  return out
}

export function fmtSize(n) {
  if (!n && n !== 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

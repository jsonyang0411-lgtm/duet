// `buyin author-invite`: SEND a creator the 邀约带货 card of 达人广场 — 达人广场 › a creator's row › 邀约带货 › the drawer's 邀约信息, 专属权益, 联系方式 and 专属推荐商品 › 确定发送
// (WRITE: a preview unless --execute). Function BY-11.01 (one creator, one card). An OUTWARD action: the creator receives the card in 精选联盟 IM at once, and nothing here can take it back.
//
// The page flow, its requests, its rules and every CITE line are in author-invite-common.mjs (evidence grade B, from the page's own code; nothing of the flow was ever captured on the wire).
//
// HOW THE CREATOR IS NAMED AND FOUND. The page sends the row's author_base.uid, an opaque token that differs from answer to answer: like coop-crm-author-add, this command asks the creator
// search for the Douyin id NOW (GET seekAuthor: type 1, page 1, an empty search_id and the text; whether the platform keeps a record of a search is not known) and uses the uid of the ONE row
// that carries exactly this Douyin id (none, or several, blocks the target).
//
// WHAT IT READS BEFORE THE SEND (page transport, all reads; none of their answers has ever been seen): the gate (GET account_check — the page's own click), and, when the gate would open the
// drawer, the drawer's reads: the shop's last card as the defaults (GET card/sender/msg: only its «使用平台推荐商品» switch is read; it also holds the shop's contact, which is never printed; a
// failed read — a refusal, an error status, an answer that is not JSON — is swallowed as the page swallows it, a wall or a login problem is not),
// the AB switch (GET ab_param) and, for each product, 添加商品's search by the product id (GET promotion/list, the variant the AB switch picks). Then the creator's connection status (POST
// chat/batch/status, a read: the square sends it after a send to redraw the row). Just before the send the gate and the status are read again; a creator whose gate or status changed is not sent.
//
// WHAT IS SENT: ONE POST /connection/pc/im/invite/card/send with the given text, the ticked 专属权益, the given phone / WeChat id, and the products as 添加商品 picks them (author_sample_status
// Normal for a product whose sample is 免费申样, Buy otherwise; no 专属佣金 — the per-product commission column is not driven: use promotion-strategy-create-designated for that). The
// «使用平台推荐商品» switch is sent OFF when the page shows it (the products are the caller's) and as the defaults have it when the page does not show it; defaults that turn it on with no switch
// shown are blocked (the platform would choose the products). The event_param device ids are sent EMPTY (the page fills them from its security SDK): the one deliberate difference.
// The page's own blocks are mirrored: a gate that only shows an error (popwindow types 1, 3, 5, 7, 99, or one the code does not know), a gate that would open the chat instead of the card
// (connection_type not 1), the category template (need_strong_template), a creator whose button the square disables (status 99 or 101), a product the picker does not list. The confirmations the page
// asks for (popwindow 2, 4 and 6: 建联提醒, 本周还剩 N 次…) are printed in the preview: approving the write is answering them.
//
// BINDING THE PREVIEW TO ITS EXECUTION: a preview prints the target's current value as "<button> (status n); gate m". An execution given --expect-status n --expect-popwindow m (what the
// preview showed) holds the creator to it — at the plan read and at the re-read just before the send — and ends STATE_CONFLICT, nothing sent, when either reads otherwise: a confirmation the
// approver never saw (the gate turned 4 «本周还剩 N 次») or a card someone else sent meanwhile stops it. webot passes both from its preview.
//
// THE READ-BACK is the status again, as the square does after a send: a creator that read 1 (邀约带货) before and reads 2, 3 or 4 (继续沟通) after is VERIFIED_SUCCESS. A creator that did not
// read 1 before cannot show the invitation this way: a sent card then ends ACCEPTED_UNVERIFIED, never a success. RESTORE: none (restorable: false) — a card the creator received stays received.
//
// Availability, by level: preview — verified OFFLINE through main(); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows;
// real execution NOT authorized; never executed on a real account; no request or answer of this flow was ever captured.

import { DyError, usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { safeText } from '../../write-plan.mjs';
import { OUTCOME_HELP, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, SITE, parseIdList, runCoopWrite, transportNote, withBlocks } from './coop-common.mjs';
import { seekRequest, seekRows } from './coop-crm-author-common.mjs';
import {
    APPLY_STYLE_FREE, CONTENT_MAX, DISABLED, IN_CONVERSATION, MAX_PRODUCTS, NOT_INVITED, PHONE, POPWINDOW, RIGHTS, SAMPLE_STATUS, SAMPLE_WORDS, SHOP_CONTACT_TYPE, WECHAT,
    abParamRequest, accountCheckRequest, inviteRequest, parseInvite, parseRights, promotionListRequest, readAbSwitch, readAccountCheck, readPromotionRows, readSenderFeed, readStatus,
    rightsText, senderMsgRequest, statusRequest, statusText,
} from './author-invite-common.mjs';

export const options = {
    'aweme-id': { type: 'string' }, product: { type: 'string' }, content: { type: 'string' }, rights: { type: 'string' }, phone: { type: 'string' }, wechat: { type: 'string' },
    names: { type: 'boolean' }, 'expect-status': { type: 'string' }, 'expect-popwindow': { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const NOTE = transportNote(', EXCEPT event_param: the page fills web_did, seraph_did and x_pigeon_did from its security SDK; this command sends them empty, as the page\'s own state starts');

export const help = `dy buyin author-invite — SEND a creator the 邀约带货 card of 达人广场, in 精选联盟 IM (WRITE: a preview unless --execute; OUTWARD: the creator receives it at once)

  --aweme-id <id>      the creator's Douyin id (抖音号), letters, digits, _ . -: the creator search must answer exactly ONE row with exactly this aweme_id
  --product <ids>      the 专属推荐商品: 1 to ${MAX_PRODUCTS} product ids, comma separated; each must be listed by the drawer's 添加商品 search for its id (products in 联盟推广)
  --content <text>     the 邀约信息: 1 to ${CONTENT_MAX} characters (the form's limit; line breaks allowed, no other control character)
  --rights <list>      the 专属权益 ticked, comma separated: ${RIGHTS.map((r) => `${r.word} (${r.name})`).join(', ')}; or none (the default)
  --phone <number>     the 手机号 the creator may see (11 digits, the page's pattern)
  --wechat <id>        the 微信号 the creator may see (6 to 20 letters, digits, _ or -, not starting with a digit; the page's pattern). At least one of --phone and --wechat
  --names              also print the creator's nickname as the search answered it (default: not printed)
  --expect-status <n> --expect-popwindow <n>
                       the creator's status and the gate's popwindow_type a PREVIEW showed (its currentValue "… (status n); gate m"): the run sends nothing
                       when either reads otherwise now (STATE_CONFLICT; FAILED when what it reads now is itself blocked, e.g. status 99) — so a confirmation the preview did
                       not show, or a card someone else sent meanwhile, stops it. Give both or neither. (Not identity flags: they hold the creator, not the login)
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 达人广场 › 邀约带货 › 确定发送; platform function SendPcImInviteCard (POST /connection/pc/im/invite/card/send). What it changes: the creator gets a 邀约带货 card with the text,
the 专属权益, the contact and the products, and a conversation with the shop opens in 精选联盟 IM; it counts toward the shop's weekly contact allowance (the page's 本周还剩 N 次). It cannot be undone
here (restorable: false). The products go as 添加商品 picks them (免费申样 for a product whose sample is free, 买样 otherwise); no 专属佣金 is set (promotion-strategy-create-designated does that).
The page's own blocks are mirrored (a gate that only shows an error, a gate that opens the chat instead of the card, the category template, a disabled button, an unlisted product); the
confirmations the page asks for are printed in the preview, and approving the write answers them. The read-back is the creator's connection status: 邀约带货 (1) before and 继续沟通 (2, 3, 4)
after is VERIFIED_SUCCESS; anything else is not a success.
Not verified: every request and answer of the flow (never captured), whether the platform keeps a record of a search, what the gate answers for a real creator, and what the status reads
after a real send.
${NOTE}
${OUTCOME_HELP}`;

const AWEME_ID = /^[A-Za-z0-9_.-]{2,64}$/;
/** The text a preview shows as the target's current value, and an approved baseline must equal: the status and the gate's popwindow type. */
const currentText = (status, popwindowType) => `${statusText(status)}; gate ${popwindowType}`;
const INTEGER = /^-?\d{1,4}$/;
/** Failures of the defaults' read that the page swallows (a refusal, an error status, an answer that is not JSON: it goes on without defaults); a wall, a login problem or no answer still stops the run. */
const SWALLOWED = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    if (opts['aweme-id'] === undefined) throw usageError('--aweme-id <Douyin id> is required');
    const awemeId = opts['aweme-id'];
    if (!AWEME_ID.test(awemeId)) throw usageError('--aweme-id must be a Douyin id: 2 to 64 letters, digits, "_", "." or "-"');
    if (opts.product === undefined) throw usageError(`--product <ids> is required (1 to ${MAX_PRODUCTS} product ids)`);
    const productIds = parseIdList(opts.product, { name: 'product', max: MAX_PRODUCTS });
    if (opts.content === undefined) throw usageError(`--content <text> is required (the 邀约信息, at most ${CONTENT_MAX} characters)`);
    const content = opts.content;
    if (content.trim() === '') throw usageError('--content must say something (the form requires the 邀约信息)');
    if (CONTROL.test(content)) throw usageError('--content must not contain a control character other than a line break');
    if (content.length > CONTENT_MAX) throw usageError(`--content is at most ${CONTENT_MAX} characters (the form's own limit; this one has ${content.length})`);
    const rights = parseRights(opts.rights ?? 'none', usageError);
    const phone = opts.phone;
    const wechat = opts.wechat;
    if (phone === undefined && wechat === undefined) throw usageError('give --phone, --wechat or both (the page: 请至少设置一种联系方式)');
    if (phone !== undefined && !PHONE.test(phone)) throw usageError('--phone must be an 11-digit mobile number (the page\'s pattern: 1, then 2 to 9, then 9 digits)');
    if (wechat !== undefined && !WECHAT.test(wechat)) throw usageError('--wechat must be 6 to 20 letters, digits, "_" or "-", not starting with a digit (the page\'s pattern)');
    const showNames = opts.names === true;
    if ((opts['expect-status'] === undefined) !== (opts['expect-popwindow'] === undefined)) throw usageError('give --expect-status and --expect-popwindow together (both from the same preview), or neither');
    let approved = null;
    if (opts['expect-status'] !== undefined) {
        if (!INTEGER.test(opts['expect-status']) || !INTEGER.test(opts['expect-popwindow'])) throw usageError('--expect-status and --expect-popwindow are whole numbers, as a preview printed them');
        approved = currentText(Number(opts['expect-status']), Number(opts['expect-popwindow']));
    }

    let found = null; // the search's row for the Douyin id: { uid, awemeId, nickname }
    let planned = null; // the plan-time state
    let sampleReason = null; // the platform's words about the samples, from the send's answer
    const readStatusOf = async (t, phase) => readStatus(await readJson(t, SITE, statusRequest(found.uid), { what: `达人建联状态 (${phase})` }), found.uid, `达人建联状态 (${phase})`);
    const readGate = async (t, phase) => readAccountCheck(await readJson(t, SITE, accountCheckRequest(found.uid), { what: `邀约门槛 (${phase})` }), `邀约门槛 (${phase})`);

    return runCoopWrite({
        command: 'author-invite', endpointName: 'connection/pc/im/invite/card/send', idKind: 'aweme_id', targets: [{ id: awemeId, to: 'invited', from: approved, note: null }], maxTargets: 1,
        restorable: false,
        parse: (data, o) => parseInvite(data, o, (reason) => { sampleReason = reason; }),
        async read(t, ids, { phase }) {
            const states = new Map();
            const why = new Map();
            if (phase === 'plan') {
                const what = `达人搜索 (${awemeId})`;
                const rows = seekRows(await readJson(t, SITE, seekRequest(awemeId), { what }), what);
                const exact = rows.filter((r) => r.awemeId === awemeId);
                if (exact.length !== 1) {
                    why.set(awemeId, exact.length === 0
                        ? `the creator search answered ${rows.length} row(s) and none carries exactly the Douyin id ${awemeId}; nothing would be sent`
                        : `${exact.length} rows of the creator search carry exactly the Douyin id ${awemeId}: which one is meant cannot be told; nothing would be sent`);
                    return { states, why };
                }
                found = exact[0];
                const gate = await readGate(t, 'plan');
                const opens = POPWINDOW[gate.popwindowType]?.opens === true && gate.connectionType === SHOP_CONTACT_TYPE && !gate.needStrongTemplate;
                let feed = null;
                let ab = null;
                let products = null;
                if (opens) {
                    // the drawer's own reads, in the page's order: the defaults (its switch only) and the AB switch, then 添加商品's search for each product
                    let defaults = null;
                    try {
                        defaults = await readJson(t, SITE, senderMsgRequest(found.uid), { what: '邀约卡片默认值 (card/sender/msg)' });
                    } catch (err) {
                        // the page swallows a failed defaults READ and opens the drawer without defaults (no switch shown, is_open_feed left out); an answer it got is read strictly
                        if (!(err instanceof DyError) || !SWALLOWED.has(err.code)) throw err;
                        feed = { shown: false, open: undefined, failed: safeText(String(err.message)).slice(0, 200) };
                    }
                    if (defaults !== null) feed = readSenderFeed(defaults, '邀约卡片默认值 (card/sender/msg)');
                    ab = readAbSwitch(await readJson(t, SITE, abParamRequest(), { what: '邀约 AB 参数 (ab_param)' }), '邀约 AB 参数 (ab_param)');
                    products = [];
                    for (const productId of productIds) {
                        const label = `添加商品搜索 (${productId})`;
                        const hits = readPromotionRows(await readJson(t, SITE, promotionListRequest({ query: productId, uid: found.uid, ab }), { what: label }), label).filter((r) => r.productId === productId);
                        products.push(hits.length === 1
                            ? { productId, ok: true, sampleStatus: hits[0].applyStyle === APPLY_STYLE_FREE ? SAMPLE_STATUS.NORMAL : SAMPLE_STATUS.BUY }
                            : { productId, ok: false, problem: hits.length === 0 ? `product ${productId} is not listed by 添加商品 for this creator (only products in 联盟推广 that the creator may carry are)` : `product ${productId} is listed ${hits.length} times by 添加商品` });
                    }
                }
                const status = await readStatusOf(t, 'plan');
                planned = { uid: found.uid, gate, opens, feed, ab, products, status };
                states.set(awemeId, planned);
                return {
                    states, why, notes: [
                        `the creator search answered ${rows.length} row(s); exactly one carries ${awemeId}`,
                        ...(feed?.failed ? [`the card defaults could not be read (${feed.failed}); the page goes on without them, and so does this run: 使用平台推荐商品 is left out`] : []),
                    ],
                };
            }
            if (found === null) return { states, why };
            // just before the send: the gate and the status again; after it: the status, as the square reads it
            const gate = phase === 'recheck' ? await readGate(t, 'recheck') : null;
            states.set(awemeId, { uid: found.uid, gate, status: await readStatusOf(t, phase) });
            return { states, why };
        },
        evaluate(state) {
            const blocked = [];
            const g = state.gate;
            const pw = POPWINDOW[g.popwindowType];
            const said = g.popwindowText ? `: 「${g.popwindowText}」` : '';
            if (pw === undefined) blocked.push(`the gate answered popwindow_type ${g.popwindowType}, which the page's code does not know${said}`);
            else if (!pw.opens) blocked.push(`${pw.why}${said}`);
            else if (g.connectionType !== SHOP_CONTACT_TYPE) blocked.push(`the gate's connection_type is ${g.connectionType ?? 'absent'}, not ${SHOP_CONTACT_TYPE} (ShopContactType): the page would open the IM chat with this creator, not the 邀约带货 card`);
            if (g.needStrongTemplate) blocked.push('the gate asks for the category template (need_strong_template): the page would send card_version 1 with categories and rights by category, which this command does not build');
            if (DISABLED.includes(state.status.status)) blocked.push(`the square shows this creator's button disabled (${statusText(state.status.status)})${state.status.hoverText ? `: 「${state.status.hoverText}」` : ''}`);
            if (state.products) for (const p of state.products) if (!p.ok) blocked.push(p.problem);
            if (state.feed && !state.feed.shown && state.feed.open === true) blocked.push('the defaults turn 使用平台推荐商品 on and the page shows no switch to turn it off: the platform would choose the products');
            const confirm = pw?.opens && pw.confirm
                ? `; the page first asks to confirm (${pw.name}${g.popwindowType === 4 && g.remaining !== null ? `: 本周还剩 ${g.remaining} 次${g.levels.length ? ` for LV${g.levels.join(' / LV')}` : ''}` : ''})${said} — approving this write answers it`
                : '';
            const unverifiable = state.status.status !== NOT_INVITED && !blocked.length
                ? `; the creator reads ${statusText(state.status.status)} now, not 邀约带货 (status ${NOT_INVITED}), so the read-back cannot show the invitation: a sent card would end ACCEPTED_UNVERIFIED`
                : '';
            const nickname = showNames && found?.nickname ? ` (${found.nickname})` : '';
            const items = state.products?.filter((p) => p.ok).map((p) => `${p.productId} ${SAMPLE_WORDS[p.sampleStatus]}`) ?? [];
            const would = `creator ${awemeId}${nickname} would get a 邀约带货 card in 精选联盟 IM: the 邀约信息 (${content.length} characters), 专属权益 ${rightsText(rights)}, `
                + `contact ${[phone !== undefined ? 'phone' : null, wechat !== undefined ? 'WeChat id' : null].filter(Boolean).join(' and ')}, ${productIds.length} product(s)${items.length ? ` (${items.join('; ')})` : ''}; `
                + `the creator receives it at once and it cannot be taken back${confirm}${unverifiable}`;
            return {
                current: currentText(state.status.status, g.popwindowType), desired: 'invited', noChange: false, blocked,
                matches: (v) => typeof v === 'string' && v.startsWith('invited'),
                previewDetail: withBlocks(would, blocked),
            };
        },
        request: () => inviteRequest({
            uid: found.uid, content, rights, phone, wechat,
            products: planned.products.map((p) => ({ productId: p.productId, sampleStatus: p.sampleStatus })),
            isOpenFeed: planned.feed.shown ? false : planned.feed.open,
        }),
        // only a creator that read 邀约带货 before can show the card by its status; one that already read 继续沟通 proves nothing
        readValue: (state) => (planned?.status.status === NOT_INVITED && IN_CONVERSATION.includes(state.status.status) ? `invited (${statusText(state.status.status)})` : `not shown as invited: ${statusText(state.status.status)}`),
        preSend: ({ again }) => {
            const now = again.states.get(awemeId);
            if (!now) return { reason: 'the creator could not be read again just before the send; nothing was sent' };
            const was = planned.gate;
            const gate = now.gate;
            if (gate.popwindowType !== was.popwindowType || gate.connectionType !== was.connectionType || gate.needStrongTemplate !== was.needStrongTemplate) {
                return { reason: `the gate changed since the preview (popwindow_type ${was.popwindowType} → ${gate.popwindowType}, connection_type ${was.connectionType ?? 'absent'} → ${gate.connectionType ?? 'absent'}); nothing was sent — preview again` };
            }
            if (now.status.status !== planned.status.status) return { reason: `the creator's status changed since the preview (${statusText(planned.status.status)} → ${statusText(now.status.status)}); nothing was sent — preview again` };
            return null;
        },
        extra: () => ({
            creator: { awemeId, ...(showNames && found?.nickname ? { nickname: found.nickname } : {}) },
            ...(planned ? {
                gate: {
                    popwindowType: planned.gate.popwindowType, popwindow: POPWINDOW[planned.gate.popwindowType]?.name ?? 'unknown', connectionType: planned.gate.connectionType ?? null,
                    isPassed: planned.gate.isPassed ?? null, needStrongTemplate: planned.gate.needStrongTemplate, remaining: planned.gate.remaining,
                },
                statusBefore: { status: planned.status.status, button: statusText(planned.status.status) },
                ...(planned.products ? { products: planned.products.map((p) => (p.ok ? { productId: p.productId, sample: SAMPLE_WORDS[p.sampleStatus] } : { productId: p.productId, problem: p.problem })) } : {}),
                ...(planned.feed ? { platformRecommend: { shown: planned.feed.shown, sent: planned.feed.shown ? false : planned.feed.open ?? null } } : {}),
                ...(planned.ab !== null ? { abSwitch: planned.ab } : {}),
            } : {}),
        }),
        notesFor: (run) => (run.platformWrites > 0 ? [
            'the card went to the creator in 精选联盟 IM and cannot be recalled by this tool; the conversation is in 百应 › 消息 (/mpa/pigeonIM)',
            'it counts toward the shop\'s weekly contact allowance (the gate\'s 本周还剩 N 次)',
            ...(sampleReason !== null ? [`the platform said about the products' samples: 「${sampleReason}」`] : []),
        ] : []),
    }, opts, ctx);
}

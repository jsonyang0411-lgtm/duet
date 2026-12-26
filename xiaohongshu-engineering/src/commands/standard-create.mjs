// `standard-create`: create ONE 标准投 (r1) 商品推广 plan the way the 乘风 创编 page's 立即投放 does (POST ad/ad/create) — for the one reachable page state src/ad/standard-create.mjs names.
//
// Write, money, and the plan is delivering the moment it exists (there is no "create paused" in the page's flow). Preview unless --execute: the page's body with the fields that need a read
// marked, nothing read, nothing sent, no browser. With --execute: the page's own reads (the feature flags its gates read, the account's state — user/info, user/apply/status_v2, resource/info,
// which the page's 账号异常 gate and its 笔记加热 account gate are made of — the duplicate-name search, the notes by id, their products, and the 置顶评论区 text a 商品组件 note already
// has), the page's own rules applied to what was read (a rule that fails → STATE_CONFLICT, nothing sent; a shape nobody has seen → SCHEMA_MISMATCH,
// nothing sent), then ONE create — never retried, never re-sent on a lost answer — then GET ad/detail read back field by field. With --pause-after-create, once the create answer names the
// plan, ONE pause (the registered ad.campaign.status, the same request campaign-status sends) goes out before any read-back, and the plan's switch is read to say whether it is paused.
//
// Run on the real platform twice (2026-10-15, VALIDATION F46 and F48: 日常销售 and 笔记加热, each paused at once and deleted). GET ad/detail for an id the platform does not know answers
// HTTP 200, code 100163 "不支持该计划查询", success false, data null — a PLATFORM_ERROR, which is what the detail read-back's retry (reads only) is for.
// A create that this tool sends is a campaign that spends: a create is agreed object by object and budget by budget (docs/WRITE-AGREEMENTS.md).
//
// Transport: the page transport as ever. Direct HTTP goes through the same gate as every registered write (runWriteCommand → requireWriteTransport → httpWriteGate): closed unless the
// registry records ad.standard.create as accepted over HTTP, or this is its ACCEPTANCE run (--transport http --http-acceptance, one create). With --pause-after-create the pause goes over
// HTTP too, and is sent only when the registry records ad.campaign.status as accepted (the acceptance flag is the create's, not the pause's).

import { XhsError, usageError } from '../errors.mjs';
import { todayInShanghai } from '../dates.mjs';
import { CAMPAIGN_PATHS, campaignListBody, campaignState } from '../ad/campaigns.mjs';
import {
    E, FLAGS, FLAG_NAMES, LIMITS, STANDARD_APP as APP, STANDARD_CREATE_HEADERS, STANDARD_PATHS as P, accountProblems, buildCreateBody, creativityNameOf, formatFen, gateProblems, nameListBody,
    explainReadBack, observedFromDetail, missingNotesProblem, pauseHint, readAccountState, readBackPlan, readCreateOptions, readFlags, readFriendly, readNamePage, readNoteRows, readRelateComments, readRelateSpu,
    resolveNotes, standardCreateProblem, stampOf, targetSpec,
} from '../ad/standard-create.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requestedTransport } from './named.mjs';
import { writeEntry } from '../write-guard.mjs';
import { runWriteCommand } from './write-run.mjs';
import { PAUSE_WRITE_ID, pauseCreated } from './trial-create.mjs';

/** The registered write this command is (src/write-guard.mjs). The pause of --pause-after-create is ad.campaign.status, sent by trial-create's pauseCreated. */
export const WRITE_ID = 'ad.standard.create';
export { PAUSE_WRITE_ID };

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'marketing-target': { type: 'string' }, 'optimize-target': { type: 'string' },
    'spu-id': { type: 'list' }, 'note-id': { type: 'list' }, 'note-type': { type: 'list' }, 'note-source-type': { type: 'list' },
    name: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' }, bid: { type: 'string' }, pacing: { type: 'string' }, qcpx: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' },
    component: { type: 'string' }, comment: { type: 'string' }, 'search-word': { type: 'string' },
    'pause-after-create': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs standard-create — create ONE 标准投 商品推广 campaign like the 乘风 创编 page's 立即投放 (preview unless --execute)

  THIS SPENDS MONEY: the campaign starts delivering the moment it is created. The first real create is agreed object by object and budget by budget.

  --marketing-target <n>   3 商品推广 × 日常销售 (default) | 4 商品推广 × 笔记加热. The others (新客转化, 直播推广, …) are not built
  --spu-id <id>            the one product (required)
  --note-id <id>           a note to promote; repeatable or comma-separated (required; at most ${LIMITS.maxNotes} per run — this tool's own limit, the page allows ${LIMITS.pageMaxNotes}). Each must be bound to
                           the product (note_relate_spu); the platform picks none ("手动上传笔记", 白盒)
  --note-type <n>          per note (once for all, or once per --note-id in order): 0 无笔记 | 1 图文笔记 | 2 视频笔记; default from note/batch_note
  --note-source-type <n>   per note, same rule: 1 我的笔记 | 2 蒲公英合作笔记 | 4 主理人笔记 | 6 导购笔记 | 7 买手笔记 …; default from note/batch_note
  --name <text>            the campaign's name: trimmed, 1 to ${LIMITS.nameMax} characters, and not already a campaign's name (the page checks all of them)
  --budget <元|unlimited>  daily budget in 元, ${LIMITS.budgetMinYuan} to ${LIMITS.budgetMaxYuan} with at most two decimals (sent ×100 as 分), or "unlimited" (no cap at all)
  --roi <x>                日常销售 only: the target ROI, ${LIMITS.bidMinYuan} to ${LIMITS.roiMax}, e.g. 3.5 (sent ×100: 350)
  --bid <元>               笔记加热 only: the cost per interaction in 元, ${LIMITS.bidMinYuan} to the smaller of the budget and ${LIMITS.otherBidMax} (sent ×100)
  --optimize-target <n>    日常销售: 86 商品7日总支付ROI (default, the page's first) | 88 商品1日总支付ROI; 笔记加热: 1 互动量
  --pacing <p>             fast (加速投放, default: the page's for 控成本投放) | even (匀速投放: needs a daily budget — under 不限预算 the page sets 加速投放 and hides the control — and an
                           account without standard_create_workflow_optimization, whose new-plan page has no 投放速率)
  --qcpx <on|off>          日常销售 only, required: 智能优惠券 (the platform pays a coupon buyers see; the page's default is on, and it sends the flag even where its switch is disabled).
                           off is the page's switch + its confirmation: only for an account with chengfeng_qcpx and user/info isFriendlySeller (read first), else it is refused
  --start <YYYY-MM-DD>     the first day, not before today (Beijing); default today. A later day needs --end (a 自定义 range): the page starts a 长期投放 today. A future day may be ignored by the
                           platform: the read-back says what it stored
  --end <YYYY-MM-DD>       the last day (a 自定义 range); without it 长期投放 from today (the page's untouched default)
  --component <c>          the note's 转化组件: 日常销售 product (the only one the page offers) | 笔记加热 none (default) | product | search
  --comment <text>         the 置顶评论区 text, at most ${LIMITS.commentMax} characters: required for product when a note has none of its own on its product (the page would sample a backup text, which
                           this tool does not); for search it adds the 置顶评论区 position. A note's own text cannot be changed (the page disables it)
  --search-word <text>     search component only: the 搜索词, at most ${LIMITS.searchWordMax} characters (required)
  --pause-after-create     once the create answer names the campaign, send ONE pause (the same request campaign-status --action pause sends) before any read-back, then read that it is paused.
                           The create itself already started delivery: this only shortens it. If the pause is not confirmed the result says so and exits 1
  --execute                send it: first the reads (the feature flags the page's gates read; the account's state — user/info, user/apply/status_v2, resource/info — and an account the page marks
                           账号异常, or refuses 笔记加热, is refused here too; the name; the notes and their products), then ONE create, then the read-back. Creating starts delivery and spends money.
  (--pause-after-create over direct HTTP: the pause is a second write, ad.campaign.status, and goes over HTTP only when the registry records it as accepted; otherwise the run is
  refused before anything is read or sent)
${WRITE_PAGE_HELP}
The profile (what the body is): 新版 创编, 商品推广, 通投, 托管, 控成本投放; notes chosen by hand and bound to the one product; 直播快投 / 搜索快投 / 新客快投 and the AI 自动优化 switched OFF by
hand (the page opens with them ON: this is the state a seller gets by clicking them off, and the conservative one); 一键起量 off;
定向 the page's untouched default (智能定向, 地域 / 性别 / 年龄 不限, 拓展定向 开); 全时段. Read from the page's code; run live twice on 2026-10-15 (VALIDATION F46: 日常销售 created, paused at once, renamed, its end moved, deleted; F48: 笔记加热 created, paused at once, its end moved and moved back to 长期, deleted). Not reproduced (the result lists them): the page's
笔记预检, its 优选素材 read (photoFillInfo / titleFillInfo are sent empty), the 高级定向 prompt, 托管plus, the other ad positions, 自定义投放, 直播推广, 组合投放, 订单量类目标,
quick bids, a custom schedule, 黑盒推荐笔记.
Units: 元 and ROI with at most two decimals on the command line; whole numbers ×100 on the wire and in the read-back (ROI 3.5 → 350; 300 元 → 30000). Source: the page's code only.
The read-back (GET ad/detail) compares every field the page reads back; photoFillInfo / titleFillInfo / keywordInfo / liveUserId / the schedule placeholder / the page's timestamps have no
known read-back field and are listed as cannotVerify — so the row can end ACCEPTED_UNVERIFIED at best, never VERIFIED_SUCCESS.
A platform "no" (a 402 / 403 / -22 "continue?" answer, a list of 禁投笔记) is FAILED with its words and the run stops: this tool carries no continue, force or ignore flag.
Exit codes: 0 preview, 1 anything less than VERIFIED (read the row's outcome too — ACCEPTED_UNVERIFIED is the best this create can end), 2 usage or refused before sending, 77 login.
`;

const PROFILE = Object.freeze([
    '新版 创编 (enableProductPriority 1); 商品推广; 通投; 托管; 控成本投放 (biddingStrategy 7)',
    '笔记: 白盒 + 手动上传 (promotionTargetMode 0, enableManualSelectNote 1); each note bound to the one product (multiSpuList); the platform picks none',
    '直播快投 / 搜索快投 / 新客快投 switched OFF by hand — the page opens with all three ON (日常销售: windSearchSwitch 0 and no other quick key); 一键起量 off (日常销售: exploreState 0)',
    'AI 自动优化 switched OFF ("不启用") by hand — the page opens with it ON (optimizeTools {enable: false, optimizeType: []}); aigcMaterialList []; photoFillInfo / titleFillInfo []',
    '定向: 智能定向, 地域 / 性别 / 年龄 不限, 拓展定向 开 (the page\'s untouched default); 投放时段 全时段 (timePeriodType 0)',
]);

const NOT_REPRODUCED = Object.freeze([
    '笔记预检 (note/send_approval_pre + get_approval_result: it creates audit records, so it is not a read)',
    '优选素材 (batch/get/material/prefer/info): photoFillInfo / titleFillInfo are sent empty',
    'the page\'s balance reminder ("账户余额已不足…", a recharge nudge that blocks nothing): the account gates themselves ARE reproduced (user/info, user/apply/status_v2, resource/info)',
    '高级定向 prompt after notes are saved; 黑盒推荐笔记; 托管plus; 搜索 / 信息流 / 视频流 ad positions; 自定义投放; 直播推广; 组合投放; 订单量类目标; quick bids; a custom schedule',
]);

/** The part of a note entry that is only known after the reads, shown as such in a preview. */
const READ_LATER = (what) => `(read at --execute: ${what})`;

export async function run(opts, ctx) {
    // the pause of --pause-after-create is a write of its own: over HTTP it is sent only when the registry records it as accepted — this run's acceptance flag is the create's, not the
    // pause's — and a run that could not pause is refused before anything is announced, read or sent (the plan would be left delivering)
    if (opts.execute && opts['pause-after-create'] === true && requestedTransport(opts, ctx) === 'http' && !writeEntry(PAUSE_WRITE_ID)?.http) {
        throw usageError(`--pause-after-create over direct HTTP needs ${PAUSE_WRITE_ID} to be recorded as accepted over HTTP (xhs writes), and it is not: nothing was sent`,
            'Use the page transport for this run, or accept the pause over HTTP first (campaign-status --http-acceptance).');
    }
    const now = ctx.now ? ctx.now() : new Date();
    const today = todayInShanghai(now);
    const spec = readCreateOptions(opts, { today });
    const ts = targetSpec(spec.marketingTarget);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const creativityName = creativityNameOf(spec.name, stampOf(now));
    const enterTime = now.getTime();
    const headers = STANDARD_CREATE_HEADERS.map(([k, v]) => [k, v]);
    const pausing = opts['pause-after-create'] === true;
    const sleep = typeof ctx.sleep === 'function' ? ctx.sleep : (ms) => new Promise((r) => setTimeout(r, ms));

    // the preview: the page's body with the fields that need a read marked as such
    const previewNotes = spec.noteIds.map((noteId, i) => ({
        noteId,
        noteType: spec.noteTypes ? spec.noteTypes[i] : READ_LATER('note/batch_note'),
        noteSourceType: spec.noteSourceTypes ? spec.noteSourceTypes[i] : READ_LATER('note/batch_note'),
        spu: { spuId: spec.spuId, spuType: READ_LATER('spu/note_relate_spu'), spuOwnerSellerId: READ_LATER('spu/note_relate_spu') },
        relateComment: spec.component === 'product' && spec.comment === null ? READ_LATER('note_relate_comment, or --comment') : null,
    }));
    const previewBody = buildCreateBody(spec, previewNotes, { creativityName, enterTime, submitTime: READ_LATER('the moment of the send') });
    if (spec.component === 'product') for (const e of previewBody.creativityConfig.creativityList) e.userDefineComment = READ_LATER('false when the note has its own text, else true');
    const previewPlan = readBackPlan(previewBody);
    const target = { kind: 'campaign', id: null, request: req(site, P.create, { body: previewBody, headers }), requested: {}, unverifiable: previewPlan.unverifiable };

    const header = {
        object: 'campaign', kind: 'standard', marketingTarget: spec.marketingTarget, marketingTargetName: ts.name, optimizeTarget: spec.optimizeTarget, spuId: spec.spuId, noteIds: spec.noteIds,
        component: spec.component, budget: spec.budget.unlimited ? 'unlimited' : formatFen(spec.budget.fen), bid: formatFen(spec.bidFen), delivery: spec.timeType === E.timeLongTerm ? `from ${spec.startTime}, 长期投放` : `${spec.startTime} to ${spec.expireTime}`,
        profile: PROFILE, notReproduced: NOT_REPRODUCED,
        money: 'the campaign delivers as soon as it exists: the daily budget is spent against the bid; 不限预算 is no cap at all. Undo is a pause (a delete cannot be taken back); spent money is not returned',
        undo: pauseHint('<the campaignId the create answers with>'),
        units: {
            options: `元 (budget, ${ts.bid === 'roi' ? '--roi is the ROI itself' : '--bid is 元 per interaction'}), at most two decimals`,
            wire: '分 / ROI × 100, whole numbers: 300 元 → campaignDayBudget 30000; ROI 3.5 → constraintValue 350; 互动成本 1.5 元 → 150',
            readBack: 'the same ×100 fields of baseConfig in GET ad/detail',
            source: 'page code (Hn(x, 100) of module 77817; ÷100 in the detail → form mappings of module 47006); one real plan (2026-10-15, F46) sent 30000 / 456 and read 30000 / 456 back — consistent, but no figure the platform itself displays was compared',
        },
        ...(pausing ? { pauseAfterCreate: 'requested: ONE pause is sent as soon as the create answer names the campaign, before the read-back' } : {}),
        reads: ['common/whitelist/userid', 'user/info (the account gate; isFriendlySeller for --qcpx off)', 'user/apply/status_v2 (the account gate)', 'resource/info (the account gate)',
            'campaign/base/list (name)', 'note/batch_note', 'spu/note_relate_spu', ...(spec.component === 'product' ? ['note_relate_comment'] : [])],
    };

    let pause = null;
    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: APP, targets: [target], header,
        announce: `reads first (feature flags, the account's state, the name, ${spec.noteIds.length} note${spec.noteIds.length === 1 ? '' : 's'} and their products${spec.component === 'product' ? ', their own 置顶评论区 text' : ''}); then ONE ad/ad/create — `
            + `the campaign STARTS DELIVERING and spends money${pausing ? '; ONE pause as soon as the answer names it' : ''}; then ad/detail read back`,
        previewNote: 'nothing was read or sent; --execute reads what the page reads, applies its rules (a rule that fails → STATE_CONFLICT, nothing sent), sends ONE create and reads the campaign back. Not yet run on a real account',
        undo: (tg, after) => (after?.id ? pauseHint(after.id) : null),
        recheck: (tg) => (tg.id ? `xhs campaigns --kind standard --search ${tg.id} --search-type id   (the plan's row: campaignEnable, campaignFilterState) — read before sending anything again`
            : `xhs campaigns --kind standard --search <the name you gave> --search-type name   (the create may have gone out: find the plan by its name) — read before sending anything again`),
        settle: { attempts: 3, delayMs: 2000 },
        explain: explainReadBack,
        hooks: ({ t, site: s, timeoutMs, read }) => {
            const readDetail = async (id) => {
                // a plan just created may not be readable at once: only PLATFORM_ERROR is read again (a read, never the write); login and risk control stop at once
                let last;
                for (let i = 0; i < 3; i += 1) {
                    try {
                        return (await read(P.detail, { query: { campaignId: String(id) } })).data;
                    } catch (err) {
                        if (err?.code !== 'PLATFORM_ERROR') throw err;
                        last = err;
                        if (i < 2) await sleep(2000);
                    }
                }
                throw last;
            };
            return {
                readBefore: async (tg) => {
                    const flags = readFlags((await read(P.whitelist, { body: { checkNameList: [...FLAG_NAMES], type: 0 } })).data);
                    // user/info is read once, when something needs it: the 智能优惠券 switch (待开启) is usable only by a friendly seller, and the account gate reads the rest of it
                    let userData;
                    const user = async () => { if (userData === undefined) userData = (await read(P.user)).data; return userData; };
                    const friendly = spec.qcpxFlag === E.qcpxPending && flags[FLAGS.qcpxSwitch] === true ? readFriendly(await user()) : undefined;
                    const gates = gateProblems(spec, flags, { friendly });
                    if (gates.length) return { judged: { conflict: gates.join('; ') } };

                    // the account: the page disables 立即投放 for an abnormal account and 笔记加热 for some account types (the user library, module 23167)
                    const account = readAccountState({
                        user: await user(),
                        apply: (await read(P.applyStatus, { method: 'POST' })).data,
                        resource: (await read(P.resourceInfo, { method: 'POST' })).data,
                    });
                    const accountGate = accountProblems(spec, account);
                    if (accountGate.length) return { flags, judged: { conflict: accountGate.join('; ') } };

                    // the page's duplicate-name check (CampaignInfo): all marketing targets, 100 per page, an exact name
                    let taken = false;
                    for (let pageIndex = 1; ; pageIndex += 1) {
                        if (pageIndex > 30) throw new XhsError('SCHEMA_MISMATCH', 'campaign/base/list reported more than 30 pages for one name; the duplicate check is not complete, nothing was sent');
                        const r = readNamePage((await read(P.nameList, { body: nameListBody(spec.name, pageIndex) })).data, spec.name);
                        if (r.taken) { taken = true; break; }
                        if (pageIndex >= r.totalPage) break;
                    }
                    if (taken) return { flags, judged: { conflict: `a campaign is already named "${spec.name}" (the page: 计划名称已存在): choose another --name` } };

                    // the notes the page adds by id: the rows, their products, and — for a 商品组件 — the text a note already has on its product
                    const noteList = { noteIdList: spec.noteIds };
                    const { rows, missing } = readNoteRows((await read(P.batchNote, { body: noteList })).data, spec.noteIds, { noteTypes: spec.noteTypes, noteSourceTypes: spec.noteSourceTypes });
                    if (missing.length) return { flags, judged: { conflict: missingNotesProblem(missing) } };
                    const relate = readRelateSpu((await read(P.noteRelateSpu, { body: noteList })).data);
                    const comments = spec.component === 'product' ? readRelateComments((await read(P.noteRelateComment, { body: noteList })).data) : new Map();
                    const resolved = resolveNotes(spec, { rows, missing, relate, comments, flags });
                    if (resolved.conflicts.length) return { flags, judged: { conflict: resolved.conflicts.join('; ') } };

                    const submitTime = (ctx.now ? ctx.now() : new Date()).getTime();
                    const body = buildCreateBody(spec, resolved.notes, { creativityName, enterTime, submitTime });
                    const problem = standardCreateProblem(body);
                    if (problem) throw new XhsError('WRITE_GUARD', `the body this command built is not the page's: ${problem}; nothing was sent`);
                    tg.request = req(site, P.create, { body, headers });
                    const plan = readBackPlan(body);
                    tg.requested = plan.requested;
                    tg.unverifiable = plan.unverifiable;
                    // a video note's cover frames are made by the platform's own job before the page sends (creative/trigger/img/generate, then the 优选素材 read); this tool sends none
                    const videoNotes = resolved.notes.filter((n) => n.noteType === 2).map((n) => n.noteId);
                    if (videoNotes.length) ctx.note(`[NOTE] ${videoNotes.length === 1 ? 'note' : 'notes'} ${videoNotes.join(', ')} ${videoNotes.length === 1 ? 'is a video note' : 'are video notes'}: the page first has its cover frames made (creative/trigger/img/generate, then batch/get/material/prefer/info) and sends the ones it got; this tool sends photoFillInfo [] for it`);
                    return { flags, notes: resolved.notes, judged: {}, approvalPre: flags[FLAGS.approvalPre] === true, videoNotes };
                },
                atDesired: () => false,
                conflict: (tg, before) => (typeof before?.judged?.conflict === 'string' ? before.judged.conflict : null),
                // a platform "no" is shown with what it said beyond its words: the notes it refuses to promote (the page lets the seller drop them and send again; this tool does not)
                failure: (tg, answer) => {
                    const list = answer.env.json?.data?.notesProhibited;
                    if (!Array.isArray(list) || list.length === 0) return null;
                    const items = list.filter((x) => x !== null && typeof x === 'object').map((x) => ({ noteId: x.noteId === undefined ? null : String(x.noteId), spuIds: Array.isArray(x.spuIds) ? x.spuIds.map(String) : [] }));
                    return { notesProhibited: items, detail: `The platform refuses ${items.length} note${items.length === 1 ? '' : 's'} (notesProhibited). The page offers to drop them and send again; this tool does not: choose other notes.` };
                },
                readAfter: async (tg, answer, before) => {
                    const id = answer.data?.campaignId;
                    if (id === undefined || id === null || id === '') throw new Error('the create answer carried no data.campaignId, so there is nothing to read back');
                    tg.id = String(id);
                    // the pause comes before any read-back: every read first is delivery that goes on. Once: a settle read-back is not a second pause
                    if (pausing && pause === null) {
                        pause = await pauseCreated({ t, site: s, id: Number(id), timeoutMs, today: todayInShanghai(ctx.now ? ctx.now() : new Date()), kind: 'standard' });
                    }
                    const data = await readDetail(id);
                    const observed = observedFromDetail(data, tg.requested);
                    const notes = [];
                    if (pause) notes.push(`paused right after the create: ${pause.confirmed ? 'confirmed (campaignEnable 0)' : 'NOT confirmed'}`);
                    if (before?.videoNotes?.length) notes.push(`video note${before.videoNotes.length === 1 ? '' : 's'} ${before.videoNotes.join(', ')} sent with no cover frames (photoFillInfo []): the page makes them first; the platform may have used the note's own cover`);
                    if (before?.approvalPre) notes.push('the page pre-audits the notes on this account (arkad_note_approval_pre); this tool does not, the platform audits the creatives after the create');
                    return { id: String(id), observed, notes };
                },
                report: (tg, before, after) => ({
                    standardCreate: {
                        campaignId: after.id, marketingTarget: spec.marketingTarget, notes: before.notes.length,
                        ...(spec.component === 'product'
                            ? { commentFrom: { note: before.notes.filter((n) => n.commentSource === 'note').length, option: before.notes.filter((n) => n.commentSource === 'option').length } } : {}),
                    },
                }),
            };
        },
    });

    // --pause-after-create: its result next to the plan's, and the exit code says when it is not confirmed
    const item = out.result.items?.[0];
    if (pausing) {
        // a row that was not sent, or that the platform refused, made no campaign; the others may have (a lost answer, an answer without an id)
        const created = item && !item.notSent && !['STATE_CONFLICT', 'NO_CHANGE_NEEDED', 'FAILED'].includes(item.outcome);
        if (!out.result.executed) {
            out.result.pauseAfterCreate = { requested: true, sent: false, note: 'preview: after the create answers with a campaignId, ONE pause (campaign/update/status actionType 2) is sent before the read-back' };
        } else if (pause) {
            out.result.pauseAfterCreate = pause;
            if (!pause.confirmed) {
                out.exitCode = Math.max(out.exitCode, 1);
                ctx.note(`[PLAN_MAY_BE_ON] the pause was not confirmed${pause.message ? ` (${pause.message})` : ''}. Read it: xhs campaigns --kind standard --search ${item?.targetId ?? '<id>'} --search-type id; pause it by hand: ${pauseHint(item?.targetId ?? '<id>')}`);
            }
        } else if (created) {
            const lost = item.outcome === 'INDETERMINATE';
            out.result.pauseAfterCreate = {
                requested: true, sent: false, confirmed: false,
                message: lost ? 'the create got no answer, so there is no campaign id to pause' : 'the create answer named no campaign, so there was nothing to pause',
            };
            out.exitCode = Math.max(out.exitCode, 1);
            ctx.note('[PLAN_MAY_BE_ON] the create may have gone out without a campaign id: find the plan by its name (xhs campaigns --kind standard --search <name> --search-type name) and pause it by hand with campaign-status');
        } else {
            out.result.pauseAfterCreate = { requested: true, sent: false, confirmed: false, message: 'no campaign was created, so there was nothing to pause' };
        }
    }
    return out;
}

// `trial-create`: create a 全域推广 (r2) campaign the way the 新客试投 page's 立即投放 does.
//
// Without --execute: the exact body and path, nothing read, nothing sent, no browser.
// With --execute: sent exactly once (POST /api/edith/ad/r2/ad/create), then read back with r2/ad/detail
// {campaignId} and judged field by field (src/write-plan.mjs); every body key is either compared or reported as
// cannotVerify, and a row with anything in cannotVerify is never VERIFIED_SUCCESS. The page's create starts delivery at once —
// there is no "create paused" in this flow — and a lost answer is never re-sent: a second send can create a
// second campaign. Two options shorten the way from "typed" to "safe": --auto-notes reads the recommended notes at --execute and builds
// r2MaterialSetting itself (what trial-notes + --material-setting-file do by hand), and --pause-after-create sends the registered pause
// (ad.campaign.status) in the same run, before any read-back, once the create answer names the campaign. What is not yet known about this endpoint
// is listed in src/ad/r2.mjs and docs/REVERSE-ENGINEERING.md §五.
//
// --note-id names the notes to promote with (the page's 「手动上传笔记」): at --execute the notes are read and judged first — note/batch_note for their rows, the picker's own grey-out rules,
// the relation of 买手笔记 / 购物笔记 to the SPU, then the platform's validation note/batch-check per SPU (the page's 「ID批量添加」 / URL-prefill path, src/ad/notes.mjs) — and r2MaterialSetting is
// built from them with noteRecType 0 and enableManualSelectNote 1. A note that fails any of it ends the run as STATE_CONFLICT with nothing sent. It is one of three sources of the
// notes, with --auto-notes and --material-setting*; the manual notes read back through detailData.manualNoteIds (the rest of r2MaterialSetting still has no read-back field).
//
// Transport: the page transport as ever. Direct HTTP goes through the same gate as every registered write (requireWriteTransport → httpWriteGate): closed unless the registry records
// ad.r2.create as accepted over HTTP, or this is its ACCEPTANCE run (--transport http --http-acceptance, one create). With --pause-after-create the pause goes over HTTP too, and is sent
// only when the registry records ad.campaign.status as accepted (the acceptance flag is the create's, not the pause's).

import fs from 'node:fs';
import { usageError } from '../errors.mjs';
import { R2_CREATE_HEADERS, R2_PATHS, buildR2CreateBody, explainReadBack, observedFromDetail, readBackPlan } from '../ad/r2.mjs';
import { CAMPAIGN_PATHS, campaignListBody, campaignState, statusBody } from '../ad/campaigns.mjs';
import { todayInShanghai } from '../dates.mjs';
import { readPlatform, writePlatform } from '../platform.mjs';
import { parseJsonOption } from '../request.mjs';
import { planExitCode, runWritePlan } from '../write-plan.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, httpWriteNote, listField, listOption, req, requireWriteTransport, withPage } from './named.mjs';
import { writeEntry } from '../write-guard.mjs';
import { readMaterialSetting } from './trial-notes.mjs';
import { MAX_R2_NOTE_COUNT, manualReadBack, planManualNotes, seenManualNoteIds } from '../ad/notes.mjs';
import { noteReader, resolveManualNotes } from './ad-notes.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'ad.r2.create';
/** The pause that --pause-after-create sends: the registered write of campaign-status. */
export const PAUSE_WRITE_ID = 'ad.campaign.status';
/** The app whose signature the 乘风 requests carry (src/sign.mjs). */
const APP = 'ads-cf';

export const options = {
    ...PAGE_OPTIONS,
    ...WRITE_OPTIONS,
    promote: { type: 'string' },
    'spu-id': { type: 'list' },
    'live-user-id': { type: 'string' },
    roi: { type: 'string' },
    budget: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    'exclude-note-id': { type: 'list' },
    'qcpx-flag': { type: 'string' },
    'new-customer-roi': { type: 'string' },
    'new-customer-ratio': { type: 'string' },
    'marketing-target': { type: 'string' },
    'optimize-target': { type: 'string' },
    'material-setting': { type: 'string' },
    'material-setting-file': { type: 'string' },
    extra: { type: 'string' },
    'auto-notes': { type: 'boolean' },
    'note-id': { type: 'list' },
    'allow-unrelated-notes': { type: 'boolean' },
    'pause-after-create': { type: 'boolean' },
    execute: { type: 'boolean' },
};

export const help = `xhs trial-create — create a 全域推广 campaign like the 新客试投 page (preview unless --execute)

  --promote <p>             goods (default, 商品推广) | live (直播推广)
  --spu-id <id>             SPU to promote; repeatable or comma-separated (goods: required)
  --live-user-id <id>       live: the live room's user id
  --roi <x>                 目标投入产出比, e.g. 3.5 (sent ×100: 350) (required)
  --budget <元|unlimited>   daily budget in 元, e.g. 300 (sent ×100), or "unlimited" (required)
  --start <YYYY-MM-DD>      default: today in Beijing time
  --end <YYYY-MM-DD>        default: 长期投放
  --exclude-note-id <id>    note to exclude; repeatable
  --qcpx-flag <n>           default 1 (the page's default)
  --new-customer-roi <x>    turn 新客快投 on with this ROI (×100)
  --new-customer-ratio <r>  newCustomerBidRatio, sent as given (needs --new-customer-roi)
  --marketing-target <n>    override (default 3 goods / 8 live)
  --optimize-target <n>     override (default 83 goods / 84 live)
  --material-setting <json> r2MaterialSetting: the per-SPU note list the page always sends
                            ([{ecomBizSpuId, noteSetting:[…]}]); build it with trial-notes (read only).
                            Required with --execute unless --auto-notes or --note-id gives the notes. --material-setting-file <file> reads it from a file
  --auto-notes              at --execute: read the recommended notes first and build r2MaterialSetting from them (what trial-notes does), so one
                            command is enough; refused, nothing sent, when an SPU has no recommended note (the page warns about that)
  --note-id <id>            promote with THESE notes (the page's 手动上传笔记); repeatable or comma-separated. With one --spu-id a bare note id goes under it; with
                            several every entry is <spuId>:<noteId>; for --promote live a plain list. One of --note-id, --auto-notes, --material-setting* — not two.
                            At --execute the notes are read and judged first (note/batch_note, the picker's grey-out rules, the relation of 买手笔记 / 购物笔记
                            to the SPU, then the platform's own note/batch-check per SPU); any note that fails stops the run as STATE_CONFLICT with nothing sent.
                            Sent as r2MaterialSetting entries {noteId, noteSourceType, noteRecType 0, noteType} with enableManualSelectNote 1 — ONLY these notes:
                            the platform's recommended ones (what the page adds beside them while arkad_r2_ube is off) are not added. A note may not also be
                            in --exclude-note-id. At most 200 different notes (the page's limit; its remote config can differ)
  --allow-unrelated-notes   with --note-id: also accept a note that spu/note_relate_spu does not relate to its SPU. By default every named note must be related to the
                            SPU it goes under (a relation row with a valid SKU) — the page itself only asks that of 买手笔记 / 购物笔记 and lets an ordinary
                            note be added to any product by hand
  --extra <json>            extra top-level fields, merged last
  --pause-after-create      once the create answer names the campaign, send ONE pause (the same request campaign-status --action pause sends)
                            before any read-back, then read that it is paused. The create itself already started delivery: this only
                            shortens it. If the pause is not confirmed the result says so, exits 1 and prints the command to pause by hand.
                            Over direct HTTP the pause is a second write (ad.campaign.status) and goes only when the registry records it as accepted over HTTP;
                            otherwise the run is refused before anything is read or sent
  --execute                 send it: ONE create, then read it back. Creating starts delivery and spends money.
${WRITE_PAGE_HELP}
The preview lists "cannotVerify": fields that will be sent but cannot be read back; while it is not empty
the row cannot end VERIFIED_SUCCESS.
Exit codes: 0 preview or VERIFIED, 1 anything less (read the row's outcome too), 2 usage or refused before
sending, 77 login. Unlike the Taobao tool layer, a FAILED / INDETERMINATE / ACCEPTED_UNVERIFIED row exits 1.
`;

function intOption(opts, name) {
    if (opts[name] === undefined) return undefined;
    if (!/^-?\d+$/.test(opts[name])) throw usageError(`--${name} must be an integer`);
    return Number(opts[name]);
}

function numberOption(opts, name) {
    if (opts[name] === undefined) return undefined;
    const n = Number(opts[name]);
    if (!Number.isFinite(n)) throw usageError(`--${name} must be a number`);
    return n;
}

function materialSettingOption(opts) {
    if (opts['material-setting'] !== undefined && opts['material-setting-file'] !== undefined) {
        throw usageError('give --material-setting or --material-setting-file, not both');
    }
    let v = parseJsonOption('material-setting', opts['material-setting']);
    if (opts['material-setting-file'] !== undefined) {
        let text;
        try {
            text = fs.readFileSync(opts['material-setting-file'], 'utf8');
        } catch (err) {
            throw usageError(`cannot read --material-setting-file (${err.code || err.message})`);
        }
        v = parseJsonOption('material-setting-file', text);
    }
    if (v !== undefined && !Array.isArray(v)) throw usageError('r2MaterialSetting must be a JSON array ([{ecomBizSpuId, noteSetting:[…]}])');
    return v;
}

/** The write target for a create body: the request, and one read-back check or "cannot verify" per body key. */
export function createTarget(body, request) {
    const { requested, unverifiable } = readBackPlan(body);
    // The manual notes: r2MaterialSetting stays unverifiable as a whole (which SPU a note went under, noteSourceType, noteType, the recommended entries have no read-back field), but the SET of
    // manual note ids is what detailData.manualNoteIds says — compared when the detail can speak for the body (one SPU or a live room).
    if (Number(body.enableManualSelectNote) === 1) {
        const manual = manualReadBack(body);
        Object.assign(requested, manual.requested);
        if (manual.reason !== null) {
            const at = unverifiable.findIndex((u) => u.field === 'r2MaterialSetting');
            if (at >= 0) unverifiable[at] = { field: 'r2MaterialSetting', reason: manual.reason };
        }
    }
    return { kind: 'campaign', id: null, request, body, requested, unverifiable };
}

/** A create answer + the r2/ad/detail answer → what runWritePlan compares. Pure; exported for tests. */
export function readBackFromDetail(target, answerData, detailData) {
    const id = answerData?.campaignId;
    if (id === undefined || id === null || id === '') throw new Error('the create answer carried no data.campaignId, so there is nothing to read back');
    const { manualNoteIds, ...fromRules } = target.requested;       // manualNoteIds is not a key of the create body: it has its own rule (src/ad/notes.mjs)
    const { observed, notes } = observedFromDetail(detailData, fromRules);
    if (observed && manualNoteIds !== undefined) observed.manualNoteIds = seenManualNoteIds(detailData);
    return { id: String(id), observed, notes };
}

/** Options → create body. Pure; exported for tests. */
export function bodyFromOptions(opts, { today } = {}) {
    const extra = parseJsonOption('extra', opts.extra);
    if (extra !== undefined && (extra === null || typeof extra !== 'object' || Array.isArray(extra))) throw usageError('--extra must be a JSON object');
    return buildR2CreateBody({
        promote: opts.promote,
        marketingTarget: intOption(opts, 'marketing-target'),
        optimizeTarget: intOption(opts, 'optimize-target'),
        spuIds: listOption(opts['spu-id']),
        liveUserId: opts['live-user-id'],
        roi: opts.roi,
        budget: opts.budget,
        start: opts.start,
        end: opts.end,
        excludeNoteIds: listOption(opts['exclude-note-id']),
        qcpxFlag: intOption(opts, 'qcpx-flag'),
        newCustomerRoi: opts['new-customer-roi'],
        newCustomerRatio: numberOption(opts, 'new-customer-ratio'),
        materialSetting: materialSettingOption(opts),
        enableManualSelectNote: listOption(opts['note-id']).length > 0,
        extra,
    }, today ? { today } : undefined);
}

/**
 * The pause of --pause-after-create: ONE campaign/update/status {actionType: 2, campaignIds: [id]} and one list read of that campaign's switch. It is a write that may have gone out
 * without an answer, so nothing here is retried; `confirmed` is true only when the list row says campaignEnable 0. `kind` is the list the campaign is in: r2 (简单投, the
 * default) or standard (标准投, standard-create).
 */
export async function pauseCreated({ t, site, id, timeoutMs, today, kind = 'r2' }) {
    const out = { requested: true, sent: true, answeredOk: null, message: null, campaignEnable: null, confirmed: false, ms: null };
    const startedAt = Date.now();
    try {
        const answer = await writePlatform(t, req(site, CAMPAIGN_PATHS.status, { body: statusBody('pause', [id]) }), { write: PAUSE_WRITE_ID, timeoutMs, app: APP });
        out.answeredOk = answer.env.ok === true;
        if (!out.answeredOk) out.message = answer.env.message || `code ${answer.env.code}`;
    } catch (err) {
        out.answeredOk = false;
        out.message = err.message;
        if (err.requestNotSent === true) out.sent = false;
    }
    out.ms = Date.now() - startedAt;
    try {
        const body = campaignListBody({ kind, promote: 'all', start: today, end: today, search: String(id), searchType: 'id', columns: ['campaignFilterState'] });
        const rows = listField((await readPlatform(t, req(site, CAMPAIGN_PATHS.list, { body }), { timeoutMs, app: APP })).data, 'dataList', 'campaign list');
        const state = campaignState(id, rows);
        out.campaignEnable = state.found ? state.enabled : null;
    } catch (err) {
        out.readError = err.message;
    }
    out.confirmed = out.campaignEnable === 0;
    return out;
}

export async function run(opts, ctx) {
    const noteEntries = listOption(opts['note-id']);
    const manual = noteEntries.length > 0;
    const autoNotes = opts['auto-notes'] === true;
    const promote = opts.promote ?? 'goods';
    const body = bodyFromOptions(opts);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const request = req(site, R2_PATHS.create, { body, headers: R2_CREATE_HEADERS.map(([k, v]) => [k, v]) });
    const target = createTarget(body, request);
    const preview = () => ({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body });
    if (autoNotes && (opts['material-setting'] !== undefined || opts['material-setting-file'] !== undefined)) {
        throw usageError('--auto-notes builds r2MaterialSetting itself: give it or --material-setting / --material-setting-file, not both');
    }
    // --note-id: the third source of r2MaterialSetting. Everything that needs no read is decided here, before anything is read.
    let notePlan = null;
    if (!manual && opts['allow-unrelated-notes']) throw usageError('--allow-unrelated-notes relaxes the check of --note-id: give --note-id');
    if (manual) {
        if (autoNotes) throw usageError('--note-id names the notes to promote with and --auto-notes takes the platform\'s recommended ones: give one of them, not both');
        if (opts['material-setting'] !== undefined || opts['material-setting-file'] !== undefined) {
            throw usageError('--note-id builds r2MaterialSetting itself: give it or --material-setting / --material-setting-file, not both');
        }
        const extra = parseJsonOption('extra', opts.extra);
        for (const key of ['r2MaterialSetting', 'enableManualSelectNote']) {
            if (extra && typeof extra === 'object' && key in extra) throw usageError(`--note-id sets ${key} itself; it is not also given in --extra`);
        }
        notePlan = planManualNotes({ entries: noteEntries, promote, spuIds: listOption(opts['spu-id']) });
        const excluded = new Set(listOption(opts['exclude-note-id']));
        const both = notePlan.noteIds.filter((id) => excluded.has(id));
        if (both.length) {
            throw usageError(`note ${both.join(', ')} is in --note-id and in --exclude-note-id: the page filters excludeNoteIds out of the RECOMMENDED notes only, so it would be sent as a manual note and as an exclusion at once; nothing was read or sent`);
        }
    }

    if (!opts.execute) {
        const plan = await runWritePlan({ targets: [target], execute: false, preview, send: null, readAfter: null });
        const notes = [];
        if (autoNotes) notes.push('--auto-notes: r2MaterialSetting is read at --execute (the recommended notes of the SPUs); it is not in this body yet');
        if (manual) {
            notes.push(`--note-id: at --execute ${notePlan.noteIds.length} note(s) are read first (common/whitelist/userid, note/batch_note, spu/note_relate_spu${opts['allow-unrelated-notes'] ? ' for 买手笔记 / 购物笔记' : ' for every one: each must be related to its SPU'}, note/batch-check per SPU); r2MaterialSetting is built from `
                + 'the rows with noteRecType 0 and is not in this body yet; enableManualSelectNote is 1; a note that fails any of it ends the run as STATE_CONFLICT with nothing sent');
        }
        if (opts['pause-after-create']) notes.push('--pause-after-create: after the create answers with a campaignId, ONE pause (campaign/update/status actionType 2) is sent before the read-back');
        return {
            result: {
                site: site.id, executed: false, ...plan, ...(notes.length ? { options: notes } : {}),
                ...(manual ? { manualNotes: { groups: notePlan.groups, distinctNotes: notePlan.noteIds.length, limit: promote === 'live' ? null : MAX_R2_NOTE_COUNT } } : {}),
                note: 'nothing was sent; --execute creates the campaign and starts delivery',
            },
            exitCode: 0,
        };
    }
    if (!autoNotes && !manual && body.r2MaterialSetting === undefined) {
        throw usageError('the page always sends r2MaterialSetting (the notes each SPU is promoted with); nothing was sent',
            'Pass --auto-notes (read at --execute), --note-id (the notes you choose), or build it with: node bin/xhs.mjs trial-notes --spu-id … --out setting.json and pass --material-setting-file setting.json.');
    }
    // before anything is announced: direct HTTP is closed unless the registry records this write as accepted or this is its acceptance run
    const { transport: via, acceptanceRun } = requireWriteTransport(opts, ctx, { write: WRITE_ID, app: APP });
    const pausing = opts['pause-after-create'] === true;
    // the pause of --pause-after-create is a write of its own: over HTTP it is sent only when the registry records it as accepted — this run's acceptance flag is the create's, not the
    // pause's — and a run that could not pause is refused before anything is announced, read or sent (the plan would be left delivering)
    if (pausing && via === 'http' && !writeEntry(PAUSE_WRITE_ID)?.http) {
        throw usageError(`--pause-after-create over direct HTTP needs ${PAUSE_WRITE_ID} to be recorded as accepted over HTTP (xhs writes), and it is not: nothing was sent`,
            'Use the page transport for this run, or accept the pause over HTTP first (campaign-status --http-acceptance).');
    }
    ctx.note(`[WRITE] ${autoNotes ? 'the recommended notes are read first; then ' : manual ? 'the notes named are read and judged first; then ' : ''}one r2/ad/create${pausing ? ', ONE pause as soon as the answer names the campaign' : ''}, then one r2/ad/detail read-back. The campaign starts delivering once created.`);
    if (via === 'http') ctx.note(httpWriteNote(WRITE_ID, acceptanceRun));
    const where = via === 'http' ? { transport: 'http', httpAcceptanceRun: acceptanceRun } : {};
    return withPage(opts, ctx, async ({ t, timeoutMs }) => {
        let sendBody = body;
        let before = null;
        if (autoNotes) {
            const spuIds = listOption(opts['spu-id']);
            const { materialSetting: ms } = await readMaterialSetting({ t, site, timeoutMs, promote, spuIds, liveUserId: opts['live-user-id'], excludeNoteIds: listOption(opts['exclude-note-id']) });
            const empty = ms.filter((e) => e.noteSetting.length === 0).map((e) => e.ecomBizSpuId ?? '(live room)');
            if (empty.length) {
                throw usageError(`no recommended note for ${empty.join(', ')}: the page warns about this before creating; nothing was sent`,
                    'Choose notes by hand (trial-notes shows what the platform recommends) and pass --material-setting-file, or leave that SPU out.');
            }
            sendBody = bodyFromOptions({ ...opts, 'material-setting': JSON.stringify(ms), 'material-setting-file': undefined, 'auto-notes': undefined });
        } else if (manual) {
            before = await resolveManualNotes({ read: noteReader({ t, site, timeoutMs }), plan: notePlan, promote, body, liveUserId: opts['live-user-id'], requireRelated: opts['allow-unrelated-notes'] !== true });
            if (before.ok) sendBody = bodyFromOptions({ ...opts, 'material-setting': JSON.stringify(before.materialSetting), 'material-setting-file': undefined });
        }
        const sendRequest = req(site, R2_PATHS.create, { body: sendBody, headers: R2_CREATE_HEADERS.map(([k, v]) => [k, v]) });
        const sendTarget = createTarget(sendBody, sendRequest);
        let pause = null;
        const plan = await runWritePlan({
            targets: [sendTarget],
            execute: true,
            preview: () => ({ method: sendRequest.method, url: sendRequest.url, headers: Object.fromEntries(sendRequest.headers), body: sendBody }),
            // --note-id: the reads above are the "before" of this write — a note the page or the platform refuses is STATE_CONFLICT, and nothing is sent
            ...(before ? { readBefore: async () => before, conflict: (tg, b) => (b.ok ? null : b.problems.join('; ')) } : {}),
            send: (tg) => writePlatform(t, tg.request, { write: WRITE_ID, timeoutMs, app: APP }),
            explain: explainReadBack,
            readAfter: async (tg, answer) => {
                const id = answer.data?.campaignId;
                if (id === undefined || id === null || id === '') return readBackFromDetail(tg, answer.data, null);
                // The pause comes before any read-back: every read first is delivery that goes on.
                if (pausing) pause = await pauseCreated({ t, site, id: Number(id), timeoutMs, today: todayInShanghai() });
                const detail = await readPlatform(t, req(site, R2_PATHS.detail, { body: { campaignId: Number(id) } }), { timeoutMs, app: APP });
                const back = readBackFromDetail(tg, answer.data, detail.data?.detailData);
                if (pause) back.notes = [...(back.notes ?? []), `paused right after the create: ${pause.confirmed ? 'confirmed (campaignEnable 0)' : 'NOT confirmed'}`];
                return back;
            },
        });
        if (plan.stopped) ctx.note(plan.stopped.message);
        let exitCode = planExitCode(plan);
        if (pausing && !pause) {
            // no campaignId in the answer: nothing to pause, and the create itself is not read back either. When the platform SAID NO (FAILED: live 2026-10-14, code 10002 「商品暂无关联笔记」)
            // nothing was created — that is not a plan that may be on
            const refused = plan.items[0]?.outcome === 'FAILED';
            pause = {
                requested: true, sent: false, confirmed: false, nothingToPause: refused,
                message: refused ? 'the platform refused the create, so nothing was created and there was nothing to pause' : 'the create answer named no campaign, so there was nothing to pause',
            };
        }
        if (pause && !pause.confirmed && !pause.nothingToPause) {
            exitCode = Math.max(exitCode, 1);
            const id = plan.items[0]?.targetId;
            ctx.note(`[PLAN_MAY_BE_ON] the pause was not confirmed${pause.message ? ` (${pause.message})` : ''}. ${id ? `Read it: xhs campaigns --search ${id}; pause it by hand: xhs campaign-status --campaign-id ${id} --action pause --execute` : 'Find the campaign: xhs campaigns --kind r2 --search-type spu --search <SPU>'}.`);
        }
        return {
            result: {
                site: site.id, ...where, executed: true, ...plan, ...(pause ? { pauseAfterCreate: pause } : {}),
                ...(before ? { manualNotes: before.report } : {}),
                stopped: plan.stopped ? { code: plan.stopped.code, message: plan.stopped.message } : null,
            },
            exitCode,
        };
    }, { writes: true, write: WRITE_ID, app: APP });
}

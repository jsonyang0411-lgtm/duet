// `campaign-batch-status`: PAUSE many 乘风 campaigns in one run — the 推广管理 page's batch bar 「暂停」. The single `campaign-status` is unchanged (it sends one request per campaign and also resumes and
// deletes); this is its batch counterpart for the one direction that is safe to do in a hurry.
//
// Why it exists: stopping the delivery of many campaigns at once (a budget gone wrong, a product out of stock) should not take one list read, one write, one list read and a settle wait per campaign.
// Here one process and one connection do the whole run: the list is read once (paged, or one search per campaign — whichever asks fewer requests), the campaigns that are running go out in groups
// of up to BATCH_MAX in ONE request each (src/ad/campaign-pause-batch.mjs: the page's batch request), and every campaign of a group is read back on its own (the list row's campaignEnable).
//
// What does not change from the single command: a campaign already paused is not sent; not found / deleted / not readable is a conflict and not sent; the write is registered
// (ad.campaign.pause.batch_set), sent once per group, never re-sent; direct HTTP follows the registry: open for a write it records as accepted over HTTP (this one since the acceptance run of 2026-10-21, VALIDATION F74: one campaign), otherwise only for its acceptance run. Each campaign is read again right before its
// request is sent (src/write-batch.mjs), so one that was paused meanwhile is not sent.
//
// What is different from campaign-batch-edit: a group that is not read back as paused does NOT end the run. Pausing is idempotent and its only risk is doing too little, so the next groups are
// still sent, and every row says whether its campaign is paused; a hard stop (login, risk control, a request that may have gone out unanswered) still ends the run. The platform's answer to a
// batch carries no result per campaign (the page reads none), so a clean answer is not a result — only the read-back is.

import { XhsError, usageError } from '../errors.mjs';
import { CAMPAIGN_PATHS } from '../ad/campaigns.mjs';
import { EDIT_APP } from '../ad/campaign-edit.mjs';
import { checkKind, readGroupSize } from '../ad/campaign-batch.mjs';
import { PAUSE_BATCH_WRITE, judgePause, pauseBody, readPauseInput, readPauseRow } from '../ad/campaign-pause-batch.mjs';
import { todayInShanghai } from '../dates.mjs';
import { readPlatform, writePlatform } from '../platform.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { writeEntry } from '../write-guard.mjs';
import { batchExitCode, runBatchPlan } from '../write-batch.mjs';
import { readListRows } from './campaign-batch-edit.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, httpWriteNote, req, requireWriteTransport, withPage } from './named.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = [PAUSE_BATCH_WRITE];

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'campaign-id': { type: 'list' }, action: { type: 'string' }, kind: { type: 'string' }, 'group-size': { type: 'string' },
    plan: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs campaign-batch-status — pause many 乘风 campaigns in one run (preview unless --plan or --execute)

  --campaign-id <ids>       the campaigns, repeatable or comma-separated ("xhs campaigns" lists them) (required)
  --action pause            the only action built in the batch form (required): resuming starts spending again and deleting cannot be undone — both stay "xhs campaign-status", one request per campaign
  --kind <k>                r2 (简单投, default) | standard (标准投): where the campaigns are looked up
  --group-size <n>          campaigns per request, 1 to 10 (default 10: the tool's own limit — the page's batch code has none — until a real run has gone further)
  --plan                    read and judge every campaign (the list once) and show what would be sent, in which request: sends nothing
  --execute                 the same reads, then ONE request per group of the campaigns that are running; every campaign of the group is read back and each campaign is read again just before its request
${WRITE_PAGE_HELP}
Without --plan and --execute nothing is read or sent. A campaign already paused is not sent; one that is not in the list, is 已删除 or has no readable campaignEnable is a conflict and not sent.
The platform's answer to a batch has NO result per campaign (the page reads none; what it says when only some entries apply is not known): a clean answer is not a result, only the read-back is.
Unlike "xhs campaign-batch-edit", a group that is not read back as paused does NOT stop the run: pausing is idempotent and the only risk is doing too little, so the next groups are still
sent and each row says whether its campaign is paused (run the ones still running again, or with "xhs campaign-status"). A login problem, risk control or a request that may have gone out
unanswered still ends the run. Undo = "xhs campaign-status --action resume" (starts spending again). Exit codes: 0 preview / VERIFIED / NO_CHANGE — and a --plan unless a campaign could not be read,
1 anything less (read each row's outcome too), 2 usage or refused before sending, 77 login.
`;

const KIND_NAME = { r2: '简单投', standard: '标准投' };
const mismatch = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The page\'s shape was not what this tool reads. Nothing more was sent: read the campaign list with "xhs campaigns --raw" and compare.' });

export async function run(opts, ctx) {
    const { action, targets: given } = readPauseInput(opts);
    const kind = checkKind(opts.kind);
    const groupSize = readGroupSize(opts);
    if (opts.execute && opts.plan) throw usageError('--plan reads and judges and sends nothing, --execute sends: give one of them');
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = PAUSE_BATCH_WRITE;
    const targets = given.map(({ id }) => ({ kind: 'campaign-status', id }));
    const entry = writeEntry(write);
    const header = {
        object: 'campaigns', action, kind, campaigns: targets.length, groupSize,
        units: {
            wire: 'actionType 2 (暂停) and the campaigns\' ids as numbers, in one request per group',
            readBack: 'campaignEnable of the campaign list row found by the campaign\'s id (0 = paused)',
            source: 'page code (the batch bar, spec ads-edit.md §3.17); the single-campaign pause of the same endpoint has been run for real (VALIDATION F44, F45, F51, F52, F60)',
        },
        rules: [
            'a campaign already paused (campaignEnable 0) is not sent',
            'not in the default list / 已删除 / campaignEnable not readable → a conflict, not sent',
            'pausing a campaign also pauses all of its units (the page\'s own words)',
            'a group that is not read back as paused does not end the run; a hard stop does',
        ],
    };
    const writeFacts = { id: entry.id, risk: entry.risk, undo: entry.undo, validatedLive: Boolean(entry.live) };
    const buildRequest = (group) => req(site, CAMPAIGN_PATHS.status, { body: pauseBody(group.map((r) => r.change.entry)) });
    const finish = (r, where = {}) => ({
        result: {
            site: site.id, ...header, ...where, executed: Boolean(opts.execute), plan: Boolean(opts.plan), write: writeFacts, groups: r.groups, items: r.items, summary: r.summary,
            stopped: r.stopped ? { code: r.stopped.code, message: r.stopped.message } : null,
        },
        // a plan only looks: 0 unless a campaign could not be read; a run is judged by its outcomes
        exitCode: opts.plan && !r.stopped ? (r.items.some((it) => it.outcome === 'FAILED') ? 1 : 0) : batchExitCode(r),
    });

    if (!opts.execute && !opts.plan) {
        const r = await runBatchPlan({ targets, execute: false, groupSize, preview: (tg) => tg.id, buildRequest });
        const out = finish(r);
        out.result.note = 'nothing was read or sent; --plan reads and judges every campaign and shows what would be sent; --execute sends it';
        return out;
    }

    // the reads of the plan and of the run are the same; only a run is a write, so only a run is held to the write transport
    let via = 'page';
    let acceptanceRun = false;
    if (opts.execute) {
        ({ transport: via, acceptanceRun } = requireWriteTransport(opts, ctx, { write, app: EDIT_APP }));   // before anything is announced: direct HTTP is closed unless the registry records this write as accepted or this is its acceptance run
        ctx.note(`[WRITE] pause ${targets.length} campaign(s), ${groupSize} to a request: the list once, then per group each campaign read again, one campaign/update/status per group and every campaign of the group read back; `
            + 'a group that is not all paused does not end the run, a hard stop does');
        if (via === 'http') ctx.note(httpWriteNote(write, acceptanceRun));
    }
    const where = via === 'http' ? { transport: 'http', httpAcceptanceRun: acceptanceRun } : {};

    const body = async ({ t, timeoutMs }) => {
        const read = (p, spec = {}, ropts = {}) => readPlatform(t, req(site, p, spec), { timeoutMs, app: EDIT_APP, ...ropts });
        const { listed, search } = await readListRows({ read, kind, today, targets, readRow: readPauseRow });
        const r = await runBatchPlan({
            targets, execute: Boolean(opts.execute), plan: Boolean(opts.plan), groupSize, continueAfterBad: true, deadRunHint: ' Pause the campaigns that are still running one by one with "xhs campaign-status --action pause", or run this again with --group-size 1.',
            ...(acceptanceRun ? { maxGroups: 1 } : {}),
            settle: { attempts: 3, delayMs: 2000 }, ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
            readBefore: async (tg, o = {}) => {
                // right before the request that carries the campaign: its list row is asked for again, not taken from the start of the run
                if (o.fresh) listed.set(String(tg.id), { listed: await search(tg.id) });
                const got = listed.get(String(tg.id));
                if (got.error) throw got.error;
                return got.listed;
            },
            judge: (tg, before) => judgePause(tg.id, before),
            buildRequest,
            send: (request) => writePlatform(t, request, { write, timeoutMs, app: EDIT_APP }),
            readAfter: async (tg) => {
                const l = await search(tg.id);
                if (!l.found) throw mismatch(`campaign ${tg.id} is not in the ${KIND_NAME[kind]} list after the write`);
                return { id: String(tg.id), observed: l.row.enabled === null ? {} : { campaignEnable: l.row.enabled } };
            },
            report: (tg, before, after) => ({ campaignEnable: { before: before.row.enabled, after: after.observed.campaignEnable ?? null } }),
            undo: (tg) => `xhs campaign-status --campaign-id ${tg.id} --kind ${kind} --action resume --execute   (starts spending again)`,
            recheck: (tg) => `xhs campaigns --kind ${kind} --search ${tg.id} --search-type id   (the list row: campaignEnable 0 = paused) — running this again is safe: a campaign already paused is not sent`,
        });
        if (r.stopped) ctx.note(`[BATCH_STOPPED] ${r.stopped.message}`);
        const out = finish(r, where);
        // what a hurried operator needs most: which campaigns are NOT confirmed paused (still running, or not known)
        if (opts.execute) {
            const notPaused = r.items.filter((it) => ['FAILED', 'ACCEPTED_UNVERIFIED', 'INDETERMINATE'].includes(it.outcome)).map((it) => it.targetId);
            out.result.summary.notPaused = notPaused;
            if (notPaused.length) {
                ctx.note(`[NOT_PAUSED] ${notPaused.length} campaign(s) are not confirmed paused: ${notPaused.join(', ')} — run this again for them (a campaign already paused is not sent), with --group-size 1 if a request keeps being refused, or pause them one by one with "xhs campaign-status --action pause"`);
            }
        }
        if (opts.plan) {
            const w = r.summary.wouldSend;
            out.result.note = `nothing was sent; ${w.campaigns} campaign(s) would be paused in ${w.requests} request(s), each read again right before its request is sent`;
        }
        return out;
    };
    // a plan reads only; a run is held to the write transport (the registered write and its app are named so that the registry's gate decides)
    return opts.execute ? withPage(opts, ctx, body, { writes: true, write, app: EDIT_APP }) : withPage(opts, ctx, body);
}

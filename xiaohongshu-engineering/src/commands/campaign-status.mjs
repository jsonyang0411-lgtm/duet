// `campaign-status`: pause, resume or delete 乘风 campaigns (campaign/update/status), one request per campaign.
//
// Write. Preview unless --execute. Each campaign is read from the list first (by id); already in the requested
// state → NO_CHANGE_NEEDED; not found, or campaignEnable not readable → STATE_CONFLICT; nothing is sent for
// either. Then one request, never retried, and list reads decide the row. A delete needs positive evidence:
// gone from the default list (所有未删除状态) AND listed under campaignFilterState 9 已删除. Gone from the default
// list alone is not proof — that list leaves out a campaign for other reasons too — and ends ACCEPTED_UNVERIFIED. The body and the
// campaignEnable field come from the bundle's 推广管理 switch and delete button; real runs on the page transport: delete (VALIDATION F44 / F45 / F46 / F48),
// resume then pause (F45).
//
// Transport: the page transport as ever. Direct HTTP goes through the same gate as every registered write (requireWriteTransport → httpWriteGate): closed unless
// the registry records ad.campaign.status as accepted over HTTP, or this is its ACCEPTANCE run (--transport http --http-acceptance, one campaign, one send).

import { usageError } from '../errors.mjs';
import { CAMPAIGN_FILTER_STATE, CAMPAIGN_KIND, CAMPAIGN_PATHS, STATUS_ACTION, campaignListBody, campaignState, statusBody } from '../ad/campaigns.mjs';
import { todayInShanghai } from '../dates.mjs';
import { readPlatform, writePlatform } from '../platform.mjs';
import { planExitCode, runWritePlan } from '../write-plan.mjs';
import { XhsError } from '../errors.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, httpWriteNote, listField, listOption, req, requireWriteTransport, withPage } from './named.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'ad.campaign.status';

/** The application that signs the write (乘风). */
const APP = 'ads-cf';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'campaign-id': { type: 'list' }, action: { type: 'string' }, kind: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs campaign-status — pause / resume / delete 乘风 campaigns (preview unless --execute)

  --campaign-id <id>   repeatable or comma-separated (required)
  --action <a>         ${Object.keys(STATUS_ACTION).join(' | ')} (required); delete cannot be undone
  --kind <k>           r2 (简单投, default) | standard: where the campaigns are looked up
  --execute            read, send one request per campaign, read back
${WRITE_PAGE_HELP}
Real runs (page transport): delete (VALIDATION F44 / F45 / F46 / F48), resume then pause (F45); the pause of the same registered write by trial-create /
standard-create --pause-after-create. Over direct HTTP (--transport http): accepted for all three actions (2026-10-15, VALIDATION F51: resume and pause with the
debug-port session, delete with --session-file and no browser), as the registry records (xhs writes). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read each row's outcome too), 2 usage, 77 login.
`;

/** The desired list state after an action. Pure; exported for tests. */
export function desiredFor(action) {
    return action === 'delete'
        ? { present: false, listedAsDeleted: true }
        : { present: true, campaignEnable: action === 'resume' ? 1 : 0 };
}

/**
 * What the read-back saw. `state` is the default-list read; `deleted` the read under 已删除 (delete only;
 * undefined when that read was not made, which leaves listedAsDeleted unverified).
 */
export function observedFrom(state, deleted) {
    const out = state.found ? { present: true, campaignEnable: state.enabled ?? undefined } : { present: false };
    if (deleted !== undefined) out.listedAsDeleted = deleted.found;
    return out;
}

/** The pre-send judgement. Pure; exported for tests. */
export function preJudge(action, state) {
    if (!state.found && action === 'delete' && state.listedAsDeleted) return { atDesired: true };
    if (!state.found) return { conflict: 'not found in the campaign list (wrong --kind, or it does not exist)' };
    if (action !== 'delete' && state.enabled === null) return { conflict: 'the list row has no readable campaignEnable, so the current state is unknown' };
    if (action === 'pause' && state.enabled === 0) return { atDesired: true };
    if (action === 'resume' && state.enabled === 1) return { atDesired: true };
    return {};
}

export async function run(opts, ctx) {
    const ids = listOption(opts['campaign-id']);
    if (ids.length === 0) throw usageError('--campaign-id is required');
    if (!opts.action) throw usageError('--action is required');
    for (const id of ids) if (!/^\d+$/.test(id)) throw usageError(`campaign ids are integers (got "${id}")`);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const kind = opts.kind ?? 'r2';
    if (!Object.hasOwn(CAMPAIGN_KIND, kind)) throw usageError(`--kind must be one of ${Object.keys(CAMPAIGN_KIND).join(', ')} (got "${kind}")`);   // before anything is read: the list is what the write is judged by
    const targets = ids.map((id) => ({
        kind: 'campaign', id, request: req(site, CAMPAIGN_PATHS.status, { body: statusBody(opts.action, [id]) }), requested: desiredFor(opts.action),
    }));
    const preview = (tg) => ({ method: tg.request.method, url: tg.request.url, body: JSON.parse(tg.request.body) });
    if (!opts.execute) {
        const plan = await runWritePlan({ targets, execute: false, preview, send: null, readAfter: null });
        return { result: { site: site.id, action: opts.action, executed: false, ...plan, note: 'nothing was sent' } };
    }
    // before anything is announced: direct HTTP is closed unless the registry records this write as accepted or this is its acceptance run
    const { transport: via, acceptanceRun } = requireWriteTransport(opts, ctx, { write: WRITE_ID, app: APP });
    if (acceptanceRun && ids.length !== 1) throw usageError('the acceptance run of a write over HTTP is one send of one write: give exactly one --campaign-id; nothing was sent');
    ctx.note(`[WRITE] ${opts.action}: per campaign ${opts.action === 'delete' ? 'one or two list reads, one campaign/update/status, two list reads (default and 已删除)' : 'one list read, one campaign/update/status, one list read'}`);
    if (via === 'http') ctx.note(httpWriteNote(WRITE_ID, acceptanceRun));
    const where = via === 'http' ? { transport: 'http', httpAcceptanceRun: acceptanceRun } : {};
    return withPage(opts, ctx, async ({ t, timeoutMs }) => {
        const today = todayInShanghai();
        const readState = async (id, filterState) => {
            const body = campaignListBody({ kind, promote: 'all', start: today, end: today, search: id, searchType: 'id', columns: ['campaignFilterState'], filterState });
            // A read-back whose list is missing is not "the campaign is gone": listField throws SCHEMA_MISMATCH.
            const rows = listField((await readPlatform(t, req(site, CAMPAIGN_PATHS.list, { body }), { timeoutMs, app: APP })).data, 'dataList', 'campaign list');
            const state = campaignState(id, rows);
            if (state.stray) throw new XhsError('SCHEMA_MISMATCH', `the list answered other campaigns for id ${id}; the id filter was not applied`);
            return state;
        };
        const plan = await runWritePlan({
            targets, execute: true, preview, ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
            readBefore: async (tg) => {
                const state = await readState(tg.id);
                // A campaign already gone from the default list may have been deleted before: look under 已删除.
                if (!state.found && opts.action === 'delete') state.listedAsDeleted = (await readState(tg.id, CAMPAIGN_FILTER_STATE['已删除'])).found;
                return state;
            },
            atDesired: (tg, before) => Boolean(preJudge(opts.action, before).atDesired),
            conflict: (tg, before) => preJudge(opts.action, before).conflict ?? null,
            send: (tg) => writePlatform(t, tg.request, { write: WRITE_ID, timeoutMs, app: APP }),
            // the list is a read of an index and lags a write for a few seconds (the sibling tools saw 40–60 s on a create): while it is not at the requested state, read it again
            // (READS only, never the write), at most three more times
            settle: { attempts: 3, delayMs: 2000 },
            readAfter: async (tg) => {
                const state = await readState(tg.id);
                const deleted = opts.action === 'delete' ? await readState(tg.id, CAMPAIGN_FILTER_STATE['已删除']) : undefined;
                return { observed: observedFrom(state, deleted) };
            },
        });
        return { result: { site: site.id, action: opts.action, executed: true, ...where, ...plan, stopped: plan.stopped ? { code: plan.stopped.code, message: plan.stopped.message } : null }, exitCode: planExitCode(plan) };
    }, { writes: true, write: WRITE_ID, app: APP });
}

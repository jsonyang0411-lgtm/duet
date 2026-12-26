// `campaign-batch-edit`: change the daily budget or the ROI of MANY 乘风 campaigns in one run — the 推广管理 page's batch bar (「批量修改 → 修改预算」「修改出价」). The single-campaign
// `campaign-edit` is unchanged; this is its batch counterpart for the two fields the page batches that this tool builds.
//
// Why it exists: `campaign-edit` changes ONE field of ONE campaign per process and reads the list row, the detail and the feature flags again for every campaign, then writes, then reads
// back (and waits and reads again while the read lags). For hundreds of campaigns that is the time. Here one process and one connection do the whole run: the list is read once (paged, or
// one search per campaign — whichever asks fewer requests), the feature flags once, the detail of each campaign once for the plan, then the campaigns that need a change go out in groups of up to BATCH_MAX in
// ONE request each (src/ad/campaign-batch.mjs: the page's batch request). Right before a group's request its campaigns are read and judged AGAIN (their list row and their detail: the first
// reads of a long run are old, and a bid change that was not needed counts and cannot be taken back), and after it every campaign of the group is read back on its own.
//
// What does not change from the single command: the page's own rules are applied per campaign (the same plan judges it: src/ad/campaign-edit.mjs makePlan); a campaign already at the value is not
// sent (a bid change counts toward the 赔付 rule's 出价次数 and cannot be taken back); the write is registered (ad.campaign.budget.batch_set / ad.campaign.bid.batch_set), sent once per group,
// never re-sent; direct HTTP follows the registry: open for a write it records as accepted over HTTP (both batch writes since the acceptance runs of 2026-10-21, VALIDATION F74: one campaign per request), otherwise only for its acceptance run.
//
// What is stricter: the platform's answer to a batch carries no result per campaign (the page reads none), so success is only what the read-back shows, campaign by campaign; and the run STOPS at
// the first group whose campaigns are not all read back as asked (a refused request, one that may have gone out unanswered, one accepted without applying, one that moved something unasked) —
// the groups after it are not sent. --plan reads and judges every campaign and shows what would be sent, sending nothing.

import fs from 'node:fs';
import { XhsError, usageError } from '../errors.mjs';
import { CAMPAIGN_FILTER_STATE, CAMPAIGN_PATHS, DEFAULT_COLUMNS, campaignListBody } from '../ad/campaigns.mjs';
import { EDIT_APP, EDIT_PATHS, PATH_OF, makePlan, movedUnasked, observedFrom, readDetail, readFlags, readFriendly, readListRow, reportOf, undoFor } from '../ad/campaign-edit.mjs';
import { BATCH_MAX, BATCH_WRITE_IDS, BATCH_WRITE_OF, LIST_PAGE_SIZE, batchBody, checkKind, cheaperListRead, entryOf, readBatchInput, readGroupSize, rowsById } from '../ad/campaign-batch.mjs';
import { todayInShanghai } from '../dates.mjs';
import { readPlatform, writePlatform } from '../platform.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { writeEntry } from '../write-guard.mjs';
import { batchExitCode, runBatchPlan } from '../write-batch.mjs';
import { isStop } from '../write-plan.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, httpWriteNote, listField, req, requireWriteTransport, withPage } from './named.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per field. */
export const WRITE_IDS = BATCH_WRITE_IDS;

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'campaign-id': { type: 'list' }, 'targets-file': { type: 'string' }, kind: { type: 'string' },
    roi: { type: 'string' }, budget: { type: 'string' }, 'group-size': { type: 'string' },
    plan: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs campaign-batch-edit — change the daily budget or the ROI of many 乘风 campaigns in one run (preview unless --plan or --execute)

  --campaign-id <ids>       the campaigns, repeatable or comma-separated ("xhs campaigns" lists them) — with ONE of the two values below for all of them
  --roi <ROI>               the target ROI, 0.1 to 100 with at most two decimals (sent ×100: 3.5 → 350). 简单投 only. A bid change counts toward the 赔付 rule's 出价次数 (the page's words)
                            and cannot be taken back by writing the old ROI: a campaign already at the value is not sent
  --budget <元|unlimited>   the daily budget: 300 to 999999 元 with at most two decimals (sent ×100 as 分), or unlimited (不限预算, no cap at all)
  --targets-file <file>     instead of the three above: a JSON list [{ "campaignId": 123, "roi": "4.6" }, …] (or "budget") — a value of its own per campaign, every entry the same field
  --kind <k>                r2 (简单投, default) | standard (标准投; budget only: a 标准投 bid edit is not built)
  --group-size <n>          campaigns per request, 1 to ${BATCH_MAX} (default ${BATCH_MAX}: the tool's own limit — the page's batch code has none — until a real run has gone further)
  --plan                    read and judge every campaign (the list once, the flags once, each campaign's detail) and show what would be sent, in which request: sends nothing
                            (--execute reads each campaign again right before its request is sent, so a campaign that changed meanwhile is left out)
  --execute                 the same reads, then ONE request per group, every campaign of the group read back; stops at the first group that is not all read back as asked
${WRITE_PAGE_HELP}
Without --plan and --execute nothing is read or sent: every row is a PREVIEW with its entry (a campaign whose 新客快投 is on gets its linked bid only at --plan / --execute).
The platform's answer to a batch has NO result per campaign (the page reads none; what it says when only some entries apply is not known): a clean answer is not a result, only the read-back is.
So the run stops at the first group whose campaigns are not all VERIFIED_SUCCESS (a request the platform refused, one that got no answer, one accepted without applying, one that moved something
unasked); the groups after it are reported as not sent ("stopped" says why). The first real run of a batch is two or three paused test campaigns.
Units, rules and the read-back of a campaign are those of "xhs campaign-edit". Exit codes: 0 preview / VERIFIED / NO_CHANGE — and a --plan unless a campaign could not be read (a conflict is in its row, and the run that follows judges it again), 1 anything less (read the rows'
outcomes too), 2 usage or refused before sending, 77 login.
`;

const KIND_NAME = { r2: '简单投', standard: '标准投' };
const mismatch = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The page\'s shape was not what this tool reads. Nothing was sent: read the campaign list with "xhs campaigns --raw" and compare.' });

/**
 * One campaign's list row, found by asking the list for its id. A row of another campaign is the id filter not being applied. Throws on a row that cannot be read strictly and on a stop
 * condition; the caller decides what a thrown error means for the campaign.
 */
export async function searchRow({ read, base, readRow = readListRow }, id) {
    const data = (await read(CAMPAIGN_PATHS.list, { body: campaignListBody({ ...base, search: id, searchType: 'id' }) })).data;
    const listed = readRow(listField(data, 'dataList', 'campaign list'), id);
    // an answer of other campaigns is the id filter not being applied: not "the campaign is gone"
    if (listed.stray) throw mismatch(`the list answered other campaigns for id ${id}; the id filter was not applied`);
    return listed;
}

/**
 * The list rows of the targets, read once. After the first page the rest is found whichever way asks the platform for fewer further requests: the remaining pages of the list, or one search per
 * campaign that page did not have. Returns { listed: Map(id text → { listed } | { error }), search(id) }: a row that cannot be read strictly fails ITS campaign (it is not sent), not the run;
 * search(id) reads one campaign's row again (right before its request is sent). `readRow(rows, id)` is the strict reader of a list row (the edit reads every column its plans use; a command
 * that uses fewer passes a reader that is strict only on those).
 */
export async function readListRows({ read, kind, today, targets, readRow = readListRow }) {
    const base = { kind, promote: 'all', start: today, end: today, columns: DEFAULT_COLUMNS };
    const page = async (pageNo) => {
        const data = (await read(CAMPAIGN_PATHS.list, { body: campaignListBody({ ...base, pageNo, pageSize: LIST_PAGE_SIZE }) })).data;
        const total = data?.totalCount;
        if (!Number.isSafeInteger(total) || total < 0) throw mismatch('the campaign list reports no usable totalCount: this listing is known to report one, so a missing total is a changed answer');
        return { rows: listField(data, 'dataList', 'campaign list'), total };
    };
    const first = await page(1);
    const byId = rowsById(first.rows);
    let readRows = first.rows.length;
    const wanted = targets.map((t) => String(t.id));
    let missing = wanted.filter((id) => !byId.has(id));
    if (missing.length > 0 && cheaperListRead({ total: first.total, pageSize: LIST_PAGE_SIZE, missing: missing.length }) === 'all') {
        const pages = Math.ceil(first.total / LIST_PAGE_SIZE);
        for (let n = 2; n <= pages; n += 1) {
            const more = await page(n);
            readRows += more.rows.length;
            for (const [id, rows] of rowsById(more.rows)) byId.set(id, [...(byId.get(id) ?? []), ...rows]);
        }
        // the whole list was read: an id that is still not there is not in the list — unless the platform gave fewer rows than it counts, then each is asked for by itself
        missing = wanted.filter((id) => !byId.has(id));
        // A list that repeated a row moved while it was paged (an insert shifts the pages): the rows add up to the total but one was skipped. Only a list without a repeated row is complete.
        const repeated = [...byId.values()].some((rows) => rows.length > 1);
        if (readRows >= first.total && !repeated) missing = [];
    }
    // A target the pages gave twice cannot be read from them (which row is the campaign's?): it is asked for by its id, which answers once.
    const repeatedTargets = new Set(wanted.filter((id) => (byId.get(id)?.length ?? 0) > 1));
    missing = [...new Set([...missing, ...repeatedTargets])];
    const out = new Map();
    for (const id of wanted) {
        if (byId.has(id) && !repeatedTargets.has(id)) {
            try { out.set(id, { listed: readRow(byId.get(id), id) }); } catch (error) { out.set(id, { error }); }
        } else if (!missing.includes(id)) {
            out.set(id, { listed: { found: false, stray: false, row: null } });
        }
    }
    for (const id of missing) {
        try {
            out.set(id, { listed: await searchRow({ read, base, readRow }, id) });
        } catch (error) {
            if (isStop(error)) throw error;       // a login problem, risk control or a lost session ends the run; a list row that is not what the page reads fails only its campaign
            out.set(id, { error });
        }
    }
    return { listed: out, search: (id) => searchRow({ read, base, readRow }, String(id)) };
}

export async function run(opts, ctx) {
    let fileText;
    if (opts['targets-file'] !== undefined) {
        try { fileText = fs.readFileSync(opts['targets-file'], 'utf8'); } catch (err) { throw usageError(`cannot read --targets-file (${err.code || err.message})`); }
    }
    const { field, targets: given, source } = readBatchInput(opts, fileText);
    const kind = checkKind(opts.kind);
    const groupSize = readGroupSize(opts);
    if (opts.execute && opts.plan) throw usageError('--plan reads and judges and sends nothing, --execute sends: give one of them');
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = BATCH_WRITE_OF[field];
    const path = PATH_OF[field];
    const targets = given.map(({ id, want }) => ({ kind: 'campaign-edit', id, want, plan: makePlan(field, want, { today }) }));
    const staticRefusal = targets[0].plan.staticRefusal(kind);
    if (staticRefusal) throw usageError(`${staticRefusal}: nothing was sent`);
    const entry = writeEntry(write);
    const first = targets[0].plan;
    const header = {
        object: 'campaigns', field, kind, source, campaigns: targets.length, groupSize,
        ...(source === 'flags' ? first.header : {}), units: first.units, rules: first.rules,
    };
    const writeFacts = { id: entry.id, risk: entry.risk, undo: entry.undo, validatedLive: Boolean(entry.live) };
    const buildRequest = (group) => req(site, path, { body: batchBody(field, group.map((r) => r.change.entry)) });
    const finish = (r, where = {}) => {
        r.items.forEach((it, i) => { it.want = targets[i].plan.header; });
        return {
            result: { site: site.id, ...header, ...where, executed: Boolean(opts.execute), plan: Boolean(opts.plan), write: writeFacts, groups: r.groups, items: r.items, summary: r.summary,
                stopped: r.stopped ? { code: r.stopped.code, message: r.stopped.message } : null },
            // a plan only looks: 0 unless a campaign could not be read (a conflict is in its row, and the run that follows judges it again); a run is judged by its outcomes
            exitCode: opts.plan && !r.stopped ? (r.items.some((it) => it.outcome === 'FAILED') ? 1 : 0) : batchExitCode(r),
        };
    };

    if (!opts.execute && !opts.plan) {
        const r = await runBatchPlan({ targets, execute: false, groupSize, preview: (tg) => entryOf(field, tg.plan.preview(tg.id)), buildRequest });
        const out = finish(r);
        out.result.note = 'nothing was read or sent; --plan reads and judges every campaign and shows what would be sent; --execute sends it';
        return out;
    }

    // the reads of the plan and of the run are the same; only a run is a write, so only a run is held to the write transport
    let via = 'page';
    let acceptanceRun = false;
    if (opts.execute) {
        ({ transport: via, acceptanceRun } = requireWriteTransport(opts, ctx, { write, app: EDIT_APP }));   // before anything is announced: direct HTTP is closed unless the registry records this write as accepted or this is its acceptance run
        ctx.note(`[WRITE] ${targets.length} campaign(s), ${groupSize} to a request: the list once, the flags once, the detail of each campaign, then per group each campaign read again, one ${path.replace('ad:/', '')} per group and every campaign of a group read back; `
            + 'the run stops at the first group that is not all read back as asked');
        if (via === 'http') ctx.note(httpWriteNote(write, acceptanceRun));
    }
    const where = via === 'http' ? { transport: 'http', httpAcceptanceRun: acceptanceRun } : {};

    const body = async ({ t, timeoutMs }) => {
        const read = (p, spec = {}, ropts = {}) => readPlatform(t, req(site, p, spec), { timeoutMs, app: EDIT_APP, ...ropts });
        const readState = async (id) => readDetail(kind, (kind === 'r2'
            ? await read(CAMPAIGN_PATHS.r2Detail, { body: { campaignId: id } })
            : await read(EDIT_PATHS.standardDetail, { query: { campaignId: String(id) } })).data);
        // what every campaign shares, read once: the feature flags the plans' gates read, and user/info when a gate needs it
        const flagNames = [...new Set(targets.flatMap((tg) => tg.plan.gates(kind).flags))];
        const flags = flagNames.length ? readFlags((await read(EDIT_PATHS.whitelist, { body: { checkNameList: flagNames, type: 0 } })).data, flagNames) : {};
        const friendly = targets.some((tg) => tg.plan.gates(kind).friendly) ? readFriendly((await read(EDIT_PATHS.user, {})).data) : undefined;
        const { listed, search } = await readListRows({ read, kind, today, targets });
        const r = await runBatchPlan({
            targets, execute: Boolean(opts.execute), plan: Boolean(opts.plan), groupSize, ...(acceptanceRun ? { maxGroups: 1 } : {}),
            settle: { attempts: 3, delayMs: 2000 }, ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
            readBefore: async (tg, o = {}) => {
                // right before the request that carries the campaign: its list row (放量投放, deleted, enabled …) is asked for again, not taken from the start of the run
                if (o.fresh) listed.set(String(tg.id), { listed: await search(tg.id) });
                const got = listed.get(String(tg.id));
                if (got.error) throw got.error;
                if (!got.listed.found) return { conflict: `campaign ${tg.id} is not in the ${KIND_NAME[kind]} list of 所有未删除状态 (the wrong --kind, a deleted campaign, or no such campaign): nothing is edited` };
                if (got.listed.row.filterState === CAMPAIGN_FILTER_STATE['已删除']) return { conflict: `campaign ${tg.id} is 已删除 (campaignFilterState 9): a deleted campaign is not edited` };
                return { state: await readState(tg.id), row: got.listed.row, flags, friendly };
            },
            judge: (tg, before) => {
                if (before.conflict) return { conflict: before.conflict };
                const j = tg.plan.judge({ kind, id: tg.id, state: before.state, row: before.row, flags, friendly });
                if (j.atDesired || j.conflict) return j;
                // the request that is sent is the page's, with what the campaign has now (a linked new-customer bid): the numbers it was judged on stay on the row
                return { change: { entry: entryOf(field, j.change.body), requested: j.change.requested, asked: j.change.asked, notes: j.change.notes ?? [] } };
            },
            buildRequest,
            send: (request) => writePlatform(t, request, { write, timeoutMs, app: EDIT_APP }),
            readAfter: async (tg, answer, before, change) => {
                const state = await readState(tg.id);
                return { id: String(tg.id), observed: observedFrom(state.raw, Object.keys(change.requested)), state };
            },
            sideEffects: (tg, before, after, change) => movedUnasked(before.state.raw, after.state.raw, change.asked),
            report: (tg, before, after, change) => ({
                ...reportOf(field, before.state, after.state),
                ...(change.notes?.length ? { notes: change.notes } : {}),
                ...(before.row.enabled === null ? {} : { campaignEnable: before.row.enabled }),
            }),
            undo: (tg, after, before) => (before ? undoFor({ field, kind, id: tg.id, before: before.state, flags: before.flags }) : null),
            recheck: (tg) => `xhs campaign --campaign-id ${tg.id}   (the plan's detail: amounts in 分, ROI × 100) — read before sending anything again; the platform's reads lag by seconds, so wait about a minute before running this again`,
        });
        if (r.stopped) ctx.note(`[BATCH_STOPPED] ${r.stopped.message}`);
        const out = finish(r, where);
        if (opts.plan) {
            const w = r.summary.wouldSend;
            out.result.note = `nothing was sent; ${w.campaigns} campaign(s) would be sent in ${w.requests} request(s), each read again right before its request is sent`;
        }
        return out;
    };
    // a plan reads only; a run is held to the write transport (the registered write and its app are named so that the registry's gate decides)
    return opts.execute ? withPage(opts, ctx, body, { writes: true, write, app: EDIT_APP }) : withPage(opts, ctx, body);
}

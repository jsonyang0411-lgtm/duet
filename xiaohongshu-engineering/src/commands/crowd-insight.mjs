// `crowd-insight`: ask the platform for the 画像 of ONE 自定义人群 — the 「生成画像」 button of its card (src/ark/crowd-insight-write.mjs).
//
// Write, internal: the 画像 is the platform's analysis of who is in a crowd, for the seller's own eyes; it starts a job (about ten minutes: the page's words), reaches no buyer and costs
// nothing the page mentions. Preview unless --execute. With --execute the custom list (and, for an id that is not in it, the official list) is read first and NOTHING is sent unless the
// page's own rules allow the button: the crowd is a custom one, the platform gives no reason against it (forbidInsightReason, status 10 不可洞察 — an account's new small crowd is
// "人数不足20，不支持查看用户画像": STATE_CONFLICT with the platform's words), and its status is 0 (生成画像). A crowd whose 画像 is being generated (1) or ready (2) is NO_CHANGE_NEEDED.
// Then ONE request, never retried, then the custom list is read again and must show the crowd at status 1 or 2; the progress poll of the page (GET crm/crowd/insight) is read once as
// information. The 画像 itself is viewed in the page, not here.

import { EXIT, usageError } from '../errors.mjs';
import { CIRCLE_APP, CROWD_TABS, PATHS, crowdsQuery, readCrowds } from '../ark/users.mjs';
import {
    INSIGHT_PATH, INSIGHT_PROGRESS_PATH, checkCrowdId, idAsListed, insightBody, judgeInsight, observedAfter, progressQuery, readProgress, requestedAfter,
} from '../ark/crowd-insight-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['users.crowd.insight']);

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs crowd-insight — ask for the 画像 of ONE 自定义人群 (preview unless --execute)

  --id <id>         the custom crowd ("xhs crowds --tab custom" lists the ids and each crowd's insight state)
  --execute         read the crowd lists, send ONE request, read the custom list back
${WRITE_PAGE_HELP}
The 画像 is the platform's analysis of who is in the crowd, for your eyes only; the platform takes about ten minutes. Asking reaches no buyer and costs nothing the page mentions.
Sent only when the page's own rules allow the button: a custom crowd (an official card can only 查看画像), with no reason from the platform against it (an account's small crowd:
"人数不足20，不支持查看用户画像"; some crowds: a period in which the 画像 cannot be shown) and with the state 生成画像. A crowd whose 画像 is being generated or is ready is NO_CHANGE_NEEDED; the
others are STATE_CONFLICT (nothing sent). The read-back is the custom list: the crowd must show 画像生成中 (1) or 查看画像 (2). It cannot be cancelled (undo: none). View the 画像 in the page.
Standing authorization (CLAUDE.md): only a custom crowd this tool made, named "xhs-test…" ("xhs custom-crowd"); an existing crowd of the account is not covered and needs its own agreement.
This command adds no name rule of its own. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

/** The conditions that end a run whatever else is going on (src/write-plan.mjs): never swallowed. */
const stops = (err) => err?.exitCode === EXIT.AUTH || ['RISK_CONTROL', 'OUTCOME_UNKNOWN', 'CDP_UNREACHABLE', 'CDP_CLOSED'].includes(err?.code);

export async function run(opts, ctx) {
    const id = checkCrowdId(opts.id);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const requestFor = (listedId) => req(site, INSIGHT_PATH, { body: insightBody(listedId) });
    const target = { kind: 'crowd-insight', id, request: requestFor(idAsListed(id)), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_IDS[0], app: CIRCLE_APP, targets: [target],
        header: { object: 'crowd-insight', id, reaches: 'nobody: the 画像 is for the seller\'s own eyes; about ten minutes on the platform; it cannot be cancelled' },
        announce: 'the custom crowd list read (and the official list for an id that is not in it), one crowd_insight, the custom list read again',
        previewNote: 'nothing was read or sent; --execute reads the crowd lists and sends ONE request only when the page\'s own rules allow 生成画像 for this crowd',
        undo: () => null,
        recheck: () => 'xhs crowds --tab custom   (the crowd\'s insight state as the platform has it now: 画像生成中 → 查看画像 in about ten minutes) — read before sending anything again',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            let progress;       // the poll of the page, read once (and only when the crowd shows an insight job): information, never the verdict
            const readTab = async (tab) => {
                const { custom } = CROWD_TABS[tab];
                const r = await readPages({
                    name: CROWD_TABS[tab].label, pageSize: 12, maxPages: 50, rowKey: (row) => String(row.id),
                    readPage: async (page) => {
                        const x = readCrowds((await read(PATHS.crowds, { query: crowdsQuery({ custom, page, size: 12 }) })).data, { custom });
                        return { list: x.rows, total: x.total };
                    },
                });
                if (!r.complete) throw new Error(`the ${CROWD_TABS[tab].label} list was not read whole (${r.problems.join('; ') || 'incomplete'}): the write could not be judged or read back`);
                return r.rows;
            };
            return {
                readBefore: async (tg) => {
                    const custom = await readTab('custom');
                    const inCustom = custom.some((c) => String(c.id) === String(id));
                    const recommended = inCustom ? [] : await readTab('recommended');
                    const judged = judgeInsight({ custom, recommended, id });
                    if (judged.row) tg.request = requestFor(judged.row.id);          // the id exactly as the list returned it (a number)
                    tg.requested = requestedAfter();
                    return { custom, row: judged.row ?? null, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => {
                    const seen = observedAfter({ after: await readTab('custom'), id });
                    if (progress === undefined && seen.observed.insightRequested === true) {
                        try {
                            progress = readProgress((await read(INSIGHT_PROGRESS_PATH, { query: progressQuery(id) })).data);
                        } catch (err) {
                            if (stops(err)) throw err;
                            progress = { unreadable: err.message };
                        }
                    }
                    return { ...seen, info: { ...seen.info, ...(progress !== undefined ? { progress } : {}) } };
                },
                report: (tg, before, after) => ({ insightStatus: { before: before.row?.insightStatus ?? null, after: after.info?.insightStatus ?? null } }),
            };
        },
    });
}

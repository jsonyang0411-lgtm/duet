// The shared body of the two plan-list reads of the by-coop loop — `buyin plan-targeting-list` (定向计划) and `buyin plan-stepped-list` (阶梯计划): the plans the plan writes act on, read the way the
// writes read them (plan-lists.mjs: the page's own list request, every answer checked against the shape the page's code reads), and reduced to one row per plan with the fields the writes
// decide on. This file is a helper module: it has no `run` of its own and is registered nowhere; each command file re-exports what `planListCommand` makes.
//
// WHY THESE EXIST. The wave-2 reads (`targeting-plans`, `stepped-plans`) return the rows as SHAPES (no value) because a plan row concerns named creators and no non-empty row was ever captured;
// `--raw` returns them whole, creator details included. The writes (`plan-targeting-stop | resume | delete | end-time`, `plan-stepped-settings | delete`) take a plan id, so the operator needs
// the ids and the states WITHOUT the creators: that is what these rows are — plan_id, product_id, promotion_id, the state, the commission, the dates and the apply settings, the fields plan-lists.mjs
// reads from a row. Never a creator's name, logo, uid or contact (the row is read field by field: nothing else is looked at or kept).
//
// WHAT IS KNOWN: the request is the page's own default list request (captured 2026-09-28, the lists EMPTY: the wave-2 reads copy it); the answer's envelope is the captured one. WHAT IS NOT: every
// field of a plan row comes from the page's own code (plan-lists.mjs has the citations) — no non-empty list has ever been captured, so a row that differs from the page's reading is SCHEMA_MISMATCH,
// never a guess, and `complete` is true only when the pages ended by the answer's own total AND no product still hides plans behind "load more" (a product that does is asked for again, up to
// --max-expand times).

import { positiveInt } from '../../args.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { LIST_OPTIONS } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { DEFAULT_EXPAND_LIMIT, PAGE_SIZE, readPlans, stateWord } from './plan-lists.mjs';

/** Pages of the list a read takes by default: ten pages of ten products — conservative; a longer list says it is not complete. */
export const DEFAULT_LIST_PAGES = 10;

/** One plan as the list shows it: the fields plan-lists.mjs reads, in camelCase, the state as the writes say it. Commissions are percentages; dates are as the platform sent them, as text. */
export function project(plan) {
    return {
        planId: plan.planId, productId: plan.productId, promotionId: plan.promotionId, state: stateWord(plan), planStatus: plan.planStatus, planSubStatus: plan.planSubStatus,
        closeLeftTime: plan.closeLeftTime === '' ? null : plan.closeLeftTime, promotionStatus: plan.promotionStatus, planSource: plan.planSource, migrateStatus: plan.migrateStatus, planFrom: plan.planFrom,
        cosRatio: plan.cosRatio, ...(plan.kind === 'targeting' ? { newCosRatio: plan.newCosRatio } : { awardBar: plan.awardBar }),
        startTime: plan.startTime, endTime: plan.endTime, applyType: plan.applyType, restrictedType: plan.restrictedType, authorLevel: plan.authorLevel, auditType: plan.auditType,
    };
}

/**
 * The command of one plan list. `kind` is plan-lists.mjs's TARGETING_LIST or STEPPED_LIST; `writes` names the writes the ids are for; `rowNote` is what this kind's rows say beyond the common part.
 * @returns {{ options: object, help: string, run: function }}
 */
export function planListCommand({ kind, command, title, writes, rowNote }) {
    const options = { limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], ...LIST_OUTPUT_OPTIONS, 'max-expand': { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };
    const help = `dy buyin ${command} — the shop's ${title}, one row per plan, without the creators (read only)

  --limit <n>          stop after this many plans
  --max-pages <n>      pages of the list to read (${PAGE_SIZE} products a page; default ${DEFAULT_LIST_PAGES})
  --max-expand <n>     a product that shows only some of its plans behind "load more" is asked for again, at most this many products (default ${DEFAULT_EXPAND_LIMIT})
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The plans the ${writes} take, read the way they read them and reduced to: planId (what they take), productId, promotionId, state (${kind.key === 'targeting' ? 'delivering | stopping | stopped' : 'delivering | stopped'}), planStatus
(1 投放中, 2 停止), planSubStatus, closeLeftTime (the countdown of a stop that is waiting), promotionStatus, planSource, migrateStatus (2 is the normal kind; others are being or were migrated to the new
version and the writes leave them alone), planFrom (1 normal, 2 exclusive), ${rowNote}, startTime / endTime (as the platform sent them, as text), applyType (1 不支持申请, 2 公开申请), restrictedType (1 无门槛,
2 有门槛), authorLevel (1 none, 2 L1 … 7 L6), auditType (1 免审核, 2 需要审核). No creator's name, uid or contact is read or shown (--raw of the wave-2 read ${kind.key === 'targeting' ? 'targeting-plans' : 'stepped-plans'} shows the rows whole).
The answer counts PRODUCTS (total is the number of products, ${PAGE_SIZE} to a page), each holding its plans; complete is true only when every page was read AND no product still hides plans. An empty
result means "the platform answered no plans" for the page's default filter — not that the shop has no plan of any kind. Not verified: EVERY field of a row — no non-empty list was ever captured, the page's own
reading is used, and a row that differs from it is SCHEMA_MISMATCH, not a guess — paging past the first page, and the HTTP form (百应 refuses most requests without the page signature).
`;

    async function run(opts, ctx) {
        // --- usage checks: everything is decided before any transport exists ---
        const site = SITES.buyin;
        const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
        const maxPages = positiveInt(opts, 'max-pages', DEFAULT_LIST_PAGES);
        const expandLimit = positiveInt(opts, 'max-expand', DEFAULT_EXPAND_LIMIT);
        const t = await makeTransport(site, opts, ctx);
        try {
            const read = await readPlans(t, kind, { wanted: null, maxPages, expandLimit });
            const all = [...read.plans.values()];
            const shown = limit === null ? all : all.slice(0, limit);
            return {
                result: {
                    site: site.id, command,
                    rowsAre: 'one row per plan: the fields the plan writes read (from the page\'s code: no non-empty list was ever captured); no creator is read or shown',
                    total: read.total, returned: shown.length, complete: read.settled && shown.length === all.length, pages: read.pages,
                    ...(read.hidden.length ? { productsStillHidingPlans: read.hidden } : {}), expansions: read.expansions, rows: shown.map(project),
                },
            };
        } finally {
            t.close();
        }
    }
    return { options, help, run };
}

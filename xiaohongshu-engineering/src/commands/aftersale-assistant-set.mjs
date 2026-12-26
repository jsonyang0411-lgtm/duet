// `aftersale-assistant-set`: switch ONE strategy of the 售后助手 on, off, or delete it, the way the strategy list's switch and 「删除」 do (src/ark/aftersale-assistant-set.mjs).
//
// MONEY, STANDING: a strategy that is ON handles the matching after-sales orders by itself — it can refund them, with nobody pressing anything. Turning one on is therefore a standing
// authority over the seller's money, not a single act; what it then does to a given order is the strategy's own settings (aftersale-assistant --view strategies,templates). Off and
// on undo each other (--action disable / enable); a delete does not come back. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the strategy list
// is read COMPLETELY (the id must be in it) and NOTHING is sent unless
//   * the strategy is in the list, and the page's own rule lets the switch work (a strategy that cannot be edited and is off cannot be turned on: the page's switch is disabled);
//   * it is not already at the state asked (an enabled strategy asked to be enabled is NO_CHANGE_NEEDED).
// Then ONE request, never retried (a lost answer is INDETERMINATE: the list is read, not re-sent), then the list is read completely again: enable → the row's status is 1, disable →
// not 1, delete → the strategy is no longer listed.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's two strategies are the seller's own and are not touched without a written
// agreement naming one of them.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP } from '../ark/aftersales.mjs';
import { ASSISTANT_PATHS, ASSISTANT_PAGE_SIZES, strategiesOf, strategiesQuery } from '../ark/aftersale-assistant.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import { dialogFailure } from '../ark/aftersale-forms-write.mjs';
import {
    ACTION_LABEL, ASSISTANT_ACTION_NAMES, ASSISTANT_CHANGE_PATH, ASSISTANT_SET_UNITS, WRITE_ID, assistantBody, assistantOptions, judgeAssistant, observedAfter, strategySummary,
} from '../ark/aftersale-assistant-set.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

export const WRITE_IDS = Object.freeze([WRITE_ID]);

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, strategy: { type: 'string' }, action: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-assistant-set — switch ONE 售后助手 strategy on or off, or delete it (MONEY / standing; preview unless --execute)

  --strategy <id>   the strategy's id (digits; "xhs aftersale-assistant --view strategies" lists them with their settings) (required)
  --action <a>      (required):
${ASSISTANT_ACTION_NAMES.map((n) => `                      ${n.padEnd(8)} ${ACTION_LABEL[n]}`).join('\n')}
  --execute         read the strategy list, send ONE request, read the list again
${WRITE_PAGE_HELP}
A strategy that is ON handles the matching after-sales orders by itself — refunds included; enabling is a standing authority over the seller's money. Enable and disable undo each
other ("--action disable" / "--action enable"); a delete is not undone. The request is sent only when the strategy is in the (completely read) list, the page's rule lets the
switch work (a strategy that cannot be edited and is off cannot be turned on) and it is not already at the state asked. Creating and editing a strategy are not built.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const PAGE_SIZE = ASSISTANT_PAGE_SIZES[ASSISTANT_PAGE_SIZES.length - 1];

export async function run(opts, ctx) {
    requireOption(opts, 'strategy');
    const inputs = assistantOptions(opts);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'aftersale-assistant-set', id: String(inputs.strategy), request: req(site, ASSISTANT_CHANGE_PATH, { body: assistantBody(inputs.strategy, inputs.action) }), requested: {}, unverifiable: [] };
    const undoOf = (action) => (action === 'enable' ? `xhs aftersale-assistant-set --strategy ${inputs.strategy} --action disable --execute`
        : action === 'disable' ? `xhs aftersale-assistant-set --strategy ${inputs.strategy} --action enable --execute` : null);

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-assistant-set', strategyId: inputs.strategy, action: inputs.action, doing: ACTION_LABEL[inputs.action],
            moves: inputs.action === 'enable'
                ? 'MONEY, standing: an enabled strategy handles matching after-sales orders by itself — refunds included — until it is turned off'
                : inputs.action === 'disable' ? 'stops the strategy handling new orders (orders already handled are not touched)' : 'removes the strategy; not undone',
            units: ASSISTANT_SET_UNITS,
        },
        announce: `${inputs.action === 'enable' ? 'MONEY, standing — a strategy that refunds by itself: ' : ''}the strategy list read completely, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')}, `
            + 'the list read completely again',
        previewNote: `nothing was read or sent; --execute reads the strategy list and sends only when strategy ${inputs.strategy} is in it and not already at the state asked${inputs.action === 'enable' ? '; an enabled strategy acts on matching after-sales orders by itself, refunds included' : ''}`,
        undo: () => undoOf(inputs.action),
        recheck: () => 'xhs aftersale-assistant --view strategies   (the strategy list as the platform has it now) — read before sending anything again',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readList = async () => {
                const r = await readPages({
                    name: 'assistant strategies', pageSize: PAGE_SIZE, maxPages: 50, rowKey: (row) => row?.strategyId,
                    readPage: async (page) => {
                        const s = strategiesOf((await read(ASSISTANT_PATHS.strategies, { query: strategiesQuery({ page, size: PAGE_SIZE }) })).data);
                        return { list: s.rows, total: s.total };
                    },
                });
                return r;
            };
            return {
                readBefore: async (tg) => {
                    const list = await readList();
                    const row = list.rows.find((r) => r.strategyId === inputs.strategy) ?? null;
                    const judged = judgeAssistant({ row, strategy: inputs.strategy, action: inputs.action, listComplete: list.complete });
                    if (judged.conflict !== undefined || judged.atDesired === true) return { state: row, judged };
                    tg.requested = judged.requested;
                    ctx.note(`[CONFIRM] strategy ${inputs.strategy} (${row.strategyName}): ${ACTION_LABEL[inputs.action]}${inputs.action === 'enable' ? ' — it will handle matching after-sales orders by itself, refunds included' : ''}`);
                    return { state: row, judged };
                },
                atDesired: (tg, before) => before.judged.atDesired === true,
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                failure: (tg, answer) => dialogFailure(answer),
                readAfter: async (tg, answer, before) => {
                    const list = await readList();
                    const observed = list.complete ? observedAfter(list.rows, inputs.strategy, inputs.action) : {};
                    const row = list.rows.find((r) => r.strategyId === inputs.strategy);
                    return { id: String(inputs.strategy), observed, info: { listComplete: list.complete, strategy: row ? strategySummary(row) : null } };
                },
                report: (tg, before, after) => ({ strategy: before.state ? strategySummary(before.state) : null, after: after.info.strategy, listComplete: after.info.listComplete }),
            };
        },
    });
}

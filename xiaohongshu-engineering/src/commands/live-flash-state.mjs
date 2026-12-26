// `live-flash-state`: 暂停 / 继续 / 删除 one 直播间秒杀, the way the 直播间秒杀 manage page's row buttons do (src/ark/promotion-state.mjs).
//
// Write, buyer-visible: the seckill price and stock quota of the live room stop (or start again) when the platform applies it; a delete ends the 直播间秒杀 and cannot be undone.
// ONE 直播间秒杀 per run. Preview unless --execute: the exact request, the page's confirm texts, nothing read, nothing sent. With --execute:
//   1. the two gray reads the page makes (cut_flow?scene=FlashV3, and scene=Flash when V3 is not hit) say which GENERATION of the page this account is on — V3's manage page, the classic
//      list or the oldest page; they differ in which rows may be paused (V3: 未开始 and 进行中; the others: 进行中 only) and in the list they read;
//   2. the 直播间秒杀 is looked up in that generation's list (every row held to the id: the platform ignores filters it does not know; not found → STATE_CONFLICT, nothing sent);
//   3. the page's rule for the row's status is applied (已结束 cannot be paused or continued; already as asked → NO_CHANGE_NEEDED; the status unreadable → SCHEMA_MISMATCH);
//   4. ONE request, never retried — PUT live-flash/group/{id}/active {action} for 暂停 / 继续 (a plain request, not a long task), DELETE promotion/group/{id} for 删除;
//   5. the list is read again: the status must be 已暂停 / not paused. A delete is ACCEPTED_UNVERIFIED at best — the lists have no 已删除 view, so a row that is gone is not proof.
// No continue / bypass flag exists: a platform answer that wants one (HTTP 402 / 403, -22, a dialog) is FAILED with its words and nothing more is sent.
// --show does the reads and says what each action would do now; it sends nothing.
//
// NOT run on the real platform: the account has no 直播间秒杀 (the lists answered empty; FlashV3 is hit, so it is on V3). Create, edit, add SKUs (target/add) and the V3 forms are not built.

import { XhsError, usageError } from '../errors.mjs';
import {
    DELETE_UNVERIFIABLE, FLASH_GENERATIONS, PROMOTION_APP, STATE_SETTLE,
    actionBody, checkGroupId, describeRow, flashActivePath, flashConfirm, groupPath, judgeFlashRow, lookupFlash, observedFromRow, readFlashGeneration, requestedAfter,
} from '../ark/promotion-state.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { showState } from './promotion-state-show.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): the 暂停 / 继续 PUT and the DELETE shared with the promotion groups. */
export const WRITE_IDS = Object.freeze(['live_flash.group.active', 'promotion.group.delete']);

const ACTIONS = Object.freeze({
    pause: { write: WRITE_IDS[0], action: 'offline', word: '暂停' },
    continue: { write: WRITE_IDS[0], action: 'online', word: '继续' },
    delete: { write: WRITE_IDS[1], word: '删除' },
});

const EFFECT = Object.freeze({
    pause: '买家可见：直播间里的秒杀价与秒杀库存随之停用（规格推断，没有真实验证）；--action continue 恢复。同步的 PUT，不是长任务',
    continue: '买家可见：恢复直播间里的秒杀价与秒杀库存（规格推断，没有真实验证）；--action pause 再暂停。同步的 PUT，不是长任务',
    delete: '买家可见且不可恢复：页面原话「删除后该直播间秒杀将结束，且不可恢复」；要回来只能重新创建。列表没有「已删除」视图，读回最多 ACCEPTED_UNVERIFIED',
});
const RULE = Object.freeze({
    pause: 'V3 管理页：未开始与进行中给「暂停」；经典列表与最早的页面：只有进行中的开关可用（未开始、已结束置灰）；已结束都不可',
    continue: '三代页面都是：只有已暂停给「继续」；已结束不可',
    delete: '三代页面都是：任何状态都给「删除」',
});

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'group-id': { type: 'string' }, action: { type: 'string' }, show: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs live-flash-state — 暂停 / 继续 / 删除 one 直播间秒杀 (preview unless --execute)

  --group-id <id>   the 直播间秒杀's id as the manage page lists it (活动ID) (required)
  --action <a>      pause | continue | delete (required)
  --show            read the generation and the row and say what --action would do now; sends nothing
  --execute         read the generation, look the row up, apply the page's rules, send ONE request, read it back
${WRITE_PAGE_HELP}
One 直播间秒杀 per run. The page has three generations, told apart by two gray reads; this command reads them first (V3: ${FLASH_GENERATIONS.v3.label}):
  pause / continue   PUT live-flash/group/{id}/active {action: offline | online} — V3 pauses 未开始 and 进行中, the other two only 进行中; 已结束 cannot be paused or continued
  delete             DELETE promotion/group/{id}: not recoverable (页面：删除后该直播间秒杀将结束，且不可恢复); the lists have no 已删除 view, so the read-back (the row is gone) is
                     ACCEPTED_UNVERIFIED at best
There is no continue / bypass flag: a platform answer that asks for one is FAILED with its words and nothing more is sent. Create, edit, adding SKUs and the V3 forms are not built.
NOT run on the real platform (the account has no 直播间秒杀). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before
sending, 77 login.
`;

export async function run(opts, ctx) {
    const action = typeof opts.action === 'string' ? opts.action : '';
    if (!Object.hasOwn(ACTIONS, action)) throw usageError('--action must be pause, continue or delete');
    const id = checkGroupId(opts['group-id'], '--group-id');
    if (opts.show && opts.execute) throw usageError('--show reads and sends nothing: give --show or --execute, not both');
    const spec = ACTIONS[action];
    const site = getSite(opts.site === undefined ? DEFAULT_SITE : opts.site);

    if (opts.show) {
        return showState(opts, ctx, async ({ site: s, read }) => {
            const gen = await readFlashGeneration({ read });
            const found = await lookupFlash({ read, id, generation: gen.generation });
            const generation = { value: gen.generation, label: FLASH_GENERATIONS[gen.generation].label, evidence: FLASH_GENERATIONS[gen.generation].gray, v3Hit: gen.v3, flashHit: gen.flash };
            const lookup = { read: found.scanned, total: found.total, pages: found.pages, complete: found.complete, ...(found.tab ? { tab: found.tab } : {}) };
            if (found.row === null) {
                return { result: { site: s.id, object: 'live-flash', action, groupId: id, mode: 'show', executed: false, found: false, generation, lookup,
                    note: found.complete ? `NOT_FOUND: the 直播间秒杀 list has no activity with this id (read ${found.scanned} of ${found.total ?? '?'} rows)${action === 'delete' ? ' — if it was deleted before, there is nothing left to do' : ''}; nothing was sent`
                        : `the lookup stopped at ${found.scanned} of ${found.total} rows without finding the id; nothing was sent` } };
            }
            const j = judgeFlashRow(found.row, action, gen.generation);
            return {
                result: {
                    site: s.id, object: 'live-flash', action, groupId: id, mode: 'show', executed: false, found: true, generation, lookup, group: describeRow(found.row),
                    judgement: j.go ? { verdict: 'go', why: 'the page offers this action on the row now' } : j.atDesired ? { verdict: 'no-change', why: j.why } : { verdict: 'conflict', code: j.code, why: j.conflict },
                    confirm: flashConfirm(action, gen.generation),
                    note: 'read only: nothing was sent',
                },
            };
        });
    }

    const buildRequest = () => (action === 'delete'
        ? req(site, groupPath(id), { method: 'DELETE' })
        : req(site, flashActivePath(id), { method: 'PUT', body: actionBody(spec.action) }));
    const target = { kind: 'live-flash', id, request: buildRequest(), requested: requestedAfter('live-flash', action), unverifiable: action === 'delete' ? DELETE_UNVERIFIABLE : [] };
    // Shown on a preview and — once the request has been sent and read back — on the row; not before the send of a real run (a refused or unchanged row has nothing to put back).
    // A delete cannot be put back.
    const undo = (tg, after) => {
        if (opts.execute && after === null) return null;
        return action === 'pause' ? `xhs live-flash-state --group-id ${id} --action continue --execute`
            : action === 'continue' ? `xhs live-flash-state --group-id ${id} --action pause --execute` : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: spec.write, app: PROMOTION_APP, targets: [target],
        header: {
            object: 'live-flash', action, groupId: id, list: '直播间秒杀列表（GET live-flash/group，按 cut_flow 灰度读出的那一代）',
            confirm: { v3: flashConfirm(action, 'v3'), classic: flashConfirm(action, 'classic'), legacy: flashConfirm(action, 'legacy') },
            effect: EFFECT[action], pageRule: RULE[action],
        },
        previewNote: 'nothing was read or sent: --execute reads the generation (two cut_flow gray reads), looks the 直播间秒杀 up, applies the page\'s rules, sends ONE request and reads it back; not run on the real platform (the account has no 直播间秒杀)',
        announce: `the two cut_flow gray reads, the 直播间秒杀 looked up in its list, one ${action === 'delete' ? 'DELETE' : 'PUT active'}, the list read again`,
        undo,
        recheck: () => `xhs live-flash-state --group-id ${id} --action ${action} --show   (the 直播间秒杀 as the platform has it now) — read before sending anything again`,
        settle: STATE_SETTLE,
        hooks: ({ read }) => ({
            readBefore: async () => {
                const gen = await readFlashGeneration({ read });
                const found = await lookupFlash({ read, id, generation: gen.generation });
                if (found.row === null) {
                    if (!found.complete) {
                        throw new XhsError('LOOKUP_INCOMPLETE', `the 直播间秒杀 ${id} was not found, and the lookup stopped at ${found.scanned} of ${found.total} rows (${found.dry ? 'the list ran out before its own total' : 'the cap of the lookup'}): whether it exists is not known — nothing was sent`);
                    }
                    return { row: null, generation: gen.generation, judged: { conflict: `NOT_FOUND: the 直播间秒杀 list (${FLASH_GENERATIONS[gen.generation].label}) has no activity with this id (read ${found.scanned} of ${found.total ?? '?'} rows)${action === 'delete' ? ' — if it was deleted before, there is nothing left to do' : ''}`, code: 'not-found' } };
                }
                const judged = judgeFlashRow(found.row, action, gen.generation);
                return { row: found.row, generation: gen.generation, judged, summary: describeRow(found.row), tab: found.tab };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict,
            readAfter: async (tg, answer, before) => {
                const found = await lookupFlash({ read, id, generation: before.generation });
                const info = { generation: before.generation, lookup: { read: found.scanned, total: found.total, complete: found.complete }, foundIn: found.tab };
                if (found.row === null && !found.complete) {
                    return { id, observed: {}, row: null, info, notes: [`the list was not read whole (${found.scanned} of ${found.total} rows): a row that is not there is not known to be gone`] };
                }
                // V3 keeps ended 直播间秒杀 in the 历史已结束活动 tab: a row found only there is not in the list the page shows by default (the 有效活动 tab)
                const inDefaultList = found.row !== null && found.tab !== 'ended';
                const observed = action === 'delete' ? { listed: inDefaultList } : observedFromRow(found.row, 'live-flash', action);
                return {
                    id, observed, row: found.row, info,
                    ...(action === 'delete' && found.row !== null && found.tab === 'ended'
                        ? { notes: ['the 直播间秒杀 is no longer in 有效活动 but is listed in 历史已结束活动 as 已结束: the page says a delete ends it; whether the history keeps the row after a delete is not known'] } : {}),
                };
            },
            report: (tg, before, after) => ({
                status: { before: before.row ? { value: before.row.status, name: before.row.statusName } : null, after: after.row ? { value: after.row.status, name: after.row.statusName } : null },
                activity: before.summary,
                generation: before.generation,
                confirm: flashConfirm(action, before.generation),
                ...(action === 'delete' ? { listing: { stillListed: after.row !== null && after.info.foundIn !== 'ended', foundIn: after.info.foundIn } } : {}),
            }),
        }),
    });
}

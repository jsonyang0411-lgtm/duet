// `promotion-group-state`: 暂停 / 继续 / 删除 one 单品特价 or 限时抢购 activity, and 结束 one 定金预售 — the buttons of the 营销工具 lists (src/ark/promotion-state.mjs).
//
// Write, buyer-visible: what a buyer gets from an activity changes the moment the platform applies it. ONE activity per run. Preview unless --execute: the exact request, the page's confirm
// text with the name left open, nothing read, nothing sent. With --execute the activity is looked up in the page's own list (the platform ignores filters it does not know, so every row
// is held to the id; not found → STATE_CONFLICT, nothing sent) and the PAGE'S RULES are applied to the row (a 限时抢购 that has started cannot be paused, continued or deleted; an ended
// one only deleted; a task running on it → no button; a status the page does not describe → SCHEMA_MISMATCH): already as asked → NO_CHANGE_NEEDED; otherwise ONE request, never retried.
//   pause / continue are a LONG TASK: the answer proves only that it was accepted, so the task is followed with reads and the activity is read back — it must be 已暂停 / not paused;
//   delete is a plain DELETE: read back, the row must be gone — and since the page has no 已删除 view, that is ACCEPTED_UNVERIFIED at best (a row that has vanished is not proof);
//   end is a PUT .../active_new {action: offline} of a 定金预售: read back from its list, the status must be 2 已结束.
// No continue / bypass flag exists on any of these: a platform answer that wants one (HTTP 402 / 403, -22, a dialog) is FAILED with its words and the run stops.
// --show reads the activity and says what each action would do now; it sends nothing.
//
// NOT run on the real platform: the account has no such activity (every list read came back empty), so no row of these lists has been seen and the page's code is the only evidence.

import { XhsError, usageError } from '../errors.mjs';
import {
    DELETE_UNVERIFIABLE, LONG_TASK_PATHS, PRESALE_STATUS, PROMOTION_APP, STATE_SETTLE,
    actionBody, activeTaskBody, activeTaskHeaders, checkGroupId, describeRow, followActiveTask, groupPath, judgePresaleEnd, judgePromotionGroup, lookupPresale, lookupPromotionGroup,
    movedUnasked, observedFromRow, presaleConfirm, presaleEndPath, promotionConfirm, promotionGroupOffers, requestedAfter,
} from '../ark/promotion-state.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { showState } from './promotion-state-show.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per request. */
export const WRITE_IDS = Object.freeze(['promotion.group.active', 'promotion.group.delete', 'promotion.presale.end']);

const ACTIONS = Object.freeze({
    pause: { write: WRITE_IDS[0], active: 'offline', list: 'group', word: '暂停' },
    continue: { write: WRITE_IDS[0], active: 'online', list: 'group', word: '继续' },
    delete: { write: WRITE_IDS[1], list: 'group', word: '删除' },
    end: { write: WRITE_IDS[2], list: 'presale', word: '结束' },
});

const EFFECT = Object.freeze({
    pause: '买家可见：暂停期间买家不再享受这个活动的价格（规格推断，没有真实验证）；不动资金与库存；--action continue 恢复（限时抢购只能在开始前暂停与继续）。是长任务：应答只证明任务被接受，之后用读跟踪任务并读回活动的状态',
    continue: '买家可见：恢复这个活动的价格（规格推断，没有真实验证）；不动资金与库存；--action pause 再暂停。是长任务：应答只证明任务被接受，之后用读跟踪任务并读回活动的状态',
    delete: '买家可见且不可恢复：运行中的单品特价被删除即结束，买家立即失去优惠；要回来只能重新创建；限时抢购开始后页面不给删除。列表没有「已删除」视图，读回最多 ACCEPTED_UNVERIFIED',
    end: '买家可见且不可撤销：定金预售结束，页面不给重新开始；已付定金的商品仍需履行定金预售承诺（页面确认框原话）',
});
const RULE = Object.freeze({
    pause: '页面：单品特价未结束且未暂停才给「暂停」；限时抢购只能在开始前暂停（限时抢购活动开始后不能暂停、删除、修改活动时间）；已结束只有查看 / 复制 / 删除；有任务在跑（校验中）没有按钮',
    continue: '页面：已暂停且未结束才给「继续」；限时抢购只能在开始前继续；已结束只有查看 / 复制 / 删除；有任务在跑（校验中）没有按钮',
    delete: '页面：单品特价任何状态都给「删除」（任务在跑时除外）；限时抢购开始后不给；没有请求体',
    end: '页面：状态 0 未开始 / 1 进行中给「结束」，状态 2 已结束只有查看 / 复制',
});

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'group-id': { type: 'string' }, action: { type: 'string' }, show: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs promotion-group-state — 暂停 / 继续 / 删除 a 单品特价 or 限时抢购 activity, 结束 a 定金预售 (preview unless --execute)

  --group-id <id>   the activity's id as the list shows it (活动ID) (required)
  --action <a>      pause | continue | delete (a 单品特价 or 限时抢购, looked up in the 单品特价 list) | end (a 定金预售, looked up in its list) (required)
  --show            read the activity and say what the page would offer and what --action would do now; sends nothing
  --execute         look the activity up, apply the page's rules, send ONE request, read it back
${WRITE_PAGE_HELP}
One activity per run. What buyers get from it changes when the platform applies the request:
  pause / continue   a long task — the answer proves only that it was accepted; the task is followed with reads and the activity is read back (status 已暂停, or not paused)
  delete             not recoverable: a running 单品特价 ends at once; the page gives no 删除 to a 限时抢购 that has started; the lists have no 已删除 view, so the read-back
                     (the row is gone) is ACCEPTED_UNVERIFIED at best
  end                a 定金预售 only, not recoverable; deposits already paid are still honoured
A 单品特价 or 限时抢购 has no 结束 of its own: 暂停 stops it for a while, 删除 ends a running one for good.
There is no continue / bypass flag: a platform answer that asks for one is FAILED with its words and nothing more is sent. Creating, editing, copying, adding or taking away SKUs and
the batch cancel are not built. NOT run on the real platform (the account has no such activity). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's
outcome too), 2 usage or refused before sending, 77 login.
`;

const nowSeconds = (ctx) => Math.floor((ctx.now ? ctx.now() : new Date()).getTime() / 1000);

/** The words of a group that is not in the list. For a delete the same answer may only mean it is gone already: said, not assumed. */
function notFoundText(found, what, action) {
    return `NOT_FOUND: ${what} has no activity with this id (read ${found.scanned} of ${found.total ?? '?'} rows)${action === 'delete' ? ' — if it was deleted before, there is nothing left to do' : ''}`;
}

export async function run(opts, ctx) {
    const action = typeof opts.action === 'string' ? opts.action : '';
    if (!Object.hasOwn(ACTIONS, action)) throw usageError('--action must be pause, continue, delete or end');
    const id = checkGroupId(opts['group-id'], '--group-id');
    if (opts.show && opts.execute) throw usageError('--show reads and sends nothing: give --show or --execute, not both');
    const spec = ACTIONS[action];
    const site = getSite(opts.site === undefined ? DEFAULT_SITE : opts.site);
    const presale = spec.list === 'presale';
    const listLabel = presale ? '定金预售管理页（GET promotion/group/display）' : '单品特价列表（GET promotion/groups，promotion_type 100）';
    const confirmFor = (name, status) => (presale ? presaleConfirm(status, name) : promotionConfirm(action, name));
    // what a preview can say before the row is read: the 定金预售 text depends on the status, so both are given
    const openConfirm = () => (presale ? { ...presaleConfirm(PRESALE_STATUS.NOT_START, null), whenRunning: presaleConfirm(PRESALE_STATUS.IN_PROGRESS, null).text } : confirmFor(null, null));

    // the lookups: one read function over the registered readers (a guarded read through readPlatform)
    const lookupWith = (read) => (presale ? lookupPresale({ read, id }) : lookupPromotionGroup({ read, id }));
    const judge = (row, now) => (presale ? judgePresaleEnd(row) : judgePromotionGroup(row, action, now));

    if (opts.show) {
        return showState(opts, ctx, async ({ site: s, read }) => {
            const now = nowSeconds(ctx);
            const found = await lookupWith(read);
            const row = found.row;
            const lookup = { list: listLabel, read: found.scanned, total: found.total, pages: found.pages, complete: found.complete };
            const object = presale ? 'promotion-presale' : 'promotion-group';
            if (row === null) {
                return { result: { site: s.id, object, action, groupId: id, mode: 'show', executed: false, found: false, lookup,
                    note: found.complete ? `${notFoundText(found, listLabel, action)}; nothing was sent` : `the lookup stopped at ${found.scanned} of ${found.total} rows without finding the id; nothing was sent` } };
            }
            const j = judge(row, now);
            return {
                result: {
                    site: s.id, object, action, groupId: id, mode: 'show', executed: false, found: true, lookup, group: describeRow(row, now),
                    judgement: j.go ? { verdict: 'go', why: 'the page offers this action on the row now' } : j.atDesired ? { verdict: 'no-change', why: j.why } : { verdict: 'conflict', code: j.code, why: j.conflict },
                    ...(presale ? {} : { offers: promotionGroupOffers(row, now) }),
                    confirm: confirmFor(row.name, row.status),
                    note: 'read only: nothing was sent',
                },
            };
        });
    }

    // the request the preview shows: the id as text (a real run sends it as the row has it, text or number)
    const buildRequest = (rowId) => {
        if (action === 'delete') return req(site, groupPath(id), { method: 'DELETE' });
        if (presale) return req(site, presaleEndPath(id), { method: 'PUT', body: actionBody('offline') });
        return req(site, LONG_TASK_PATHS.submit, { body: activeTaskBody({ id: rowId === null ? id : rowId, active: spec.active }), headers: activeTaskHeaders() });
    };
    const target = {
        kind: presale ? 'promotion-presale' : 'promotion-group', id, request: buildRequest(null),
        requested: requestedAfter(presale ? 'presale' : 'promotion-group', action),
        unverifiable: action === 'delete' ? DELETE_UNVERIFIABLE : [],
    };
    // The way back is shown on a preview and — once the request has been sent and read back — on the row; not before the send of a real run: a row that was refused, was already as
    // asked or was answered no has changed nothing, so it has nothing to put back. A delete and a 结束 cannot be put back.
    const undo = (tg, after) => {
        if (opts.execute && after === null) return null;
        return action === 'pause' ? `xhs promotion-group-state --group-id ${id} --action continue --execute`
            : action === 'continue' ? `xhs promotion-group-state --group-id ${id} --action pause --execute` : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: spec.write, app: PROMOTION_APP, targets: [target],
        header: {
            object: presale ? 'promotion-presale' : 'promotion-group', action, groupId: id, list: listLabel, confirm: openConfirm(), effect: EFFECT[action], pageRule: RULE[action],
        },
        previewNote: 'nothing was read or sent: --execute looks the activity up in its list, applies the page\'s rules, sends ONE request and reads it back; not run on the real platform (the account has no such activity)',
        announce: action === 'delete' ? 'the activity looked up in its list, one DELETE, the list read again'
            : presale ? 'the 定金预售 looked up in its lists, one PUT active_new, the lists read again'
                : 'the activity looked up in its list, one long task submitted and followed with reads, the list read again',
        undo,
        recheck: () => `xhs promotion-group-state --group-id ${id} --action ${action} --show   (the activity as the platform has it now) — read before sending anything again`,
        settle: STATE_SETTLE,
        hooks: ({ read }) => {
            let followed = null;      // the task is followed once; the settle re-reads only the list
            return {
                readBefore: async () => {
                    const found = await lookupWith(read);
                    if (found.row === null) {
                        if (!found.complete) {
                            throw new XhsError('LOOKUP_INCOMPLETE', `the activity ${id} was not found, and the lookup stopped at ${found.scanned} of ${found.total} rows (${found.dry ? 'the list ran out before its own total' : 'the cap of the lookup'}): whether it exists is not known — nothing was sent`);
                        }
                        return { row: null, judged: { conflict: notFoundText(found, listLabel, action), code: 'not-found' } };
                    }
                    const now = nowSeconds(ctx);
                    const judged = judge(found.row, now);
                    if (judged.go) target.request = buildRequest(found.row.id);     // the id goes out as the row has it
                    return { row: found.row, now, judged, summary: describeRow(found.row, now) };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict,
                readAfter: async (tg, answer, before) => {
                    const notes = [];
                    let refused = null;
                    if (spec.active !== undefined && followed === null) {
                        followed = await followActiveTask({ read, submitData: answer.data, ...(ctx.sleep ? { sleep: ctx.sleep } : {}) });
                    }
                    if (followed) {
                        refused = followed.refused;
                        notes.push(...followed.notes);
                    }
                    const found = await lookupWith(read);
                    if (found.row === null && !found.complete) {
                        notes.push(`the list was not read whole (${found.scanned} of ${found.total} rows): a row that is not there is not known to be gone`);
                        return { id, observed: {}, refused, notes, row: null };
                    }
                    return {
                        id, observed: observedFromRow(found.row, presale ? 'presale' : 'promotion-group', action), refused, notes, row: found.row,
                        info: { lookup: { read: found.scanned, total: found.total, complete: found.complete }, ...(followed?.taskId ? { taskId: followed.taskId, taskState: followed.task === null ? null : followed.task.state } : {}) },
                    };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.row, after.row),
                report: (tg, before, after) => ({
                    status: { before: before.row ? { value: before.row.status, name: before.row.statusName } : null, after: after.row ? { value: after.row.status, name: after.row.statusName } : null },
                    activity: before.summary,
                    confirm: confirmFor(before.row.name, before.row.status),     // the page's words, the activity's own name once (a send happened, so the row was read)
                    ...(action === 'delete' ? { listing: { stillListed: after.row !== null } } : {}),
                }),
            };
        },
    });
}

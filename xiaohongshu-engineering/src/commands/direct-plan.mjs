// `direct-plan`: make, change, stop or delete a 定向计划 group of 买手 → 商品合作 → 定向计划, and add, re-rate or remove its items (src/ark/direct-plan.mjs; frontend ark-distribution).
//
// Write, buyer-visible and BINDING: the commission of an item is paid by the merchant on every order a designated buyer brings, and a window is a promise (the page's own column
// tooltip: 商家与买手达成合约后，买手将根据双方达成的合约带货，并均将按照此佣金率获取带货合作收益; 此佣金率为买手拿到的佣金率，全部由商家承担). Preview unless --execute: the exact request,
// nothing read, nothing sent. With --execute the state is read first (a create reads the name list, the buyers, the commission rule and each item's eligibility for these buyers and
// this window; an edit reads the group and its items), anything the page itself would refuse is STATE_CONFLICT and nothing is sent, ONE request is sent and never retried, a task
// (create and the item writes answer only a task id) is followed with reads only, and the group is read back field by field.
//
// --action coupon makes the 专属券 of one item (batch-create-coupons, the shape captured on the page 2026-11-27; not yet sent by this tool). Not built: editing / ending a coupon, 锁价锁库存, 口播亮点, 运费宝 (it costs money per order), the Excel import. Run on the real platform 2026-10-20 (docs/VALIDATION.md F68, the write registry's
// `live` and `http`): all seven writes once, on one test group of a buyer the operator named — create, add an item, re-rate it, remove it, rename, stop, delete — each as an acceptance run over
// direct HTTP, all VERIFIED_SUCCESS; and the same day a group that was running (window started, buyer able to pick): create, add an item, re-rate it, remove it (F69), all VERIFIED_SUCCESS
// and all taking effect at once. Not tried for real: a change of buyers or of the window, a group a buyer has picked from, coupons, lock tags.
// Every other real run is a new written agreement for the buyer, the items and the commissions.

import { XhsError, usageError } from '../errors.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import { PATHS as BUYER_PATHS, checksBody, readGrayFlags } from '../ark/buyer-coop.mjs';
import {
    BUYERS_MAX, DIRECT_APP, DIRECT_PATHS, DIRECT_WRITES, GROUP_STATUS_LABELS, ITEMS_MAX, NAME_MAX, RATE_MAX, STATUS_CLOSED, STATUS_DELETED, STATUS_FINISHED,
    buyersByIdBody, changeWindow, planListBody, readPlanList, checkBuyerIds, checkPlanName, createBody, deleteConflict, digestOf, editConflict, followTask, groupStateBody, isId, itemLocked, itemsAddBody,
    itemsRateBody, itemsRemoveBody, lockedHeaderConflict, missingBuyers, observedState, parseItemSpecs, parseWindow, pickerBody, pickerVerdict, rateToBasisPoints, readBuyerRows,
    readPickerPage, requestedForCreate, sameState, stopConflict, taskIdOf, taskVerdict, updateGroupBody, windowText,
    checkCouponText, checkGrad, couponBody, fenText, observedCoupon, parseCouponWindow, readRowCoupons, requestedCoupon, rowPriceFen, yuanToFen,
} from '../ark/direct-plan.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { compareFields } from '../write-plan.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, shellQuote } from './named.mjs';
import { buyerListProblem, readAllPlans, readGroupsNamed, readHeader, readTaskData, withDirectReader } from './direct-plan-reads.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(Object.values(DIRECT_WRITES));

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string', once: true }, 'group-id': { type: 'string', once: true }, name: { type: 'string' }, 'buyer-id': { type: 'list' }, item: { type: 'list' },
    'long-term': { type: 'boolean' }, start: { type: 'string' }, end: { type: 'string' }, execute: { type: 'boolean' },
    threshold: { type: 'string', once: true }, discount: { type: 'string', once: true }, 'coupon-name': { type: 'string', once: true }, from: { type: 'string', once: true }, to: { type: 'string', once: true },
    'read-current': { type: 'boolean' },
};

/** The options each action takes: an option given to an action that ignores it is refused, so that nothing looks applied that was never sent. */
const ACTION_OPTIONS = Object.freeze({
    create: ['name', 'buyer-id', 'item', 'long-term', 'start', 'end'],
    update: ['group-id', 'name', 'buyer-id', 'long-term', 'start', 'end'],
    stop: ['group-id'],
    delete: ['group-id'],
    'item-add': ['group-id', 'item'],
    'item-rate': ['group-id', 'item'],
    'item-remove': ['group-id', 'item'],
    coupon: ['group-id', 'item', 'threshold', 'discount', 'coupon-name', 'name', 'from', 'to', 'read-current'],
});
const ALL_OPTIONS = ['group-id', 'name', 'buyer-id', 'item', 'long-term', 'start', 'end', 'threshold', 'discount', 'coupon-name', 'from', 'to', 'read-current'];

export const help = `xhs direct-plan — 买手 → 商品合作 → 定向计划: make, change, stop or delete a plan group and its items (preview unless --execute)

  --action <a>     create | update | stop | delete | item-add | item-rate | item-remove | coupon (required)
  create           --name <≤${NAME_MAX} chars> --buyer-id <userId,…> --item <itemId:rate,…> [--long-term | --start <t> --end <t>]
  update           --group-id <id> and any of --name, --buyer-id (the whole new set), --long-term / --start / --end (what is not given stays as it is)
  stop | delete    --group-id <id>   (stop: a 待开始 / 推广中 group, NOT reversible; delete: a 已结束 / 已关闭 group — stop it first)
  item-add         --group-id <id> --item <itemId:rate,…>      item-rate   --group-id <id> --item <itemId:rate,…>      item-remove   --group-id <id> --item <itemId,…>
  coupon           --group-id <id> --item <itemId> --threshold <元> --discount <元> --coupon-name <券面名> --name <活动名> --from "YYYY-MM-DD HH:mm" --to "YYYY-MM-DD HH:mm"
                   专属券 for ONE item of the group: 满 threshold 减 discount, claimable and usable in one window (Beijing time), channels 直播 + 笔记 (57, the only value seen),
                   发行量 / 每人 / 每日 unlimited. MONEY: the discount is paid by you on every order that uses it. An item that already has a coupon is refused. [--read-current]
                   reads the group (read only): the item's price, the price after the coupon, a warning when the threshold is not the price, the full body
  --buyer-id       the designated buyers' user ids, 1 to ${BUYERS_MAX} ("xhs direct-plans --find-buyer <昵称或小红书ID> --raw" finds one)
  --item           <itemId>:<rate> — the 推广佣金率 in percent with at most one decimal, above 0 and at most ${RATE_MAX} (the account's minimum may be 1); an item is ${ITEMS_MAX} at most
  --long-term      the 长期有效 window (the default of a new plan: it starts now); --start / --end: "YYYY-MM-DD HH:mm:ss" Beijing time, or a day (a start is its 00:00:00, an end its 23:59:59)
  --execute        read the state, send ONE request, follow the task, read the plan back
${WRITE_PAGE_HELP}
BUYER-VISIBLE and BINDING: the commission is paid by you on every order a designated buyer brings, and the window is a promise; the page itself says a change of rate or items needs the buyer's
agreement before it takes effect — whether it applies at once was not measured, so the read-back decides (an old value read back is an old value; nothing is sent again). A create is NOT
idempotent (the same request twice is two plans: the name must be free, and the new group is found by it), and answers only a task id, which is followed with reads (status 2 done, 3 part
done — the page toasts a failure but the plan exists in part —, 4 failed, 5 timed out). Stopping cannot be undone and nothing re-opens a group. The page's own checks run before anything is
sent: the name, the buyers (each must be a buyer the platform knows), the window, the commission minimum (the account's rule, read), and — for each item — the 添加商品 picker's verdict for these
buyers and this window. Exclusive coupons: --action coupon (one item, one shape: not yet run for real by this tool). Not built: 锁价锁库存, 口播亮点, 运费宝. Run for real once (2026-10-20, a test group: all seven writes, over direct HTTP, all verified by the read-back;
on a group that had not started, and on one that was running, the item changes took effect at once — no wait for the buyer); a change of buyers or window and a group a buyer has picked from were not
tried. Every new real run needs a written agreement (buyer, items, commissions).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (a STATE_CONFLICT — the page's own refusal, found before sending — is 1 too: read the row's outcome), 2 a usage error or a request the registry refuses, 77 login.
`;

const idsOf = (items) => items.map((i) => i.itemId);

/** The commands that read an object back by name or by id (a FAILED row carries one too: a platform "no" or a timeout does not say nothing was made). */
const recheckCreate = (name) => `xhs direct-plans --name ${shellQuote(name)}   (the plan group as the platform has it now) — read before sending anything again: a second create makes a second plan`;
const recheckGroup = (groupId) => `xhs direct-plans --group-id ${groupId}   (the group as the platform has it now) — read before sending anything again`;

/** The buyers a save re-sends are the platform's, third-party individuals: a row shows how many and a digest, not who. */
const redactBuyers = (body) => (Array.isArray(body?.group_info?.distributor_ids)
    ? { ...body, group_info: { ...body.group_info, distributor_ids: { count: body.group_info.distributor_ids.length, digest: digestOf(body.group_info.distributor_ids) } } }
    : body);
const percentOf = (bp) => String(bp / 100);

function groupIdOf(opts) {
    const id = String(opts['group-id'] ?? '').trim();
    if (!isId(id)) throw usageError('--group-id is the plan group\'s id of 24 letters or digits ("xhs direct-plans" lists them)');
    return id;
}

/** The minimum commission of the account: 1 for the new commission rules, 0 for the old; a switch the platform did not answer is read the strict way (1) and said. */
async function commissionMinimum(read) {
    const g = readGrayFlags((await read(BUYER_PATHS.checks, { body: checksBody() })).data);
    const flag = g.flags.commission_rate;
    return { min: flag === false ? 0 : 1, note: flag === null ? 'the platform did not say whether the account is on the new commission rules (commission_rate): the minimum 1% is applied' : null };
}

const belowMinimum = (items, min) => items.filter((i) => Number(i.rate) < min);

/** The picker's verdict for each item (one search by id each), for these buyers and this window. */
async function eligibility(read, { items, buyerIds, startMs, endMs, groupId }) {
    const problems = [];
    const warnings = [];
    for (const it of items) {
        const page = readPickerPage((await read(DIRECT_PATHS.picker, { body: pickerBody({ keyWord: it.itemId, buyerIds, startMs, endMs, groupId }) })).data);
        const v = pickerVerdict(it.itemId, page.rows);
        if (!v.ok) problems.push(`${it.itemId}: ${v.why}`);
        else for (const w of v.warnings) warnings.push(`${it.itemId}: ${w}`);
    }
    return { problems, warnings };
}

async function checkBuyersKnown(read, ids) {
    const rows = readBuyerRows((await read(DIRECT_PATHS.buyersById, { body: buyersByIdBody(ids) })).data, '买手');
    const missing = missingBuyers(ids, rows);
    return missing.length ? `${missing.length} of the ${ids.length} buyer ids are not known to the platform (distributors/list did not return them)` : null;
}

/** Follow the task of a send once (a settle re-read only reads the state again): the verdict is { refused, notes } and `info` says what was seen. */
function taskFollower(read, ctx) {
    const sleep = ctx.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
    let followed;
    return async (answer, tg) => {
        if (followed !== undefined) return followed;
        const taskId = taskIdOf(answer.data);
        tg.taskId = taskId;
        if (taskId === null) {
            followed = { verdict: taskVerdict(null), info: { taskId: null } };
            return followed;
        }
        try {
            const f = await followTask({ readTask: (id) => readTaskData(read, id), taskId, sleep });
            followed = { verdict: taskVerdict(f), info: { taskId, task: f.task?.found ? { status: f.task.statusName, reads: f.polls } : null } };
        } catch (e) {
            // the platform's words or a changed answer are a missing piece of evidence; a login, risk control or send failure still ends the run
            if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
            followed = { verdict: { refused: null, notes: [`the task's status could not be read (${e.message}): the plan below is the evidence`] }, info: { taskId } };
        }
        return followed;
    };
}

/** Does the state read back hold everything that was asked? (the same comparison the plan makes, so a "no" can be judged against it) */
const holdsAll = (tg, observed) => {
    const c = compareFields(tg.requested ?? {}, observed);
    return c.mismatched.length === 0 && c.unverified.length === 0;
};

const summaryOf = (group, plans) => ({
    groupId: group.groupId, status: group.statusLabel ?? group.status, start: windowText(group.startTime), end: windowText(group.endTime),
    buyers: group.buyerCount, ...(plans ? { items: plans.filter((p) => p.status !== STATUS_DELETED).length } : {}),
});

// ════════ the actions ════════

function planCreate(opts, ctx, site, nowMs) {
    const name = checkPlanName(opts.name);
    const buyerIds = checkBuyerIds(listOption(opts['buyer-id']));
    const win = parseWindow({ longTerm: opts['long-term'], start: opts.start, end: opts.end }, nowMs);
    const items = parseItemSpecs(listOption(opts.item), { withRate: true });
    const target = {
        kind: 'direct-plan', id: null, request: req(site, DIRECT_PATHS.create, { body: createBody({ name, buyerIds, startMs: win.startMs, endMs: win.endMs, items }) }),
        requested: requestedForCreate({ name, buyerIds, startMs: win.startMs, endMs: win.endMs, items }), unverifiable: [],
    };
    return {
        targets: [target],
        header: {
            object: 'direct-plan', action: 'create', name, buyers: buyerIds.length, window: { start: windowText(win.startMs), end: windowText(win.endMs), longTerm: win.longTerm },
            items: items.map((i) => ({ itemId: i.itemId, ratePercent: i.rate })),
            reach: 'buyer-visible and binding: the commission is paid by the merchant on every order a designated buyer brings; NOT idempotent — the same create twice is two plans',
        },
        announce: 'the name list, the buyers, the commission rule and each item\'s picker row read, ONE create_group_with_plan (a task), the task followed with reads, the plan group read back',
        previewNote: 'nothing was read or sent; with --execute the name must be free, the buyers known, the rates at or above the account\'s minimum and every item selectable for these buyers and this window, then ONE create is sent (a task, followed with reads) and the plan is read back by its name',
        undo: (tg, after) => (after?.id ? `xhs direct-plan --action stop --group-id ${after.id} --execute   (ends the plan: there is no call that re-opens it; then --action delete)` : null),
        recheck: () => recheckCreate(name),
        hooks: ({ read }) => {
            const follow = taskFollower(read, ctx);
            return {
                readBefore: async () => {
                    const same = await readGroupsNamed(read, name);
                    if (same.length) return { conflict: `a plan group named this already exists (${same.map((g) => g.groupId).join(', ')}): the new group is found by its name, so give this one a name that is not in use` };
                    const unknown = await checkBuyersKnown(read, buyerIds);
                    if (unknown) return { conflict: unknown };
                    const rule = await commissionMinimum(read);
                    const low = belowMinimum(items, rule.min);
                    if (low.length) return { conflict: `最低佣金率不得低于${rule.min}%: ${low.map((i) => `${i.itemId} is ${i.rate}%`).join(', ')}` };
                    const fit = await eligibility(read, { items, buyerIds, startMs: win.startMs, endMs: win.endMs });
                    if (fit.problems.length) return { conflict: `not selectable: ${fit.problems.join('; ')}` };
                    return { warnings: [...fit.warnings, ...(rule.note ? [rule.note] : [])] };
                },
                atDesired: () => false,
                conflict: (tg, before) => before.conflict ?? null,
                failure: (tg, answer) => ({ ...promptFailure(answer), recheck: recheckCreate(name) }),
                readAfter: async (tg, answer) => {
                    const { verdict, info } = await follow(answer, tg);
                    const notes = [...verdict.notes];
                    const groups = await readGroupsNamed(read, name);
                    if (groups.length !== 1) {
                        notes.push(groups.length === 0
                            ? 'no plan group of this name is listed (yet): nothing could be read back — read the list again (the task may still be running)'
                            : `${groups.length} plan groups carry this name: the new one cannot be told from the others, so none was read back`);
                        // nothing listed: the platform's "no" stands; several listed: something is there, so it is a note, not a failure
                        if (verdict.refused && groups.length > 1) notes.push(`the platform reported a refusal (${verdict.refused}), yet ${groups.length} plan groups carry this name`);
                        return { id: null, observed: {}, notes, ...(verdict.refused && groups.length === 0 ? { refused: verdict.refused } : {}), info };
                    }
                    const header = await readHeader(read, groups[0].groupId);
                    if (!header.found) {
                        notes.push('the plan group is listed but its header read answered no group');
                        if (verdict.refused) notes.push(`the platform reported a refusal (${verdict.refused}), yet the group is listed`);
                        return { id: groups[0].groupId, observed: {}, notes, info };
                    }
                    const plans = await readAllPlans(read, groups[0].groupId);
                    const rowProblems = plans.flatMap((p) => p.problems);
                    if (rowProblems.length) notes.push(`a row of the plan list contradicts itself: ${rowProblems.join('; ')}`);
                    const observed = observedState({ group: header.group, plans });
                    // a "no" with the group there: if everything asked reads back, the failure rows did not mean nothing changed (the plan says so); if not, the group still exists (a binding commission) and a row that says FAILED would withhold the undo and the re-check
                    let refused = verdict.refused;
                    if (refused && !holdsAll(tg, observed)) {
                        notes.push(`the platform reported a refusal (${refused}), yet the plan group exists: it is not called a failure — the undo command ends it`);
                        refused = null;
                    }
                    return {
                        id: groups[0].groupId, observed, notes, ...(refused ? { refused } : {}),
                        info: { ...info, group: summaryOf(header.group, plans) },
                    };
                },
                report: (tg, before, after) => ({ ...(before.warnings?.length ? { warnings: before.warnings } : {}), ...(after.info?.group ? { group: after.info.group } : {}) }),
            };
        },
    };
}

function planUpdate(opts, ctx, site, nowMs) {
    const groupId = groupIdOf(opts);
    const wantName = opts.name === undefined ? undefined : checkPlanName(opts.name);
    const wantBuyers = opts['buyer-id'] === undefined ? undefined : checkBuyerIds(listOption(opts['buyer-id']));
    const windowGiven = Boolean(opts['long-term']) || opts.start !== undefined || opts.end !== undefined;
    if (wantName === undefined && wantBuyers === undefined && !windowGiven) throw usageError('nothing to change: give --name, --buyer-id, --long-term, --start or --end');
    // what only a read can tell is null in the preview: the guard refuses a body with a null in it
    const target = {
        kind: 'direct-plan', id: groupId,
        request: req(site, DIRECT_PATHS.updateGroup, { body: updateGroupBody({ groupId, name: wantName ?? null, buyerIds: wantBuyers ?? null, startMs: null, endMs: null }) }),
        requested: {}, unverifiable: [],
    };
    return {
        targets: [target],
        header: {
            object: 'direct-plan', action: 'update', groupId, change: {
                ...(wantName !== undefined ? { name: wantName } : {}), ...(wantBuyers !== undefined ? { buyers: wantBuyers.length } : {}),
                ...(windowGiven ? { window: { longTerm: Boolean(opts['long-term']), ...(opts.start !== undefined ? { start: opts.start } : {}), ...(opts.end !== undefined ? { end: opts.end } : {}) } } : {}),
            },
            reach: 'buyer-visible: the designated buyers see the plan\'s name and window; the page sends all five fields of the header, so what is not given is read first and sent as it is',
        },
        announce: 'the group read, ONE update_group, the group read back',
        previewNote: 'nothing was read or sent; the body shows null for what only a read can tell: with --execute the group is read, the page\'s own rules are checked, and the five fields go out with the current value of each one that was not given',
        undo: (tg, after, before) => (before?.current
            ? `xhs direct-plan --action update --group-id ${groupId} --name ${shellQuote(before.current.name)} ${before.current.longTerm ? '--long-term' : `--start ${shellQuote(windowText(before.current.startTime))} --end ${shellQuote(windowText(before.current.endTime))}`} --execute   (puts the name and the window back; the buyers: --buyer-id with the old set)`
            : null),
        recheck: () => recheckGroup(groupId),
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const header = await readHeader(read, groupId);
                if (!header.found) return { conflict: 'the platform has no plan group of this id (a deleted group is not read either)' };
                const g = header.group;
                const stale = editConflict(g);
                if (stale) return { conflict: stale };
                if (g.buyerIds === null) return { conflict: 'the group read did not report its buyers: the page sends them with every save, so nothing is sent' };
                let w;
                try { w = changeWindow({ longTerm: opts['long-term'], start: opts.start, end: opts.end }, g, nowMs); } catch (e) {
                    if (e?.code === 'USAGE') return { conflict: e.message };
                    throw e;
                }
                const name = wantName ?? g.name;
                const buyerIds = wantBuyers ?? g.buyerIds;
                const buyersChanged = wantBuyers !== undefined && digestOf(wantBuyers) !== digestOf(g.buyerIds);
                const nameChanged = name !== g.name;
                if (w.startChanged && g.status !== 1) return { conflict: 'the start time can be edited only while the plan is 待开始 (the page disables it once the plan runs)' };
                const locked = lockedHeaderConflict(g, { buyersChanged, startChanged: w.startChanged, endMs: w.endMs });
                if (locked) return { conflict: locked };
                if (!nameChanged && !buyersChanged && !w.startChanged && !w.endChanged) return { atDesired: true, current: g };
                if (nameChanged) {
                    const same = (await readGroupsNamed(read, name)).filter((x) => x.groupId !== groupId);
                    if (same.length) return { conflict: `another plan group already has the name (${same.map((x) => x.groupId).join(', ')})` };
                }
                if (buyersChanged) {
                    const unknown = await checkBuyersKnown(read, buyerIds);
                    if (unknown) return { conflict: unknown };
                }
                // the header's buyers go back as they were read: the group's own count of them (a second endpoint) must agree, or a save could drop buyers without a word
                const buyerProblem = await buyerListProblem(read, g);
                if (buyerProblem) return { conflict: buyerProblem };
                tg.request = req(site, DIRECT_PATHS.updateGroup, { body: updateGroupBody({ groupId, name, buyerIds, startMs: w.startMs, endMs: w.endMs }) });
                // the page sends all five fields of the header, so all of them are read back — not only the ones that were meant to change (a save that altered a buyer or a time on the way is told)
                tg.requested = { name, buyerCount: buyerIds.length, buyersDigest: digestOf(buyerIds), startTime: w.startMs, endTime: w.endMs };
                if (wantBuyers === undefined) tg.redactBody = redactBuyers;      // the group's own buyers, re-sent: shown as a count, never as ids
                return { current: g };
            },
            atDesired: (tg, before) => Boolean(before.atDesired),
            conflict: (tg, before) => before.conflict ?? null,
            failure: (tg, answer) => ({ ...promptFailure(answer), recheck: recheckGroup(groupId) }),
            readAfter: async () => {
                const header = await readHeader(read, groupId);
                if (!header.found) return { id: groupId, observed: {}, notes: ['the group read answered no group after the save'] };
                return { id: groupId, observed: observedState({ group: header.group }), info: { group: summaryOf(header.group) } };
            },
            report: (tg, before, after) => (after.info?.group ? { group: after.info.group } : null),
        }),
    };
}

function planState(action, opts, ctx, site) {
    const groupId = groupIdOf(opts);
    const status = action === 'stop' ? STATUS_FINISHED : STATUS_DELETED;
    // what the platform calls a group after 终止 (已结束 3 or 已关闭 5) was not seen: either is a stopped group; a delete is read as its own status
    const stoppedStatus = (s) => s === STATUS_FINISHED || s === STATUS_CLOSED;
    const target = {
        kind: 'direct-plan', id: groupId, request: req(site, DIRECT_PATHS.updateGroup, { body: groupStateBody({ groupId, status }) }),
        requested: action === 'stop' ? { stopped: true } : { status }, unverifiable: [],
    };
    return {
        targets: [target],
        header: {
            object: 'direct-plan', action, groupId,
            reach: action === 'stop'
                ? 'buyer-visible: the plan ends — buyers can no longer pick it, and its exclusive coupons stop; NOT reversible: no call re-opens a plan group'
                : 'buyer-visible: the plan group and every plan in it are removed; NOT reversible',
        },
        announce: 'the group read, ONE update_group, the group read back',
        previewNote: `nothing was read or sent; with --execute the group is read first (${action === 'stop' ? 'only a 待开始 / 推广中 group can be stopped' : 'only a 已结束 / 已关闭 group can be deleted'}), then ONE request is sent and the group is read back`,
        undo: () => null,
        recheck: () => recheckGroup(groupId),
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async () => {
                const header = await readHeader(read, groupId);
                if (!header.found) return { conflict: 'the platform has no plan group of this id (a deleted group is not read either)' };
                const g = header.group;
                if (action === 'stop' ? stoppedStatus(g.status) : g.status === status) return { atDesired: true, current: g };
                return { conflict: action === 'stop' ? stopConflict(g) : deleteConflict(g), current: g };
            },
            atDesired: (tg, before) => Boolean(before.atDesired),
            conflict: (tg, before) => before.conflict ?? null,
            failure: (tg, answer) => ({ ...promptFailure(answer), recheck: recheckGroup(groupId) }),
            readAfter: async (tg, answer, before) => {
                const header = await readHeader(read, groupId);
                if (!header.found) {
                    // the platform no longer answers for the group: that is not its word for "deleted" (status 4), so the status stays unread
                    const listed = (await readGroupsNamed(read, before.current.name)).some((x) => x.groupId === groupId);
                    return {
                        id: groupId, observed: {},
                        notes: [`the group read answered no group after the ${action}${listed ? ', yet the list still shows it' : ' and the list no longer shows it'}: the platform's own status (${status}, ${GROUP_STATUS_LABELS[status]}) was not read back`],
                    };
                }
                return {
                    id: groupId, observed: { ...observedState({ group: header.group }), ...(action === 'stop' ? { stopped: stoppedStatus(header.group.status) } : {}) },
                    info: { group: summaryOf(header.group) },
                };
            },
            report: (tg, before, after) => ({ ...(before.current ? { before: before.current.statusLabel } : {}), ...(after.info?.group ? { group: after.info.group } : {}) }),
        }),
    };
}

/** What the three item actions share: the group and its items are read, the group must be one the page lets be edited. */
async function readEditable(read, groupId) {
    const header = await readHeader(read, groupId);
    if (!header.found) return { conflict: 'the platform has no plan group of this id' };
    const stale = editConflict(header.group);
    if (stale) return { conflict: stale };
    const plans = await readAllPlans(read, groupId);
    const problems = plans.flatMap((p) => p.problems);
    if (problems.length) return { conflict: `a row of the plan list contradicts itself, so nothing is judged on it: ${problems.join('; ')}` };
    return { group: header.group, plans };
}

function planItems(action, opts, ctx, site) {
    const groupId = groupIdOf(opts);
    const withRate = action !== 'item-remove';
    const items = parseItemSpecs(listOption(opts.item), { withRate });
    const ids = idsOf(items);
    const write = DIRECT_WRITES[action];
    const preview = action === 'item-add'
        ? itemsAddBody({ groupId, items })
        : action === 'item-rate'
            ? itemsRateBody({ groupId, rows: items.map((i) => ({ rate: i.rate, planId: null, itemId: i.itemId })) })
            : itemsRemoveBody({ groupId, rows: items.map((i) => ({ planId: null, itemId: i.itemId })) });
    const target = {
        kind: 'direct-plan-items', id: groupId, request: req(site, action === 'item-add' ? DIRECT_PATHS.itemsAdd : DIRECT_PATHS.itemsUpdate, { body: preview }),
        requested: action === 'item-remove'
            ? Object.fromEntries(ids.map((id) => [`item:${id}`, 'absent']))
            : Object.fromEntries(items.flatMap((i) => [[`item:${i.itemId}`, 'present'], [`rate:${i.itemId}`, rateToBasisPoints(i.rate)]])),
        unverifiable: [],
    };
    const verb = { 'item-add': 'adds', 'item-rate': 'sets the commission of', 'item-remove': 'removes' }[action];
    return {
        targets: [target],
        header: {
            object: 'direct-plan', action, groupId, items: items.map((i) => (withRate ? { itemId: i.itemId, ratePercent: i.rate } : { itemId: i.itemId })),
            reach: `buyer-visible and binding: this ${verb} ${items.length} item(s) of the plan; the page says a change of rate or items takes effect when its task finishes, and also that it needs the buyer's agreement — the read-back decides`,
        },
        announce: `the group and its items read${action === 'item-add' ? ', each item\'s picker row read' : ''}, ONE ${action === 'item-add' ? 'batch_create_plan' : 'batch_update_plan'} (a task), the task followed with reads, the items read back`,
        previewNote: action === 'item-add'
            ? 'nothing was read or sent; with --execute the items must not be in the plan yet and must be selectable for its buyers and window, then ONE request is sent (a task) and the items are read back'
            : 'nothing was read or sent; the body shows null for each plan id (it is read from the group\'s items); with --execute the items must be in the plan, then ONE request is sent (a task) and the items are read back',
        undo: (tg, after, before) => {
            if (action === 'item-add') {
                // only the items that were read back in the plan: after a part-done add the others are not there to remove
                const present = ids.filter((id) => after?.observed?.[`item:${id}`] === 'present');
                return present.length ? `xhs direct-plan --action item-remove --group-id ${groupId} --item ${present.join(',')} --execute   (removes them again; a later add gets a new plan id)` : null;
            }
            if (action === 'item-rate') return before?.old ? `xhs direct-plan --action item-rate --group-id ${groupId} --item ${before.old.map((o) => `${o.itemId}:${percentOf(o.rateBp)}`).join(',')} --execute   (the old commissions)` : null;
            return before?.old ? `xhs direct-plan --action item-add --group-id ${groupId} --item ${before.old.map((o) => `${o.itemId}:${percentOf(o.rateBp)}`).join(',')} --execute   (adds them again with the old commissions; they get new plan ids, and a coupon or selling point they had is not restored)` : null;
        },
        recheck: () => recheckGroup(groupId),
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const follow = taskFollower(read, ctx);
            return {
                readBefore: async (tg) => {
                    const r = await readEditable(read, groupId);
                    if (r.conflict) return r;
                    const live = r.plans.filter((p) => p.status !== STATUS_DELETED);
                    const byItem = new Map(live.map((p) => [p.itemId, p]));
                    if (action === 'item-add') {
                        const present = ids.filter((id) => byItem.has(id));
                        if (present.length) return { conflict: `商品已被添加在当前计划中: ${present.join(', ')} (use --action item-rate to change a commission)` };
                        if (r.group.buyerIds === null) return { conflict: 'the group read did not report its buyers: the picker\'s verdict needs them' };
                        const buyerProblem = await buyerListProblem(read, r.group);
                        if (buyerProblem) return { conflict: buyerProblem };
                        const rule = await commissionMinimum(read);
                        const low = belowMinimum(items, rule.min);
                        if (low.length) return { conflict: `最低佣金率不得低于${rule.min}%: ${low.map((i) => `${i.itemId} is ${i.rate}%`).join(', ')}` };
                        const fit = await eligibility(read, { items, buyerIds: r.group.buyerIds, startMs: r.group.startTime, endMs: r.group.endTime, groupId });
                        if (fit.problems.length) return { conflict: `not selectable: ${fit.problems.join('; ')}` };
                        return { group: r.group, plans: live, warnings: [...fit.warnings, ...(rule.note ? [rule.note] : [])] };
                    }
                    const missing = ids.filter((id) => !byItem.has(id));
                    if (missing.length) return { conflict: `not in the plan group (or already removed): ${missing.join(', ')}` };
                    const old = ids.map((id) => byItem.get(id));
                    if (action === 'item-remove') {
                        const locked = old.filter(itemLocked);
                        if (locked.length) return { conflict: `锁价锁库存的商品不支持从计划内删除: ${locked.map((p) => p.itemId).join(', ')}` };
                    } else {
                        const rule = await commissionMinimum(read);
                        const low = belowMinimum(items, rule.min);
                        if (low.length) return { conflict: `最低佣金率不得低于${rule.min}%: ${low.map((i) => `${i.itemId} is ${i.rate}%`).join(', ')}` };
                        if (old.every((p, i) => p.rateBp === rateToBasisPoints(items[i].rate))) return { atDesired: true, group: r.group, plans: live, old };
                    }
                    // the request needs the plan ids: now it is built (the preview showed null for them)
                    tg.request = req(site, DIRECT_PATHS.itemsUpdate, {
                        body: action === 'item-rate'
                            ? itemsRateBody({ groupId, rows: items.map((i, n) => ({ rate: i.rate, planId: old[n].planId, itemId: i.itemId })) })
                            : itemsRemoveBody({ groupId, rows: old.map((p) => ({ planId: p.planId, itemId: p.itemId })) }),
                    });
                    return { group: r.group, plans: live, old: old.map((p) => ({ itemId: p.itemId, percentRate: p.percentRate, rateBp: p.rateBp })) };
                },
                atDesired: (tg, before) => Boolean(before.atDesired),
                conflict: (tg, before) => before.conflict ?? null,
                failure: (tg, answer) => ({ ...promptFailure(answer), recheck: recheckGroup(groupId) }),
                readAfter: async (tg, answer, before) => {
                    const { verdict, info } = await follow(answer, tg);
                    const notes = [...verdict.notes];
                    const header = await readHeader(read, groupId);
                    if (!header.found) {
                        notes.push('the group read answered no group after the task');
                        if (verdict.refused) notes.push(`the platform reported a refusal (${verdict.refused}); with the group unreadable it is not known whether anything changed`);
                        return { id: groupId, observed: {}, notes, info };
                    }
                    const plans = await readAllPlans(read, groupId);
                    const rowProblems = plans.flatMap((p) => p.problems);
                    if (rowProblems.length) notes.push(`a row of the plan list contradicts itself: ${rowProblems.join('; ')}`);
                    const observed = observedState({ group: header.group, plans, wantItems: ids });
                    // a "no" is a failure only if the plan reads back as it was; if everything asked reads back the plan says so (OBSERVED_DESIRED_STATE); if only part of it changed, the way back must stay
                    let refused = verdict.refused;
                    if (refused && !holdsAll(tg, observed) && !sameState(observed, observedState({ group: before.group, plans: before.plans, wantItems: ids }))) {
                        notes.push(`the platform reported a refusal (${refused}), yet the plan's items read back changed: it is not called a failure — the undo command puts them back`);
                        refused = null;
                    }
                    return { id: groupId, observed, notes, ...(refused ? { refused } : {}), info: { ...info, group: summaryOf(header.group, plans) } };
                },
                report: (tg, before, after) => ({
                    ...(before.warnings?.length ? { warnings: before.warnings } : {}),
                    ...(before.old ? { before: Object.fromEntries(before.old.map((o) => [o.itemId, `${percentOf(o.rateBp)}%`])) } : {}),
                    ...(after.info?.group ? { group: after.info.group } : {}),
                }),
            };
        },
    };
}

/** Beijing time text of epoch seconds. */
const tsText = (ts) => windowText(ts * 1000);

function planCoupon(opts, ctx, site, nowMs) {
    const groupId = groupIdOf(opts);
    const items = parseItemSpecs(listOption(opts.item), { withRate: false, max: 1 });
    const itemId = items[0].itemId;
    const grad = checkGrad(yuanToFen(opts.threshold, 'threshold'), yuanToFen(opts.discount, 'discount'));
    const couponName = checkCouponText(opts['coupon-name'], 'coupon-name', '券面名称');
    const name = checkCouponText(opts.name, 'name', '活动名称');
    const win = parseCouponWindow({ from: opts.from, to: opts.to }, nowMs);
    const bodyWith = (planId) => couponBody({ itemId, planId, couponName, name, startTs: win.startTs, endTs: win.endTs, ...grad });
    const target = {
        kind: 'direct-plan-coupon', id: itemId, request: req(site, DIRECT_PATHS.coupons, { body: bodyWith(null) }),
        requested: requestedCoupon({ couponName, startTs: win.startTs, endTs: win.endTs, ...grad }),
        // what the row's coupon does not carry: the 活动名, the channels, the use window and the amount limits
        unverifiable: ['name', 'channel', 'use_time_config', 'amount_config', 'seller_member_ship_levels'],
    };

    /** The group and the item's row, read, and judged: the same function serves --execute and --read-current. */
    const gather = async (read) => {
        const header = await readHeader(read, groupId);
        if (!header.found) return { conflict: 'the platform has no plan group of this id' };
        const stale = editConflict(header.group);
        if (stale) return { conflict: stale };
        const { rows, raws } = await readAllPlansRaw(read, groupId);
        const i = rows.findIndex((p) => p.status !== STATUS_DELETED && p.itemId === itemId);
        if (i < 0) return { conflict: `not in the plan group (or removed): ${itemId} — add it first (--action item-add)` };
        const row = rows[i];
        const raw = raws[i];
        const coupons = readRowCoupons(raw);
        const price = rowPriceFen(raw);
        const priceInfo = {
            priceYuan: price.min === null ? null : price.min === price.max ? fenText(price.min) : `${fenText(price.min)}~${fenText(price.max)}`,
            afterCouponYuan: price.min === null ? null : price.min === price.max ? fenText(price.min - grad.discount) : `${fenText(price.min - grad.discount)}~${fenText(price.max - grad.discount)}`,
        };
        const warnings = [];
        if (price.min === null) warnings.push('the row carries no price (item_info.price_min): the threshold could not be compared with it');
        else if (price.min !== price.max) warnings.push(`the item has several prices (${priceInfo.priceYuan} 元): a threshold of ${fenText(grad.threshold)} 元 is not met by every SKU alone`);
        else if (price.min !== grad.threshold) warnings.push(`门槛 ${fenText(grad.threshold)} 元 is not the item's price ${fenText(price.min)} 元${price.min < grad.threshold ? ': one item alone does not reach the threshold' : ''}`);
        if (coupons.length) {
            return { conflict: `the item already has ${coupons.length} exclusive coupon(s) (${coupons.map((c) => `满${fenText(c.threshold)}减${fenText(c.discount)} ${c.couponName ?? ''}`.trim()).join('; ')}): no second one is made`, coupons, priceInfo };
        }
        return { planId: row.planId, coupons, priceInfo, warnings };
    };

    const header = {
        object: 'direct-plan', action: 'coupon', groupId, itemId,
        coupon: { couponName, name, thresholdYuan: fenText(grad.threshold), discountYuan: fenText(grad.discount), from: tsText(win.startTs), to: tsText(win.endTs), channels: '直播 + 笔记 (57)', amounts: 'unlimited' },
        reach: 'MONEY and buyer-visible: the designated buyer\'s audience can claim it and the discount is paid by the merchant on every order that uses it; no call of this tool ends a coupon',
    };
    const preview = { previewNote: 'nothing was read or sent; distribution_plan_id is null until the group is read — --read-current reads it (read only) with the item\'s price; --execute reads it, sends ONE batch-create-coupons and reads the coupon back' };
    return {
        targets: [target], header, gather, bodyWith,
        announce: 'the group and its items read, ONE batch-create-coupons, the item\'s coupon read back',
        previewNote: preview.previewNote,
        undo: () => null,
        recheck: () => recheckGroup(groupId),
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                if (g.conflict) return g;
                tg.request = req(site, DIRECT_PATHS.coupons, { body: bodyWith(g.planId) });
                return g;
            },
            atDesired: () => false,
            conflict: (tg, before) => before.conflict ?? null,
            failure: (tg, answer) => ({ ...promptFailure(answer), recheck: recheckGroup(groupId) }),
            readAfter: async () => {
                const { rows, raws } = await readAllPlansRaw(read, groupId);
                const raw = raws[rows.findIndex((p) => p.status !== STATUS_DELETED && p.itemId === itemId)];
                if (!raw) return { id: itemId, observed: {}, notes: ['the item\'s row was not found in the group after the send'] };
                const coupons = readRowCoupons(raw);
                const observed = observedCoupon(coupons);
                const c = coupons[0];
                return {
                    id: itemId, observed,
                    info: { couponsRead: coupons.map((x) => ({ templateId: x.templateId, couponName: x.couponName, text: `满${fenText(x.threshold)}减${fenText(x.discount)}`, from: tsText(x.claimStartTs), to: tsText(x.claimEndTs) })) },
                    ...(c ? { notes: [`amounts read back: 满${fenText(c.threshold)}减${fenText(c.discount)} (asked 满${fenText(grad.threshold)}减${fenText(grad.discount)}): ${c.threshold === grad.threshold && c.discount === grad.discount ? 'the same' : 'DIFFERENT'}`] } : {}),
                };
            },
            report: (tg, before, after) => ({
                ...(before.priceInfo ? { price: before.priceInfo } : {}), ...(before.warnings?.length ? { warnings: before.warnings } : {}),
                ...(after.info?.couponsRead ? { couponsRead: after.info.couponsRead } : {}),
            }),
        }),
    };
}

/** The group's item list, every page: the rows as read and their raw form (the coupons and the price are on the raw rows), each row of the group asked for. */
async function readAllPlansRaw(read, groupId) {
    const rows = [];
    const raws = [];
    for (let page = 1; page <= 5; page += 1) {
        const l = readPlanList((await read(DIRECT_PATHS.planList, { body: planListBody({ groupId, page }) })).data);
        if (l.rows.some((r) => r.groupId !== groupId)) throw new XhsError('SCHEMA_MISMATCH', `a row of the item list answered another group than the one asked for (${groupId})`, { hint: 'Nothing was sent.' });
        rows.push(...l.rows);
        raws.push(...l.rawRows);
        if (rows.length >= l.total || l.rawRows.length === 0) {
            if (rows.length !== l.total) throw new XhsError('SCHEMA_MISMATCH', `the item list of the group answered ${rows.length} row(s) for a total of ${l.total}; nothing is judged on part of a list`, { hint: 'Nothing was sent.' });
            return { rows, raws };
        }
    }
    throw new XhsError('SCHEMA_MISMATCH', 'the item list of the group did not end within 5 pages', { hint: 'Nothing was sent.' });
}

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(ACTION_OPTIONS, action)) throw usageError('--action must be one of create, update, stop, delete, item-add, item-rate, item-remove, coupon');
    for (const name of ALL_OPTIONS) {
        if (opts[name] !== undefined && !ACTION_OPTIONS[action].includes(name)) throw usageError(`--${name} does not belong to --action ${action} (it takes ${ACTION_OPTIONS[action].map((n) => `--${n}`).join(', ')}); it would not be sent`);
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowMs = (ctx.now ? ctx.now() : new Date()).getTime();
    const plan = action === 'create' ? planCreate(opts, ctx, site, nowMs)
        : action === 'update' ? planUpdate(opts, ctx, site, nowMs)
            : action === 'coupon' ? planCoupon(opts, ctx, site, nowMs)
            : action === 'stop' || action === 'delete' ? planState(action, opts, ctx, site)
                : planItems(action, opts, ctx, site);
    let previewNote = plan.previewNote;
    if (action === 'coupon' && opts['read-current']) {
        if (opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the group first anyway');
        ctx.note('[READ] --read-current: reading the plan group, its items, the item\'s price and coupons (read only); nothing is sent');
        // the page transport only (writes: true): a command that can write is never sent over direct HTTP, not even to look
        const g = await withDirectReader(opts, ctx, plan.gather);
        if (g.priceInfo) plan.header.price = g.priceInfo;
        if (g.warnings?.length) plan.header.warnings = g.warnings;
        if (g.coupons?.length) plan.header.existingCoupons = g.coupons.map((c) => ({ templateId: c.templateId, couponName: c.couponName, text: `满${fenText(c.threshold)}减${fenText(c.discount)}` }));
        plan.header.executeWould = g.conflict ? { outcome: 'STATE_CONFLICT', why: g.conflict } : { outcome: 'SEND' };
        if (!g.conflict) plan.targets[0].request = req(site, DIRECT_PATHS.coupons, { body: plan.bodyWith(g.planId) });
        previewNote = 'the group was read (read only); nothing was sent — this is what --execute would do if the group is still as it was read';
    }
    return runWriteCommand(opts, ctx, {
        site, write: DIRECT_WRITES[action], app: DIRECT_APP, targets: plan.targets, header: plan.header, announce: plan.announce, previewNote,
        undo: plan.undo, recheck: plan.recheck, settle: plan.settle ?? { attempts: 3, delayMs: 2000 }, hooks: plan.hooks,
    });
}


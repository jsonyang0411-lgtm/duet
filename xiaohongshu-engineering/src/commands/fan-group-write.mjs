// `fan-group-write`: change ONE thing of the 购物粉丝团 (src/ark/fan-group-write.mjs): create / edit / end a 早鸟购 or a 专属折扣, create / end a 粉丝团券 (入团券 · 升级券 · 专享券), switch a
// coupon's 自动续期 / 到期提醒, rename the group and its levels, switch an intimacy task.
//
// Write; what each reaches is in the action list below — fan-visible prices and purchase limits, coupons the seller bears when a fan uses them, the names fans see, how fans earn levels.
// Preview unless --execute: the exact body (nothing read, nothing sent). With --execute the page's own reads come first — whether the platform offers the feature and the group is
// opened, the page's lists (levels, activities, coupons, tasks), each item against the page's own picker — any problem the page would refuse for → STATE_CONFLICT with nothing sent;
// then ONE POST, never retried, then the object is read back: a field that is not read back at the value asked is reported, and a `data.result.success: false` of the platform is
// the platform's "no" — the object is read back all the same (a failure row is not proof that nothing changed).
//
// A platform answer that asks for a second confirmation is the platform's "no": this tool never presses "continue" (no such flag exists in any of these bodies).
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { usageError } from '../errors.mjs';
import { beijingText } from '../ark/operation-plan-write.mjs';
import {
    ABILITY, BENEFIT_LABEL, BENEFIT_TYPE, BENEFIT_UNVERIFIABLE, EARLYBIRD_ITEMS_MAX, EARLYBIRD_NAME_MAX, FANS_APP, FANS_PATHS, ITEMS_PER_RUN, RULE_LABEL, RULE_TYPE, STATUS, STATUS_LABEL,
    abilityBody, abilityFromOptions, benefitBody, benefitCreateProblem, benefitEndBody, benefitObserved, benefitRequested, couponExposure, couponFromOptions, discountBody, discountFromOptions,
    discountObserved, discountRequested, duplicateBenefitProblems, duplicateRuleProblems, earlybirdBody, earlybirdFromOptions, earlybirdObserved, earlybirdRequested,
    beforeToday, earlybirdUpsertProblem, endBody, itemDiff, joiningOverlapProblems, judgeAbility, judgeBenefitEnd, judgeEdit, judgeEnd, judgeItem, judgeRename, judgeTask, newBenefitRow, renameBody,
    renameFromOptions, renamedTiers, taskBody, taskFromOptions, tierProblems,
} from '../ark/fan-group-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import {
    readBenefits, readDisplayGate, readExclusiveItemIds, readGroupState, readRule, readRules, readTasks, readTiers, scanPicker,
} from './fan-group-reads.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['fans.earlybird.upsert', 'fans.earlybird.invalid', 'fans.benefit.create', 'fans.benefit.invalid', 'fans.benefit.ability', 'fans.tier.rename', 'fans.task.set']);
const [W_UPSERT, W_INVALID, W_BENEFIT_CREATE, W_BENEFIT_INVALID, W_ABILITY, W_RENAME, W_TASK] = WRITE_IDS;

const ACTIONS = Object.freeze({
    'earlybird-create': { write: W_UPSERT, allow: ['name', 'from', 'to', 'level', 'item-id'] },
    'earlybird-edit': { write: W_UPSERT, allow: ['rule-id', 'item-id'] },
    'discount-create': { write: W_UPSERT, allow: ['name', 'from', 'to', 'scope', 'item-id', 'tier', 'cap-yuan', 'cap-pieces'] },
    'discount-edit': { write: W_UPSERT, allow: ['rule-id', 'name', 'from', 'to', 'item-id', 'tier', 'cap-yuan', 'cap-pieces', 'no-cap'] },
    'activity-end': { write: W_INVALID, allow: ['rule-id', 'kind'] },
    'coupon-create': { write: W_BENEFIT_CREATE, allow: ['type', 'name', 'from', 'to', 'days', 'threshold', 'discount', 'stock', 'use-days', 'use-same-as-claim', 'level', 'level-from', 'level-to', 'auto-renew', 'no-notify', 'open-group'] },
    'coupon-end': { write: W_BENEFIT_INVALID, allow: ['rule-id'] },
    'coupon-ability': { write: W_ABILITY, allow: ['rule-id', 'ability', 'state'] },
    rename: { write: W_RENAME, allow: ['group-name', 'tier-name'] },
    task: { write: W_TASK, allow: ['task-id', 'state'] },
});
const DOMAIN_OPTIONS = [...new Set(Object.values(ACTIONS).flatMap((a) => a.allow))];

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    action: { type: 'string' }, name: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, level: { type: 'string' }, 'item-id': { type: 'list' }, 'rule-id': { type: 'string' },
    scope: { type: 'string' }, tier: { type: 'list' }, 'cap-yuan': { type: 'string' }, 'cap-pieces': { type: 'string' }, 'no-cap': { type: 'boolean' }, kind: { type: 'string' },
    type: { type: 'string' }, threshold: { type: 'string' }, discount: { type: 'string' }, stock: { type: 'string' }, days: { type: 'string' }, 'use-days': { type: 'string' },
    'use-same-as-claim': { type: 'boolean' }, 'level-from': { type: 'string' }, 'level-to': { type: 'string' }, 'auto-renew': { type: 'boolean' }, 'no-notify': { type: 'boolean' },
    'open-group': { type: 'boolean' }, ability: { type: 'string' }, state: { type: 'string' }, 'group-name': { type: 'string' }, 'tier-name': { type: 'list' }, 'task-id': { type: 'string' },
    execute: { type: 'boolean' },
};

export const help = `xhs fan-group-write — change ONE thing of the 购物粉丝团 (preview unless --execute)

  --action <a>        ${Object.keys(ACTIONS).join(' | ')} (required; "xhs fan-group-items" shows the ids)

  earlybird-create    让所选商品在活动期内只有达到等级的粉丝团成员能买 (fan-visible purchase limit)
      --name <≤${EARLYBIRD_NAME_MAX}字> --from <time|now> --to <time> [--level <n>, default 1 = 全部等级] --item-id <id> (1 – ${EARLYBIRD_ITEMS_MAX}, repeatable)
  earlybird-edit      the goods of a 待开始 早鸟购 (the page disables its name, time and level when editing)
      --rule-id <id> --item-id <id> (the new list, 1 – ${EARLYBIRD_ITEMS_MAX})
  discount-create     让所选等级的成员享 8.6 – 9.9 折 (a price cut the seller bears)
      --name <≤30字> --from <time|now> --to <time> --tier <from>-<to>:<折> (1 – 5, repeatable, like 6-10:9.8; levels LV1 – LV20, no overlap)
      [--scope all|items, default all] [--item-id <id> … (≤ ${ITEMS_PER_RUN}, with --scope items)] [--cap-yuan <n> | --cap-pieces <n>: the most a fan can save]
  discount-edit       a 待开始 专属折扣 (the page disables the scope when editing): only what is given changes
      --rule-id <id> [--name] [--from] [--to] [--tier … (replaces all tiers)] [--item-id … (replaces the items)] [--cap-yuan | --cap-pieces | --no-cap]
  activity-end        end a 早鸟购 or a 专属折扣 (待开始 or 进行中): effective at once, cannot be undone
      --rule-id <id> --kind earlybird|discount
  coupon-create       a 粉丝团券: the seller bears the face value (stock × face value; unlimited stock has no ceiling)
      --type joining|upgrade|exclusive --name <≤50字> --from <time|now> (--to <time> | --days <n>) --discount <元, whole> [--threshold <元>, 0 = 无门槛]
      --stock <n|unlimited> (asked for) (--use-days <n ≤ 730> | --use-same-as-claim) [--level <n> (upgrade)] [--level-from <n> --level-to <n> (exclusive)]
      [--auto-renew: off by default; the platform then re-creates an identical coupon whenever one nears its end; needs a window of 30 days+] [--no-notify]
      [--open-group: for the FIRST 入团券, which opens the shopping fan group]
  coupon-end          end a 生效中 coupon: fans cannot claim it any more
      --rule-id <id>
  coupon-ability      switch a coupon's 自动续期 or 到期提醒
      --rule-id <id> --ability auto-renew|expiry-notice --state on|off
  rename              the group's name and level names (about "30 天内可修改 N 次": each save uses one)
      [--group-name <2 – 5字>] [--tier-name <tier>:<2 – 4字>, repeatable]
  task                switch an intimacy task on / off (changes how fans earn levels)
      --task-id <n> --state on|off
  --execute           read the page's gates and lists, send ONE request, read the object back
${WRITE_PAGE_HELP}
Times are Beijing "YYYY-MM-DD HH:mm:ss" ("now" allowed for --from of a 专属折扣 and a coupon). Money: 元 in the options, 分 on the wire (×100); discounts 折 (×10 on the wire); stock 张 (-1 =
unlimited). Items are checked against the page's own picker (the platform offers only items that passed the audit, are off the shelf and not blacklisted). Not built: creating the
fan chat group (no delete call exists), 限时满返 (the merchant shares the cost of every redeemed red packet), switching the fan group (switch_type is a read here only). One thing per
run. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const sortedIds = (a) => [...a].sort();
const post = (site, path, body) => req(site, path, { method: 'POST', body });
/** The platform's own "no" inside an ok answer (data.result.success false): the words, or null. */
const resultRefusal = (data) => {
    const r = data && typeof data === 'object' ? data.result : null;
    if (r && typeof r === 'object' && r.success === false) return String(r.message || 'result.success is false');
    return null;
};

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(ACTIONS, action)) throw usageError(`--action must be one of ${Object.keys(ACTIONS).join(', ')}`);
    const given = DOMAIN_OPTIONS.filter((k) => opts[k] !== undefined && !(Array.isArray(opts[k]) && opts[k].length === 0));
    const stray = given.filter((k) => !ACTIONS[action].allow.includes(k));
    if (stray.length) throw usageError(`${action} does not take ${stray.map((k) => `--${k}`).join(', ')} (it takes ${ACTIONS[action].allow.map((k) => `--${k}`).join(', ')})`);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowTs = Math.floor((ctx.now ? ctx.now() : new Date()).getTime() / 1000);
    const handler = {
        'earlybird-create': earlybirdCreate, 'earlybird-edit': earlybirdEdit, 'discount-create': discountCreate, 'discount-edit': discountEdit, 'activity-end': activityEnd,
        'coupon-create': couponCreate, 'coupon-end': couponEnd, 'coupon-ability': couponAbility, rename, task,
    }[action];
    return handler(opts, ctx, { site, nowTs });
}

/** The shared envelope of every action: one target, one write id, the page's app, the settle that waits for the lists. */
function exec(opts, ctx, { site, write, header, target, announce, previewNote, undo, recheck, hooks }) {
    return runWriteCommand(opts, ctx, {
        site, write, app: FANS_APP, targets: [target], header, announce, previewNote, undo, recheck, settle: { attempts: 3, delayMs: 2000 },
        hooks: (h) => ({ refusal: (tg, answer) => resultRefusal(answer.data), ...hooks(h) }),
    });
}

const conflictOf = (problems) => (problems.length ? problems.join('；') : null);

// ── 早鸟购 ──

async function earlybirdCreate(opts, ctx, { site, nowTs }) {
    const want = earlybirdFromOptions({ name: opts.name, from: opts.from, to: opts.to, level: opts.level, itemIds: opts['item-id'], ruleId: opts['rule-id'] }, { nowTs });
    const body = earlybirdBody(want);
    const refused = earlybirdUpsertProblem(body);
    if (refused) throw usageError(`the body the page would send for these options is not one the write registry accepts: ${refused}`);
    const target = { kind: 'earlybird', id: null, request: post(site, FANS_PATHS.earlybirdUpsert, body), requested: { ...earlybirdRequested(want), open: true }, unverifiable: [] };
    return exec(opts, ctx, {
        site, write: W_UPSERT, target,
        header: {
            object: 'earlybird', action: 'create', name: want.name, window: { from: beijingText(want.startTs * 1000), to: beijingText(want.endTs * 1000), zone: 'Asia/Shanghai' }, level: want.level,
            itemIds: want.itemIds,
            reaches: 'fans: while it runs, the chosen items are bought by members of the level and above only (结束后早鸟购商品将恢复为所有人可购买); no direct charge, a purchase limit the seller sets',
            warnings: ['fan-visible: the items are not buyable by everyone during the window', 'ending it takes effect at once and cannot be undone (a new one is a new activity)'],
            fixedByPage: ['role_type: SELLER', 'rule_type: EARLY_BIRD_ACTIVITY', 'from_level = to_level (the level number as text)', 'benefit_config: the item ids as JSON text'],
        },
        announce: 'the early-bird display check, the group levels, the early-bird list, each item against the page\'s picker, ONE POST earlybird/upsert, the list read again',
        previewNote: 'nothing was read or sent; --execute reads the page\'s gates and checks every item against the page\'s own picker first',
        undo: (tg, after) => (after?.id ? `xhs fan-group-write --action activity-end --kind earlybird --rule-id ${after.id} --execute` : null),
        recheck: () => 'xhs fan-group-items --view earlybird   — read before sending anything again: a second send makes a second activity',
        hooks: ({ read }) => ({
            readBefore: async () => {
                const problems = [];
                const gate = await readDisplayGate(read, RULE_TYPE.earlybird);
                if (!gate.canDisplay) problems.push(`the page offers no 早鸟购 to this shop: ${gate.message || '功能建设中'}`);
                const tiers = await readTiers(read);
                if (!tiers.tiers.some((x) => x.tier === want.level)) problems.push(`level ${want.level} is not one of the group's levels (${tiers.tiers.map((x) => x.tier).join(', ') || 'none'})`);
                const rules = await readRules(read, RULE_TYPE.earlybird);
                problems.push(...duplicateRuleProblems(rules, { startTs: want.startTs, endTs: want.endTs }));
                const scan = await scanPicker(read, 'earlybird', want.itemIds);
                for (const id of want.itemIds) {
                    const j = judgeItem({ itemId: id, scan, kind: 'earlybird' });
                    if (j.problem) problems.push(j.problem);
                }
                return { rules, conflict: conflictOf(problems) };
            },
            atDesired: () => false,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer, before) => {
                const known = new Set(before.rules.map((r) => r.id));
                const fresh = (await readRules(read, RULE_TYPE.earlybird)).filter((r) => !known.has(r.id) && r.name === want.name);
                if (fresh.length !== 1) {
                    return { id: null, observed: {}, notes: [fresh.length > 1 ? `${fresh.length} new activities carry this name: which one this run made cannot be told` : 'the new activity is not in the list yet (the list may lag the write): read it before sending anything again'] };
                }
                const row = fresh[0];
                return { id: row.id, observed: { ...earlybirdObserved(row), ...(row.status ? { open: row.status !== STATUS.INVALID } : {}) }, info: { status: row.status ?? null }, notes: [] };
            },
            report: (tg, before, after) => ({ ...(after?.id ? { ruleId: after.id } : {}) }),
        }),
    });
}

async function earlybirdEdit(opts, ctx, { site, nowTs }) {
    const want = earlybirdFromOptions({ ruleId: opts['rule-id'], itemIds: opts['item-id'] }, { nowTs, edit: true });
    const unchanged = '<read at --execute: as the platform has it now>';
    const target = {
        kind: 'earlybird', id: want.ruleId,
        request: post(site, FANS_PATHS.earlybirdUpsert, {
            benefit_name: unchanged, role_type: 'SELLER', claim_start_ts_second: unchanged, claim_end_ts_second: unchanged, from_level: unchanged, to_level: unchanged,
            rule_type: RULE_TYPE.earlybird, benefit_config: JSON.stringify(want.itemIds), benefit_rule_id: want.ruleId,
        }),
        requested: {}, unverifiable: [],
    };
    return exec(opts, ctx, {
        site, write: W_UPSERT, target,
        header: {
            object: 'earlybird', action: 'edit', ruleId: want.ruleId, itemIds: want.itemIds,
            reaches: 'fans: the items of a not-yet-started activity change (the page\'s edit form changes the goods only; name, time and level are disabled there)',
            warnings: ['the activity\'s name, time and level are sent back as the platform has them now (the page sends the whole form)'],
        },
        announce: 'the early-bird display check, the activity, each added item against the page\'s picker, ONE POST earlybird/upsert, the activity read again',
        previewNote: 'nothing was read or sent; --execute reads the activity and sends its name, time and level back as they are',
        undo: (tg, after, before) => (before?.row?.itemIds ? `xhs fan-group-write --action earlybird-edit --rule-id ${want.ruleId} ${before.row.itemIds.map((i) => `--item-id ${i}`).join(' ')} --execute   (only while it has not started)` : null),
        recheck: () => `xhs fan-group-items --view earlybird   (the activity ${want.ruleId}) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const problems = [];
                const gate = await readDisplayGate(read, RULE_TYPE.earlybird);
                if (!gate.canDisplay) problems.push(`the page offers no 早鸟购 to this shop: ${gate.message || '功能建设中'}`);
                const row = await readRule(read, RULE_TYPE.earlybird, want.ruleId);
                const judged = judgeEdit(row);
                if (judged.conflict) problems.push(judged.conflict);
                for (const k of ['name', 'startTs', 'endTs']) if (row[k] === undefined) problems.push(`the activity row carries no ${k}: the page's whole form cannot be rebuilt`);
                const level = Number(row.fromLevel ?? row.toLevel ?? 1);
                if (!Number.isSafeInteger(level) || level < 1) problems.push('the activity row\'s level is not a level number');
                if (row.itemIds === undefined) problems.push('the activity row carries no items (benefitConfig): the change cannot be told');
                if (problems.length) return { row, conflict: conflictOf(problems), same: false };
                const diff = itemDiff(row.itemIds, want.itemIds);
                if (diff.added.length === 0 && diff.removed.length === 0) return { row, conflict: null, same: true };
                if (diff.added.length) {
                    const scan = await scanPicker(read, 'earlybird', diff.added);
                    for (const id of diff.added) {
                        const j = judgeItem({ itemId: id, scan, kind: 'earlybird' });
                        if (j.problem) problems.push(j.problem);
                    }
                }
                if (problems.length) return { row, conflict: conflictOf(problems), same: false };
                const sent = earlybirdBody({ name: row.name, startTs: row.startTs, endTs: row.endTs, level, itemIds: want.itemIds, ruleId: want.ruleId });
                const refused = earlybirdUpsertProblem(sent);
                if (refused) return { row, conflict: `the body rebuilt from the platform's row is not one the registry accepts: ${refused}`, same: false };
                tg.request = post(site, FANS_PATHS.earlybirdUpsert, sent);
                tg.requested = { name: row.name, startTs: row.startTs, endTs: row.endTs, fromLevel: String(level), toLevel: String(level), itemIds: sortedIds(want.itemIds) };
                return { row, conflict: null, same: false, diff };
            },
            atDesired: (tg, before) => before.same,
            conflict: (tg, before) => before.conflict,
            readAfter: async () => {
                const row = await readRule(read, RULE_TYPE.earlybird, want.ruleId);
                return { id: want.ruleId, observed: earlybirdObserved(row), notes: [] };
            },
            report: (tg, before) => (before.diff ? { items: { added: before.diff.added, removed: before.diff.removed } } : null),
        }),
    });
}

// ── 专属折扣 ──

function discountFields(o) {
    return {
        name: o.name, from: o.from, to: o.to, scope: o.scope, itemIds: o['item-id'], tier: o.tier, capYuan: o['cap-yuan'], capPieces: o['cap-pieces'], noCap: o['no-cap'] === true, ruleId: o['rule-id'],
    };
}

async function discountCreate(opts, ctx, { site, nowTs }) {
    const want = discountFromOptions(discountFields(opts), { nowTs });
    const body = discountBody(want);
    const refused = earlybirdUpsertProblem(body);
    if (refused) throw usageError(`the body the page would send for these options is not one the write registry accepts: ${refused}`);
    const target = { kind: 'discount', id: null, request: post(site, FANS_PATHS.earlybirdUpsert, body), requested: { ...discountRequested(want), open: true }, unverifiable: [] };
    return exec(opts, ctx, {
        site, write: W_UPSERT, target,
        header: {
            object: 'discount', action: 'create', name: want.name, window: { from: beijingText(want.startTs * 1000), to: beijingText(want.endTs * 1000), zone: 'Asia/Shanghai' }, scope: want.scope,
            ...(want.scope === 'items' ? { itemIds: want.itemIds } : {}),
            tiers: want.tiers.map((t) => ({ levels: `LV${t.fromLevel} – LV${t.toLevel}`, discountZhe: t.discount })),
            cap: want.protection ? (want.protection.type === 'amount' ? { yuanPerFan: want.protection.limit } : { piecesPerFan: want.protection.limit }) : 'none',
            reaches: 'fans of those levels pay the discounted price (折) on the whole shop or the chosen items while it runs — a price cut the seller bears, with no ceiling when no per-fan cap is set',
            warnings: ['fan-visible price change', 'ending it takes effect at once and cannot be undone'],
            units: { discount: '折 (×10 on the wire)', cap: '元 (×100 on the wire) or 件', time: 'Beijing time in the options, Unix seconds on the wire' },
        },
        announce: 'the 专属折扣 display check, the 专属折扣 list, each item against the page\'s picker, ONE POST earlybird/upsert, the list read again',
        previewNote: 'nothing was read or sent; --execute reads the page\'s gates and checks every item against the page\'s own picker first',
        undo: (tg, after) => (after?.id ? `xhs fan-group-write --action activity-end --kind discount --rule-id ${after.id} --execute` : null),
        recheck: () => 'xhs fan-group-items --view discount   — read before sending anything again: a second send makes a second activity',
        hooks: ({ read }) => ({
            readBefore: async () => {
                const problems = [];
                const gate = await readDisplayGate(read, RULE_TYPE.discount);
                if (!gate.canDisplay) problems.push(`the page offers no 专属折扣 to this shop: ${gate.message || '功能建设中'}`);
                const rules = await readRules(read, RULE_TYPE.discount);
                for (const r of rules) {
                    if (r.name === want.name && (r.status === STATUS.PENDING || r.status === STATUS.VALID)) problems.push(`a 专属折扣 of this name already exists and is ${STATUS_LABEL[r.status]} (${r.id}): creating again would make a second one`);
                }
                if (want.scope === 'items') {
                    const scan = await scanPicker(read, 'discount', want.itemIds);
                    for (const id of want.itemIds) {
                        const j = judgeItem({ itemId: id, scan, kind: 'discount' });
                        if (j.problem) problems.push(j.problem);
                    }
                }
                return { rules, conflict: conflictOf(problems) };
            },
            atDesired: () => false,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer, before) => {
                const known = new Set(before.rules.map((r) => r.id));
                const fresh = (await readRules(read, RULE_TYPE.discount)).filter((r) => !known.has(r.id) && r.name === want.name);
                if (fresh.length !== 1) {
                    return { id: null, observed: {}, notes: [fresh.length > 1 ? `${fresh.length} new activities carry this name: which one this run made cannot be told` : 'the new activity is not in the list yet (the list may lag the write): read it before sending anything again'] };
                }
                const row = fresh[0];
                const observed = { ...discountObserved(row), ...(row.status ? { open: row.status !== STATUS.INVALID } : {}) };
                if (want.scope === 'items') observed.itemIds = sortedIds(await readExclusiveItemIds(read, row.id));
                return { id: row.id, observed, info: { status: row.status ?? null }, notes: [] };
            },
            report: (tg, before, after) => ({ ...(after?.id ? { ruleId: after.id } : {}) }),
        }),
    });
}

/** What the page's edit form holds for a 专属折扣 row (1.0aca iP): the values its submit rebuilds the body from. */
function discountFormOf(row, itemIds) {
    return {
        name: row.name, startTs: row.startTs, endTs: row.endTs, scope: row.scope,
        itemIds: row.scope === 'items' ? itemIds : [],
        tiers: row.tiers.map((t) => ({ fromLevel: t.fromLevel, toLevel: t.toLevel, discount: t.benefit / 10 })),
        protection: row.protection ? { type: row.protection.type, limit: row.protection.type === 'amount' ? row.protection.value / 100 : row.protection.value } : null,
    };
}

async function discountEdit(opts, ctx, { site, nowTs }) {
    const want = discountFromOptions(discountFields(opts), { nowTs, edit: true });
    const changed = ['name', 'startTs', 'endTs', 'tiers', 'itemIds', 'protection'].filter((k) => want[k] !== undefined);
    if (changed.length === 0) throw usageError('nothing to change: give at least one of --name, --from, --to, --tier, --item-id, --cap-yuan, --cap-pieces, --no-cap');
    const target = {
        kind: 'discount', id: want.ruleId,
        request: post(site, FANS_PATHS.earlybirdUpsert, {
            benefit_rule_id: want.ruleId, role_type: 'SELLER', rule_type: RULE_TYPE.discount, '<the page saves the whole form>': '<read at --execute: the platform\'s row with the asked changes laid over it>',
        }),
        requested: {}, unverifiable: [],
    };
    return exec(opts, ctx, {
        site, write: W_UPSERT, target,
        header: {
            object: 'discount', action: 'edit', ruleId: want.ruleId, changes: changed,
            reaches: 'fans of the levels: the price cut of a not-yet-started 专属折扣 changes (the page edits only 待开始 ones and disables the scope on the edit form)',
            warnings: ['the page saves the whole form: everything not named here is sent back as the platform has it now, and a read-back that differs on a field nobody asked for is reported'],
        },
        announce: 'the 专属折扣 display check, the activity and its items, each added item against the page\'s picker, ONE POST earlybird/upsert, the activity read again',
        previewNote: 'nothing was read or sent; --execute reads the activity, lays the asked changes over it and sends the whole form as the page does',
        undo: () => null,       // the old values are in the row's `state.before`: an edit back is another edit (while it has not started)
        recheck: () => `xhs fan-group-items --view discount   (the activity ${want.ruleId}) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const problems = [];
                const gate = await readDisplayGate(read, RULE_TYPE.discount);
                if (!gate.canDisplay) problems.push(`the page offers no 专属折扣 to this shop: ${gate.message || '功能建设中'}`);
                const row = await readRule(read, RULE_TYPE.discount, want.ruleId);
                const judged = judgeEdit(row);
                if (judged.conflict) problems.push(judged.conflict);
                for (const k of ['name', 'startTs', 'endTs', 'scope', 'tiers']) if (row[k] === undefined) problems.push(`the activity row carries no ${k}: the page's whole form cannot be rebuilt`);
                if (problems.length) return { row, conflict: conflictOf(problems), same: false };
                const current = discountFormOf(row, row.scope === 'items' ? await readExclusiveItemIds(read, want.ruleId) : []);
                const next = {
                    ...current,
                    ...(want.name !== undefined ? { name: want.name } : {}), ...(want.startTs !== undefined ? { startTs: want.startTs } : {}), ...(want.endTs !== undefined ? { endTs: want.endTs } : {}),
                    ...(want.tiers !== undefined ? { tiers: want.tiers } : {}), ...(want.itemIds !== undefined ? { itemIds: want.itemIds } : {}),
                    ...(want.protection !== undefined ? { protection: want.protection } : {}),
                };
                if (want.itemIds !== undefined && current.scope !== 'items') problems.push('--item-id on a shop-wide 专属折扣: the scope is disabled on the edit form (a shop-wide discount has no items)');
                if (current.scope === 'items' && next.itemIds.length === 0) problems.push('请选择商品: a 指定商品 discount needs items');
                if (next.name.trim() === '' || [...next.name].length > 30) problems.push('the name must be 1 – 30 characters');
                if (!(next.endTs > next.startTs)) problems.push('活动结束时间必须晚于开始时间');
                if (want.startTs !== undefined && beforeToday(want.startTs, nowTs)) problems.push('the page disables the days before today');
                problems.push(...tierProblems(next.tiers));
                const added = want.itemIds !== undefined ? itemDiff(current.itemIds, want.itemIds).added : [];
                if (added.length) {
                    const scan = await scanPicker(read, 'discount', added);
                    for (const id of added) {
                        const j = judgeItem({ itemId: id, scan, kind: 'discount' });
                        if (j.problem) problems.push(j.problem);
                    }
                }
                if (problems.length) return { row, current, conflict: conflictOf(problems), same: false };
                const sentBody = discountBody({ ...next, ruleId: want.ruleId });
                const currentBody = discountBody({ ...current, ruleId: want.ruleId });
                if (JSON.stringify(sentBody) === JSON.stringify(currentBody)) return { row, current, conflict: null, same: true };
                const refused = earlybirdUpsertProblem(sentBody);
                if (refused) return { row, current, conflict: `the body rebuilt from the platform's row is not one the registry accepts: ${refused}`, same: false };
                tg.request = post(site, FANS_PATHS.earlybirdUpsert, sentBody);
                tg.requested = discountRequested(next);
                return { row, current, next, conflict: null, same: false };
            },
            atDesired: (tg, before) => before.same,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer, before) => {
                const row = await readRule(read, RULE_TYPE.discount, want.ruleId);
                const observed = discountObserved(row);
                if (before.next.scope === 'items') observed.itemIds = sortedIds(await readExclusiveItemIds(read, want.ruleId));
                return { id: want.ruleId, observed, notes: [] };
            },
            report: (tg, before) => ({ before: { name: before.current.name, from: beijingText(before.current.startTs * 1000), to: beijingText(before.current.endTs * 1000), scope: before.current.scope, tiers: before.current.tiers, cap: before.current.protection } }),
        }),
    });
}

// ── 结束 ──

async function activityEnd(opts, ctx, { site }) {
    const kind = String(opts.kind ?? '');
    if (!Object.hasOwn(RULE_TYPE, kind)) throw usageError('--kind must be earlybird or discount');
    const ruleType = RULE_TYPE[kind];
    const id = String(opts['rule-id'] ?? '').trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw usageError('--rule-id is required: the activity\'s id ("xhs fan-group-items --view earlybird|discount")');
    const body = endBody({ ruleId: id, ruleType });
    const target = { kind: `${kind}-end`, id, request: post(site, FANS_PATHS.earlybirdInvalid, body), requested: { status: STATUS.INVALID }, unverifiable: [] };
    return exec(opts, ctx, {
        site, write: W_INVALID, target,
        header: { object: kind, action: 'end', ruleId: id, ruleType, reaches: `fans: the ${RULE_LABEL[ruleType]} stops at once (结束后活动将立即失效且不可恢复)`, warnings: ['cannot be undone: a new activity is a new activity'] },
        announce: 'the activity read, ONE POST earlybird/invalid, the activity read again',
        undo: () => null,
        recheck: () => `xhs fan-group-items --view ${kind}   (the activity ${id}) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async () => {
                const row = await readRule(read, ruleType, id);
                return { row, judged: judgeEnd(row) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => {
                const row = await readRule(read, ruleType, id);
                return { id, observed: row.status ? { status: row.status } : {}, notes: [] };
            },
            report: (tg, before, after) => ({ status: { before: before.row.status ?? null, after: after?.observed?.status ?? null } }),
        }),
    });
}

// ── 粉丝团券 ──

async function couponCreate(opts, ctx, { site, nowTs }) {
    const want = couponFromOptions({
        type: opts.type, name: opts.name, from: opts.from, to: opts.to, days: opts.days, threshold: opts.threshold, discount: opts.discount, stock: opts.stock, useDays: opts['use-days'],
        useSameAsClaim: opts['use-same-as-claim'] === true, level: opts.level, levelFrom: opts['level-from'], levelTo: opts['level-to'], autoRenew: opts['auto-renew'] === true,
        noNotify: opts['no-notify'] === true,
    }, { nowTs });
    const body = benefitBody(want);
    const refused = benefitCreateProblem(body);
    if (refused) throw usageError(`the body the page would send for these options is not one the write registry accepts: ${refused}`);
    const exposure = couponExposure({ stock: want.stock, discount: want.discount });
    const target = {
        kind: 'benefit-create', id: null, request: post(site, FANS_PATHS.benefitCreate, body), requested: benefitRequested(want), unverifiable: BENEFIT_UNVERIFIABLE.map((u) => ({ ...u })),
    };
    return exec(opts, ctx, {
        site, write: W_BENEFIT_CREATE, target,
        header: {
            object: 'benefit', action: 'create', kind: BENEFIT_LABEL[want.type], name: want.name,
            claimWindow: { from: beijingText(want.startTs * 1000), to: beijingText(want.endTs * 1000), zone: 'Asia/Shanghai' },
            threshold: want.threshold === 0 ? '无门槛' : `满 ${want.threshold} 元`, faceValueYuan: want.discount,
            use: want.use.kind === 'days' ? `领取后 ${want.use.days} 天` : '和领取时间一致',
            ...(want.type === BENEFIT_TYPE.upgrade ? { level: want.level } : {}),
            ...(want.type === BENEFIT_TYPE.exclusive ? { levels: { from: want.levelFrom, to: want.levelTo } } : {}),
            exposure,
            autoRenew: want.autoRenew, autoNotify: want.autoNotify,
            warnings: [
                ...(exposure.unlimited ? ['unlimited stock: the exposure has no ceiling'] : []),
                ...(want.autoRenew ? ['自动续期 is on: the platform will create an identical coupon whenever this one nears its end — each is more exposure'] : []),
                ...(want.type === BENEFIT_TYPE.joining ? ['the FIRST 入团券 opens the shopping fan group (创建入团券即可开启购物粉丝团): --open-group says so'] : []),
                'live from the start of the claim window; the seller bears the face value when a fan uses the coupon',
            ],
            fixedByPage: ['max_receive_times: 1 (每人限领 1 张)', 'discount_type: 0', 'create_source: ARK'],
            units: { money: '元 in the options (whole yuan), 分 on the wire (×100)', stock: '张; -1 on the wire is unlimited', time: 'Beijing time in the options, Unix seconds on the wire' },
        },
        announce: 'the group state, the group levels, the coupon list, ONE POST v1/fans_group/benefit/create, the coupon list read again',
        previewNote: 'nothing was read or sent; --execute reads the page\'s gates (offered, opened, no same-name coupon, no overlapping 入团券) first',
        undo: (tg, after) => (after?.id && after?.info?.status === STATUS.VALID ? `xhs fan-group-write --action coupon-end --rule-id ${after.id} --execute` : null),
        recheck: () => `xhs fan-group-items --view coupons   (the coupon of this name) — read before sending anything again: a second send makes a second coupon`,
        hooks: ({ read }) => ({
            readBefore: async () => {
                const problems = [];
                const state = await readGroupState(read);
                if (!state.canDisplay) problems.push('the page offers no 购物粉丝团 to this shop (benefit/display: can_display is false)');
                if (state.canDisplay && !state.opened) {
                    if (want.type !== BENEFIT_TYPE.joining) problems.push('the shopping fan group is not opened yet: the first 入团券 opens it (创建入团券即可开启购物粉丝团) — create an 入团券 first');
                    else if (opts['open-group'] !== true) {
                        problems.push('this 入团券 would OPEN the shopping fan group (创建入团券即可开启购物粉丝团: the page asks 确认开启购物粉丝团吗? — if the shop used 互动粉丝团, its members are moved into the 购物团 and keep their intimacy): add --open-group to confirm that');
                    }
                }
                if (want.type !== BENEFIT_TYPE.joining && state.opened) {
                    const tiers = await readTiers(read);
                    const has = new Set(tiers.tiers.map((x) => x.tier));
                    const levels = want.type === BENEFIT_TYPE.upgrade ? [want.level] : [want.levelFrom, want.levelTo];
                    for (const l of levels) if (!has.has(l)) problems.push(`level ${l} is not one of the group's levels (${[...has].join(', ') || 'none'})`);
                }
                const rows = await readBenefits(read);
                problems.push(...duplicateBenefitProblems(rows, { name: want.name, type: want.type }));
                if (want.type === BENEFIT_TYPE.joining) problems.push(...joiningOverlapProblems(rows, { startTs: want.startTs, endTs: want.endTs }));
                return { rows, state, conflict: conflictOf(problems) };
            },
            atDesired: () => false,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer, before) => {
                const found = newBenefitRow(before.rows, await readBenefits(read), { name: want.name, type: want.type });
                if (found.row === null) {
                    return { id: null, observed: {}, notes: [found.ambiguous ? `${found.count} new coupons carry this name: which one this run made cannot be told` : 'the new coupon is not in the list yet (the list may lag the write): read it before sending anything again'] };
                }
                // informational only (a `note` would make the row ACCEPTED_UNVERIFIED): a 待领取 coupon has no 结束 button on the page
                const info = { status: found.row.status ?? null, ...(found.row.status === STATUS.PENDING ? { endable: 'the coupon is 待领取: the page shows 结束 only for a 生效中 coupon, so it can be ended once its claim window has started' } : {}) };
                return { id: found.row.id, observed: benefitObserved(found.row), info, notes: [] };
            },
            report: (tg, before, after) => ({ exposure, ...(after?.id ? { ruleId: after.id } : {}) }),
        }),
    });
}

async function couponEnd(opts, ctx, { site }) {
    const id = String(opts['rule-id'] ?? '').trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw usageError('--rule-id is required: the coupon\'s benefitRuleId ("xhs fan-group-items --view coupons")');
    const target = { kind: 'benefit-end', id, request: post(site, FANS_PATHS.benefitInvalid, benefitEndBody({ ruleId: id })), requested: { status: STATUS.INVALID }, unverifiable: [] };
    return exec(opts, ctx, {
        site, write: W_BENEFIT_INVALID, target,
        header: { object: 'benefit', action: 'end', ruleId: id, reaches: 'fans: they cannot claim the coupon any more (whether coupons already claimed are taken back is not stated by the page)', warnings: ['the page has no way to bring an ended coupon back'] },
        announce: 'the coupon list, ONE POST v1/fans_group/benefit/invalid, the coupon list read again',
        undo: () => null,
        recheck: () => `xhs fan-group-items --view coupons   (the coupon ${id}) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async () => {
                const row = (await readBenefits(read)).find((r) => r.id === id) ?? null;
                if (row === null) return { row: null, judged: { conflict: `coupon ${id} is not in the platform's coupon list` } };
                return { row, judged: judgeBenefitEnd(row) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => {
                const row = (await readBenefits(read)).find((r) => r.id === id) ?? null;
                return { id, observed: row?.status ? { status: row.status } : {}, notes: row === null ? ['the coupon is no longer in the list: read the list before judging'] : [] };
            },
            report: (tg, before, after) => ({ status: { before: before.row?.status ?? null, after: after?.observed?.status ?? null } }),
        }),
    });
}

async function couponAbility(opts, ctx, { site }) {
    const want = abilityFromOptions({ ruleId: opts['rule-id'], ability: opts.ability, state: opts.state });
    const spec = ABILITY[want.ability];
    const target = {
        kind: 'benefit-ability', id: want.ruleId, request: post(site, want.on ? FANS_PATHS.abilityOpen : FANS_PATHS.abilityClose, abilityBody(want)),
        requested: { [spec.field]: want.on }, unverifiable: [],
    };
    return exec(opts, ctx, {
        site, write: W_ABILITY, target,
        header: {
            object: 'benefit', action: want.on ? 'ability-on' : 'ability-off', ruleId: want.ruleId, ability: spec.label,
            reaches: want.ability === 'auto-renew'
                ? (want.on ? 'the platform will create a new coupon identical to this one whenever it nears its end — more exposure each time, until it is switched off' : 'the platform stops creating a new identical coupon when this one nears its end')
                : (want.on ? 'a 站内信 reminds the seller 48 hours before the coupon ends' : 'no 站内信 reminder before the coupon ends'),
            warnings: want.ability === 'auto-renew' && want.on ? ['自动续期 keeps issuing coupons (a liability the seller bears) until it is switched off'] : [],
        },
        announce: 'the coupon list, ONE POST fans_group/benefit/ability/' + (want.on ? 'open' : 'close') + ', the coupon list read again',
        undo: () => `xhs fan-group-write --action coupon-ability --rule-id ${want.ruleId} --ability ${want.ability} --state ${want.on ? 'off' : 'on'} --execute`,
        recheck: () => `xhs fan-group-items --view coupons   (the coupon ${want.ruleId}) — read before sending anything again`,
        hooks: ({ read }) => ({
            readBefore: async () => {
                const row = (await readBenefits(read)).find((r) => r.id === want.ruleId) ?? null;
                if (row === null) return { row: null, judged: { conflict: `coupon ${want.ruleId} is not in the platform's coupon list` } };
                return { row, judged: judgeAbility(row, want) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => {
                const row = (await readBenefits(read)).find((r) => r.id === want.ruleId) ?? null;
                return { id: want.ruleId, observed: row && typeof row[spec.field] === 'boolean' ? { [spec.field]: row[spec.field] } : {}, notes: row === null ? ['the coupon is no longer in the list: read the list before judging'] : [] };
            },
            report: (tg, before, after) => ({ [spec.field]: { before: before.row?.[spec.field] ?? null, after: after?.observed?.[spec.field] ?? null } }),
        }),
    });
}

// ── 改名 与 任务 ──

async function rename(opts, ctx, { site }) {
    const want = renameFromOptions({ groupName: opts['group-name'], tierName: opts['tier-name'] });
    const asked = [...want.tierNames.entries()].map(([tier, name]) => ({ tier, name }));
    const previewBody = {
        tier_list: [...asked, '<every other level, with its name as the platform has it now>'],
        shopping_fans_group_name: want.groupName ?? '<the group\'s name as the platform has it now>',
    };
    const target = { kind: 'tier-rename', id: null, request: post(site, FANS_PATHS.tierUpdate, previewBody), requested: {}, unverifiable: [] };
    return exec(opts, ctx, {
        site, write: W_RENAME, target,
        header: {
            object: 'fan-group', action: 'rename', ...(want.groupName !== undefined ? { groupName: want.groupName } : {}), tierNames: asked,
            reaches: 'fans see the group\'s and the levels\' names; the page allows only a few renames in 30 days (30 天内可修改 N 次), and a rename back uses one more',
            warnings: ['each save uses one of the renames left in 30 days; there is no undo that is free'],
        },
        announce: 'the group state, the levels and the renames left, ONE POST shopping_fans_group/tier/update, the levels read again',
        previewNote: 'nothing was read or sent; --execute reads the levels and the renames left, and sends every level\'s name (the ones not asked for as they are)',
        undo: () => null,
        recheck: () => 'xhs fan-group-items --view tiers   — read before sending anything again',
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const state = await readGroupState(read);
                if (!state.canDisplay || !state.opened) return { list: null, conflict: 'the new 购物粉丝团 is not offered or not opened for this shop: the configuration page has nothing to rename' };
                const list = await readTiers(read);
                const problems = judgeRename({ list, change: want });
                const tiers = renamedTiers(list, want);
                const groupName = want.groupName ?? list.groupName;
                const same = tiers.every((t, i) => t.name === list.tiers[i].name) && groupName === list.groupName;
                if (problems.length) return { list, conflict: conflictOf(problems), same: false };
                if (same) return { list, conflict: null, same: true };
                tg.request = post(site, FANS_PATHS.tierUpdate, renameBody({ tiers, groupName }));
                tg.requested = { groupName, tiers: tiers.map((t) => `${t.tier}:${t.name}`) };
                return { list, conflict: null, same: false };
            },
            atDesired: (tg, before) => before.same,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer, before) => {
                const list = await readTiers(read);
                return {
                    id: null, observed: { groupName: list.groupName, tiers: list.tiers.map((t) => `${t.tier}:${t.name}`) },
                    info: { remainUpdateNum: { before: before.list?.remainUpdateNum ?? null, after: list.remainUpdateNum } }, notes: [],
                };
            },
            report: (tg, before, after) => ({ remainUpdateNum: after?.info?.remainUpdateNum ?? null }),
        }),
    });
}

async function task(opts, ctx, { site }) {
    const want = taskFromOptions({ taskId: opts['task-id'], state: opts.state });
    const target = {
        kind: 'intimacy-task', id: String(want.taskId), request: post(site, want.on ? FANS_PATHS.taskCreate : FANS_PATHS.taskDelete, taskBody(want)),
        requested: { status: want.on ? 1 : 0 }, unverifiable: [],
    };
    return exec(opts, ctx, {
        site, write: W_TASK, target,
        header: {
            object: 'intimacy-task', action: want.on ? 'on' : 'off', taskId: want.taskId,
            reaches: 'fans: how they earn intimacy and levels changes (a task switched off no longer counts; one switched on starts to)',
            warnings: ['at most 6 regular tasks can be on; a required task cannot be switched off'],
        },
        announce: 'the group state, the task list, ONE POST shopping_fans_group/task/user/' + (want.on ? 'create' : 'delete') + ', the task list read again',
        undo: () => `xhs fan-group-write --action task --task-id ${want.taskId} --state ${want.on ? 'off' : 'on'} --execute`,
        recheck: () => 'xhs fan-group-items --view tasks   — read before sending anything again',
        hooks: ({ read }) => ({
            readBefore: async () => {
                const state = await readGroupState(read);
                if (!state.canDisplay || !state.opened) return { judged: { conflict: 'the new 购物粉丝团 is not offered or not opened for this shop: the configuration page has no tasks to switch' }, tasks: [] };
                const tasks = await readTasks(read);
                return { judged: judgeTask(tasks, want), tasks };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => {
                const t = (await readTasks(read)).find((x) => x.taskId === want.taskId) ?? null;
                return { id: String(want.taskId), observed: t ? { status: t.status } : {}, notes: t === null ? ['the task is no longer in the list: read the list before judging'] : [] };
            },
            report: (tg, before, after) => ({ status: { before: before.judged.task?.status ?? null, after: after?.observed?.status ?? null } }),
        }),
    });
}

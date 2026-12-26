// `fan-group-items`: 用户 / 购物粉丝团 — what `fan-group-write` changes, as the page's own lists show it (read only): the levels and their names, the intimacy tasks, the 早鸟购 and
// 专属折扣 activities and the 粉丝团券. It exists so the ids a write needs (an activity's benefitRuleId, a coupon's, a task's number) can be read before anything is changed, and so a
// write can be read back. Every request is the page's (src/commands/fan-group-reads.mjs); frontend promotionark.
//
// Nothing here is ever sent but a read: the lists are registered read POSTs (src/read-guard.mjs), `switch_type` goes only in its query form. The levels and the intimacy tasks were read
// live (2026-10-14); no 早鸟购, 专属折扣 or 粉丝团券 row has been seen on the account (it has none): those rows are read by the page code's shape and a row that does not have what the
// page reads is refused (SCHEMA_MISMATCH), not guessed.
// Item names, images and the seller's identity are never returned: ids, states, windows and amounts only.

import { usageError } from '../errors.mjs';
import { beijingText } from '../ark/operation-plan-write.mjs';
import {
    ABILITY, BENEFIT_LABEL, FANS_APP, RULE_TYPE, STATUS_LABEL,
} from '../ark/fan-group-write.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';
import { readBenefits, readGroupState, readRules, readTasks, readTiers } from './fan-group-reads.mjs';

const VIEWS = Object.freeze(['tiers', 'tasks', 'earlybird', 'discount', 'coupons', 'state']);

export const options = { ...PAGE_OPTIONS, view: { type: 'string' } };

export const help = `xhs fan-group-items — 用户 / 购物粉丝团: the levels, tasks, activities and coupons that fan-group-write changes (read only)

  --view <v>           ${VIEWS.join(' | ')} | all (default all)
${PAGE_HELP}
tiers      the group's name, each level's name and the renames left in 30 days (remainUpdateNum)
tasks      the intimacy tasks: taskId, name, on / off, required
earlybird  the 早鸟购 activities: benefitRuleId, name, status (待开始 / 进行中 / 已结束), window, level, the item ids
discount   the 专属折扣 activities: benefitRuleId, name, status, window, scope, tiers (折), the per-fan cap
coupons    the 粉丝团券: benefitRuleId, kind (入团券 / 升级券 / 专享券), name, status, windows, amounts, stock, 自动续期 / 到期提醒 and whether each can be switched
state      whether the new 购物粉丝团 is offered and opened (benefit/display, switch_type in its query form)
Only the page's own reads are sent. The levels and tasks were read live; no 早鸟购, 专属折扣 or 粉丝团券 row has been seen (the account has none): those rows are read by the page code's shape and refused when they lack what the page reads.
`;

const secondsText = (ts) => (Number.isSafeInteger(ts) ? beijingText(ts * 1000) : null);
const yuan = (fen) => (Number.isSafeInteger(fen) ? `${Math.floor(fen / 100)}.${String(fen % 100).padStart(2, '0')}` : null);

function ruleOut(r) {
    const out = { id: r.id, name: r.name ?? null, status: r.status ?? null, statusText: r.status ? STATUS_LABEL[r.status] : null, from: secondsText(r.startTs), to: secondsText(r.endTs) };
    if (r.fromLevel !== undefined) out.fromLevel = r.fromLevel;
    if (r.toLevel !== undefined) out.toLevel = r.toLevel;
    if (r.itemIds !== undefined) out.itemIds = r.itemIds;
    if (r.scope !== undefined) out.scope = r.scope;
    if (r.itemSize !== undefined) out.itemSize = r.itemSize;
    if (r.tiers !== undefined) out.tiers = r.tiers.map((t) => ({ levels: `LV${t.fromLevel}-LV${t.toLevel}`, discount: t.benefit / 10 }));
    if (r.protection !== undefined) {
        out.cap = r.protection === null ? null : r.protection.type === 'amount' ? { yuanPerFan: r.protection.value / 100 } : { piecesPerFan: r.protection.value };
    }
    return out;
}

function benefitOut(r) {
    const out = { id: r.id, kind: r.type ? BENEFIT_LABEL[r.type] ?? r.type : null, type: r.type ?? null, name: r.name ?? null, status: r.status ?? null, statusText: r.status ? STATUS_LABEL[r.status] : null };
    if (r.claimStartTsSecond !== undefined) out.claimFrom = secondsText(r.claimStartTsSecond);
    if (r.claimEndTsSecond !== undefined) out.claimTo = secondsText(r.claimEndTsSecond);
    if (r.thresholdAmountFen !== undefined) out.thresholdYuan = yuan(r.thresholdAmountFen);
    if (r.discountAmountFen !== undefined) out.discountYuan = yuan(r.discountAmountFen);
    if (r.useTimeType === 2 && r.validSecondsAfterClaim !== undefined) out.useDaysAfterClaim = r.validSecondsAfterClaim / 86400;
    else if (r.useTimeType === 1 && r.useStartTsSecond !== undefined) out.use = { from: secondsText(r.useStartTsSecond), to: secondsText(r.useEndTsSecond) };
    if (r.totalStock !== undefined) out.totalStock = r.totalStock === -1 ? 'unlimited' : r.totalStock;
    if (r.claimedAmount !== undefined) out.claimed = r.claimedAmount;
    if (r.fromLevel !== undefined) out.fromLevel = r.fromLevel;
    if (r.toLevel !== undefined) out.toLevel = r.toLevel;
    for (const spec of Object.values(ABILITY)) {
        if (r[spec.field] !== undefined) out[spec.field] = r[spec.field];
        if (r[spec.support] !== undefined) out[spec.support] = r[spec.support];
    }
    return out;
}

export async function run(opts, ctx) {
    const view = String(opts.view ?? 'all');
    if (view !== 'all' && !VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(', ')}, all (got "${view}")`);
    const want = (v) => view === 'all' || view === v;
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, spec = {}, ropts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: FANS_APP, ...ropts });
        const result = { site: site.id };
        if (want('state')) result.state = await readGroupState(read);
        if (want('tiers')) {
            const l = await readTiers(read);
            result.tiers = { groupName: l.groupName, remainUpdateNum: l.remainUpdateNum, levels: l.tiers };
        }
        if (want('tasks')) {
            const tasks = await readTasks(read);
            result.tasks = { total: tasks.length, on: tasks.filter((x) => x.status === 1).length, rows: tasks.map((x) => ({ taskId: x.taskId, name: x.name, on: x.status === 1, required: x.isRequired })) };
        }
        if (want('earlybird')) {
            const rows = await readRules(read, RULE_TYPE.earlybird);
            result.earlybird = { total: rows.length, rows: rows.map(ruleOut) };
        }
        if (want('discount')) {
            const rows = await readRules(read, RULE_TYPE.discount);
            result.discount = { total: rows.length, rows: rows.map(ruleOut) };
        }
        if (want('coupons')) {
            const rows = await readBenefits(read);
            result.coupons = { total: rows.length, rows: rows.map(benefitOut) };
        }
        result.units = { money: '元 (the platform sends 分; discounts are 折)', time: 'Beijing time (the platform sends Unix seconds)', stock: '张; "unlimited" is -1 on the wire' };
        result.notes = ['the level and task rows were read live; no 早鸟购, 专属折扣 or 粉丝团券 row had been seen when this command was written (those are read by the page code\'s shape); item names are never returned'];
        return { result };
    });
}

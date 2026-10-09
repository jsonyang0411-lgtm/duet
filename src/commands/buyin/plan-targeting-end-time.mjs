// `buyin plan-targeting-end-time`: change the end time of delivering 定向计划 — 编辑结束时间 (WRITE: a preview unless --execute). Function BY-03.07 (editOrienPlan: the batch end-time edit).
//
// The page function: the 定向计划 page (/dashboard/activity/orientation-plan), the batch button 编辑结束时间 (a date picker with a 长期有效 switch); the platform function is
// editOrienPlan (POST /api/orien/v2/editOrienPlan) with { end_time, plan_id }. What changes on the platform: the end time of the plans' delivering commission strategy. THE PAGE'S OWN
// CONFIRM speaks of more than the plans it sends: 「结束时间将对所选商品全部「投放中」的佣金策略…」 (all the selected PRODUCTS' delivering strategies) — the request names plan ids only, so
// whether the platform applies the end time to the other delivering plans of a named plan's product is not known. This command therefore reads those other plans (the ones --id does not
// name), prints them in the preview and watches them: one that moved is CHANGED_WITH_SIDE_EFFECT, never a clean success (plan-targeting-common.mjs has the page's words and the citation).
// 长期有效 is the page's fixed date 2112/03/12 00:00:00 (--long-term writes it). Nothing is deleted; a plan ending earlier than it used to ends the cooperation earlier.
//
// The request (evidence grade B, the page's own code): JSON { end_time: "YYYY/MM/DD HH:mm:ss", plan_id: "id1,id2" }, the plan ids joined with ",", one end time for all of
// them. The page's date picker allows nothing earlier than 00:00:01 of the next day and writes that instant if a smaller one is chosen; this command refuses a smaller one (Beijing
// time). The 长期有效 date, the picker and the answer reading (code 0, then data.failed_plan_id): see plan-targeting-common.mjs.
// CITE 2337_7240507192.js @94694 use strict";var e=r("772322"),t=r("93177"),n=r("671192"),i=r("643792"),l=r("140143"),d=r("922505"),u=r.n(d),c=r("218571"),s=u()("2112/03/12 00:00:00","YYYY/MM/DD HH:mm:ss");a.Z=o=>{var{value:a=null,onChange:r=()=>{},form:d=null,wi
// CITE 2337_7240507192.js @99514 v=u()().startOf("date").add(24,"hour").add(1,"second");function w(o){var{selectKeys:a,children:r,update:d}=o,[u,s]=(0,n.useState)(!1),[m,b]=(0,n.useState)(),[x,f]=(0,p.V)(),h=(0,c.Z)((0,e._)(function*(
// CITE 2337_7240507192.js @99755 ren:r,update:d}=o,[u,s]=(0,n.useState)(!1),[m,b]=(0,n.useState)(),[x,f]=(0,p.V)(),h=(0,c.Z)((0,e._)(function*(){m&&(yield f(a,null==m?void 0:m.format("YYYY/MM/DD HH:mm:ss")),d(),s(!1))}));(0,n.useEffect)(()=>{!u&&b(null)},[u]);var
//
// Which plans: the page's 编辑 is offered for a plan that is delivering and not waiting to stop, so only such a plan is edited here; a stopped or stopping plan, one a 鹊桥 activity made,
// and one migrated to the new version are blocked. The read-back compares the plan's end_time text with the one written (the list shows it as "YYYY/MM/DD HH:mm:ss"; a platform that
// shows it another way leaves the plan ACCEPTED_UNVERIFIED, never a success). Restoring is the same write with the old end time (the result's restore is an agreement for it).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized;
// never executed on a real object; the plan list's rows have never been seen on a non-empty answer.

import { usageError } from '../../errors.mjs';
import { AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks } from './coop-common.mjs';
import {
    COMMON_OPTIONS, END_TIME_PAGE_WORDS, LIST_HELP, LONG_TERM_END, MAGPIE, MAX_TARGETS, PLAN_SOURCE, commonBlocks, describePlan, endTimeRequest, maxPagesOption, runTargeting, siblingSentence,
    stateWord,
} from './plan-targeting-common.mjs';

export const options = { ...COMMON_OPTIONS, ...AGREEMENT_OPTIONS, 'end-time': { type: 'string' }, 'long-term': { type: 'boolean' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin plan-targeting-end-time — change the end time of delivering 定向计划, 编辑结束时间 (WRITE: a preview unless --execute)

  --id <plan ids>      plan ids (plan_id, as "buyin targeting-plans" lists them), at most ${MAX_TARGETS}; all get the same end time
  --end-time <t>       the new end time, Beijing time, written "YYYY/MM/DD HH:mm:ss" (not earlier than 00:00:01 of the next day)
  --long-term          长期有效: the page's fixed end ${LONG_TERM_END} (instead of --end-time)
  --from <t>           the end time you approved for every plan given with --id (as a preview printed it); a plan that no longer reads it is not written
${AGREEMENT_HELP}                       With an agreement every target's "to" must be the same end time: one request carries one end time.
${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the batch 编辑结束时间 of the 定向计划 page; platform function editOrienPlan. What it changes: the end time of the plans' delivering commission strategy, nothing
else, nothing is deleted. Only a plan that is delivering (and not waiting to stop) is edited: a stopped or stopping plan, a plan a 鹊桥 activity made and a plan migrated to the
new version (migrate_status not 2) are blocked, as the page blocks them. Restore: the same write with the old end time (the result's restore is an agreement for it).
Scope: the page's own confirm for this batch action says 「${END_TIME_PAGE_WORDS}」 — it speaks of the selected PRODUCTS' delivering strategies — while the request names plan ids only, so it
is not known whether the platform applies the end time to the other plans of a named plan's product. The product's other plans (those --id does not name) are read, listed in the
preview and watched: one whose state or end time moved is CHANGED_WITH_SIDE_EFFECT (name them with --id if they are meant too).
Not verified: the real answer (the page reads data.failed_plan_id, a list of plan ids, and nothing else), the plan list's rows, and that the list shows end_time as
"YYYY/MM/DD HH:mm:ss" (it shows the text the platform stores; a different form leaves a plan ACCEPTED_UNVERIFIED after a write).
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const END_TIME = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
/** What a plan whose row carries no end_time reads. In parentheses on purpose: it is not a value this command can write, so no restore is offered for it (write-plan.mjs: a current value in parentheses is "not a value"). */
export const NO_END_TIME = '(none)';

/** "YYYY/MM/DD HH:mm:ss" as a Beijing wall-clock instant in ms (UTC arithmetic on the wall clock), or a usage error. A date that does not exist is refused. */
export function beijingWallMs(text, where) {
    const m = END_TIME.exec(typeof text === 'string' ? text : '');
    if (!m) throw usageError(`${where} must be written YYYY/MM/DD HH:mm:ss (got "${String(text).slice(0, 40)}")`);
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    const ms = Date.UTC(y, mo - 1, d, h, mi, s);
    const back = new Date(ms);
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) throw usageError(`${where}: "${text}" is not a date and time that exists`);
    return ms;
}

/** 00:00:01 of the next Beijing day after `nowMs`, on the wall clock — the earliest end time the page's picker allows. */
export function earliestEnd(nowMs) {
    const wall = nowMs + 8 * 3600e3;
    return (Math.floor(wall / 86400e3) + 1) * 86400e3 + 1000;
}

/** The end time of a run: --end-time or --long-term, checked against the page's rule. */
export function endTimeOf(text, nowMs, where) {
    if (text === LONG_TERM_END) return text;
    if (beijingWallMs(text, where) < earliestEnd(nowMs)) throw usageError(`${where}: "${text}" is earlier than 00:00:01 of the next day, which is where the page's picker starts`);
    return text;
}

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const nowMs = (ctx.now ?? Date.now)();
    let targets;
    if (opts.agreement !== undefined) {
        if (opts['end-time'] !== undefined || opts['long-term']) throw usageError('the end time comes from the agreement: do not give --end-time or --long-term with it');
        targets = readTargets(opts, { max: MAX_TARGETS, valueOf: (to, id) => endTimeOf(typeof to === 'string' ? to : String(to), nowMs, `target ${id}: "to"`) });
        if (new Set(targets.map((x) => x.to)).size > 1) throw usageError('the agreement names more than one end time, and one request carries one end time: split it by end time');
    } else {
        if ((opts['end-time'] === undefined) === (opts['long-term'] !== true)) throw usageError('give exactly one of --end-time <t> and --long-term');
        const endTime = opts['long-term'] ? LONG_TERM_END : endTimeOf(opts['end-time'], nowMs, '--end-time');
        targets = readTargets(opts, { max: MAX_TARGETS }).map((x) => ({ ...x, to: endTime }));
    }
    const endTime = targets[0].to;
    const maxPages = maxPagesOption(opts);
    return runTargeting({
        command: 'plan-targeting-end-time', endpointName: 'orien/v2/editOrienPlan (end_time)', targets, maxPages, restorable: true,
        evaluate(state, target) {
            const word = stateWord(state);
            const blocked = commonBlocks(state);
            if (word !== 'delivering') blocked.push(`the page offers 编辑 only for a plan that is delivering (this one is ${word})`);
            if (state.planSource === PLAN_SOURCE.MagpieCreate) blocked.push(MAGPIE);
            const noChange = blocked.length === 0 && state.endTime === target.to;
            const reach = blocked.length === 0 && !noChange ? siblingSentence(state, END_TIME_PAGE_WORDS) : '';
            return {
                current: state.endTime ?? NO_END_TIME, desired: target.to, noChange, blocked,
                previewDetail: withBlocks(`${describePlan(state)}${reach ? `; ${reach}` : ''}`, blocked),
                watched: { planStatus: state.planStatus, cosRatio: state.cosRatio, applyType: state.applyType, restrictedType: state.restrictedType, authorLevel: state.authorLevel, auditType: state.auditType, siblings: state.siblings },
            };
        },
        request: (accepted) => endTimeRequest(endTime, accepted.map((x) => x.plan.id)),
        readValue: (state) => state.endTime ?? NO_END_TIME,
        watchFields: ['planStatus', 'cosRatio', 'applyType', 'restrictedType', 'authorLevel', 'auditType', 'siblings'],
        siblings: true,
    }, opts, ctx);
}

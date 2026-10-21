#!/usr/bin/env node
// tools/by-designated-edit-mutants.mjs — hand-written mutants of `buyin promotion-strategy-edit-designated` (src/commands/buyin/promotion-strategy-edit-designated.mjs) and of the pieces it shares
// (the check of the 添加达人 drawer and the creator list reader of promotion-layered-common.mjs, the refusal text of promotion-strategy-common.mjs and promotion-strategy-cos-ratio.mjs), and the runner that
// applies them one at a time to scratch copies.
//
//   node tools/by-designated-edit-mutants.mjs                       run every mutant (3 at a time)
//   node tools/by-designated-edit-mutants.mjs --only I01,B02        some of them
//   node tools/by-designated-edit-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/by-designated-edit-mutants.mjs --list                the table, nothing is run
//   node tools/by-designated-edit-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// The runner is the one of tools/w0-tools-mutants.mjs (see its header): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and nothing is
// run); it is applied to a scratch copy of this working tree — in a directory under the temporary folder, never in the working tree — and the test files below are run against it with the hermetic loader;
// a failing run (or a timeout) means the mutant was KILLED. A mutant that SURVIVES must carry `explained`. Run it under `nice -n 15`.
//
// The tests that hold each mutant: the file of the edit, the tests of the commission command (its refusal of a designated strategy names the edit) and of the create (which shares the check and the creator list).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runMutants } from './w0-tools-mutants.mjs';

const DIR = 'src/commands/buyin/';
const EDIT = `${DIR}promotion-strategy-edit-designated.mjs`;
const COMMON = `${DIR}promotion-layered-common.mjs`;
const STRATEGY = `${DIR}promotion-strategy-common.mjs`;
const COS = `${DIR}promotion-strategy-cos-ratio.mjs`;

export const TESTS = [
    'test/buyin-promo-designated-edit.test.mjs',
    'test/buyin-promo-strategy-cos.test.mjs',
    'test/buyin-promo-designated.test.mjs',
];

/** [id, what the change does, find, replace, explained?] */
const m = (file) => (id, what, find, replace, explained) => ({ id, file, tests: TESTS, what, find, replace, explained });
const E = m(EDIT);
const C = m(COMMON);
const S = m(STRATEGY);
const K = m(COS);

export const MUTANTS = [
    E("N01", "an edit whose end is not later than the next 00:00 is sent (the platform refuses it: -5154)", "if (endMs > midnight) return null;", "return null;"),
    E("N02", "the next-00:00 rule is not applied to a kept end", "if (late === null && notAfterMidnight !== null) {", "if (late === null && notAfterMidnight !== null && input.end !== null) {"),
    E("I01", "the ladder flags are not refused", "if (opts['ladder-bar'] !== undefined || opts['ladder-to'] !== undefined) throw usageError(", "if (false) throw usageError("),
    E("I02", "a ladder in an agreement is not refused with the page's reason (the parser's own refusal is another text)", "if (isObject(toSource)) throw usageError(", "if (false) throw usageError("),
    E("I03", "a creator may be both added and removed", "if (both.length > 0) throw usageError(", "if (false) throw usageError("),
    E("I04", "a platform without creators to add is accepted", "if (platformSource !== undefined && add.length === 0) throw usageError(", "if (false) throw usageError("),
    E("I05", "a call that changes nothing is accepted", "if (add.length === 0 && remove.length === 0 && commission === null && ad === null && end === null) {", "if (false) {"),
    E("I06", "投放内容要求 is accepted next to a fixed commission", "if (commission !== null && commission.type !== TYPE.double) throw usageError(", "if (false) throw usageError("),
    E("I07", "a dated end needs no lead (the clock is 0)", "const end = endSource === undefined ? null : parseEnd(endSource, nowMs, where('end', 'end'));", "const end = endSource === undefined ? null : parseEnd(endSource, 0, where('end', 'end'));"),
    E("I08", "a flag next to a part the agreement gives is accepted", "if (data[key] !== undefined && opts[flag] !== undefined) throw usageError(", "if (false) throw usageError("),
    E("I09", "an agreement id may have leading zeros", "const ID_TEXT = /^[1-9]\\d{0,31}$/;", "const ID_TEXT = /^\\d{0,31}$/;"),
    E("I10", "an agreement may carry an unknown key", "if (extra.length > 0) throw usageError(`the agreement has unknown key(s)", "if (false) throw usageError(`the agreement has unknown key(s)"),
    E("I11", "an agreement may name a key twice", "if (repeated) throw usageError(", "if (false) throw usageError("),
    E("I12", "--product and --id are accepted next to an agreement", "if (opts[flag] !== undefined) throw usageError(`give --agreement (which names the product and the strategy)", "if (false) throw usageError(`give --agreement (which names the product and the strategy)"),
    E("B01", "the body puts strategy_id before is_check_swap", "        is_check_swap: true,\n        strategy_id: strategyId,\n", "        strategy_id: strategyId,\n        is_check_swap: true,\n"),
    E("B02", "a ladder keeps its cos_ratio_info", "    if (ladder) delete body.cos_ratio_info;\n", ""),
    E("B03", "a ladder sends cos_ratio", "cos_ratio: ladder ? undefined : Number(ratio ?? undefined),", "cos_ratio: Number(ratio ?? undefined),"),
    E("B04", "a ladder sends end_time", "end_time: ladder ? undefined : endTime,", "end_time: endTime,"),
    E("B05", "ladder_bar is not 0 for a fixed or a double commission", "ladder_bar: ladder ? bar ?? undefined : 0,", "ladder_bar: bar ?? undefined,"),
    E("B06", "a fixed commission carries the 投放内容要求 list too", "ad_requirement: double ? ad ?? undefined : [],", "ad_requirement: ad ?? undefined,"),
    E("B07", "an added creator is sent with kol_source 2", "user_id: String(c.uid), kol_source: KOL_SOURCE_UID, recommend_source: undefined }", "user_id: String(c.uid), kol_source: 2, recommend_source: undefined }"),
    E("B08", "a removed creator is sent without its kol_source", "user_id: String(c.uid), kol_source: c.kolSource ?? undefined }", "user_id: String(c.uid) }"),
    E("B09", "user_id is not made a text", "app_id: c.appId, user_id: String(c.uid), kol_source: KOL_SOURCE_UID,", "app_id: c.appId, user_id: c.uid, kol_source: KOL_SOURCE_UID,"),
    E("B10", "the page's Number(undefined) is 0, not NaN (null)", "cos_ratio: ladder ? undefined : Number(ratio ?? undefined),", "cos_ratio: ladder ? undefined : Number(ratio ?? 0),"),
    E("B11", "a double without a list sends []", "ad_requirement: double ? ad ?? undefined : [],", "ad_requirement: double ? ad ?? [] : [],"),
    E("E01", "a strategy of another kind is accepted", "else if (row.kind !== KIND.DESIGNATED) blocked.push(", "else if (false) blocked.push("),
    E("E02", "a row that does not offer 编辑 is accepted", "else if (!row.offered.includes(3)) blocked.push(", "else if (false) blocked.push("),
    E("E03", "a greyed 编辑 is read as not offered, with the other words", "if (row.grey.includes(3)) blocked.push(", "if (false) blocked.push("),
    E("E04", "the legacy edit page is accepted", "if (!nav.isMultiLevel) blocked.push(", "if (false) blocked.push("),
    E("E05", "a product that asks for the subsidy agreement is accepted", "else if (pd !== null && pd.needsAgreement) blocked.push(", "else if (false) blocked.push("),
    E("E06", "a product the form does not get is accepted", "if (pd === undefined) blocked.push(", "if (false) blocked.push("),
    E("E07", "an incomplete creator list is accepted", "if (kols !== null && !kols.complete) blocked.push(", "if (false) blocked.push("),
    E("E08", "a ladder strategy with a listed 西瓜头条 creator is accepted", "listed.some((c) => c.appId === XIGUA_APP) || (adds.length > 0 && input.appId === XIGUA_APP)", "(adds.length > 0 && input.appId === XIGUA_APP)"),
    E("E09", "a 西瓜头条 creator may be added to a ladder strategy", "listed.some((c) => c.appId === XIGUA_APP) || (adds.length > 0 && input.appId === XIGUA_APP)", "listed.some((c) => c.appId === XIGUA_APP)"),
    E("E10", "the limit is one more", "if (changes > limit) blocked.push(", "if (changes > limit + 1) blocked.push("),
    E("E11", "only the additions count against the limit", "const changes = input.add.length + input.remove.length;", "const changes = input.add.length;"),
    E("E12", "the default limit is 1000, not 200", "nav.strategySingleEditLimit > 0 ? nav.strategySingleEditLimit : DEFAULT_UID_LIMIT", "nav.strategySingleEditLimit > 0 ? nav.strategySingleEditLimit : 1000"),
    E("E13", "a strategy may be left without a creator", "if (remaining === 0) {", "if (false) {"),
    E("E14", "a creator whose removal is scheduled counts as staying", "listed.filter((c) => active(c) && !input.remove.includes(c.uid)).length + adds.length", "listed.filter((c) => !input.remove.includes(c.uid)).length + adds.length"),
    E("E15", "a creator pending its add_time may be removed", "if (listedAfterNow(c)) why.push(", "if (false) why.push("),
    E("E16", "a creator whose removal is scheduled may be removed again", "else if (!active(c)) why.push(", "else if (false) why.push("),
    E("E17", "a creator without a del_time may be removed", "if (c.delTime === null) why.push(", "if (false) why.push("),
    E("E18", "a creator without an app_id may be removed", "if (c.appId === null) why.push(", "if (false) why.push("),
    E("E19", "a uid that two listed creators carry is taken for the first", "if (hit.length > 1) { blocked.push(", "if (false) { blocked.push("),
    E("E20", "a creator that is already listed may be added", "            if (hit.length > 0) {\n                blocked.push(active(hit[0])", "            if (false) {\n                blocked.push(active(hit[0])"),
    E("E21", "a creator with a removal scheduled is told to be a creator already", "blocked.push(active(hit[0]) ? `creator ${a.uid} is already", "blocked.push(true ? `creator ${a.uid} is already"),
    E("E22", "a creator that is not listed may be removed", "if (hit.length === 0) { blocked.push(", "if (false) { blocked.push("),
    E("E23", "a creator the check does not list as addable may be added", "for (const v of check.verdicts.filter((x) => !x.addable)) blocked.push(", "for (const v of check.verdicts.filter((x) => false)) blocked.push("),
    E("E24", "creators may be removed from a ladder strategy", "if (input.remove.length > 0) blocked.push('creators cannot be removed from a ladder", "if (false) blocked.push('creators cannot be removed from a ladder"),
    E("E25", "a ladder strategy needs no creator to add", "if (input.add.length === 0) blocked.push('a ladder strategy is edited only by adding", "if (false) blocked.push('a ladder strategy is edited only by adding"),
    E("E26", "a ladder strategy may get a new commission", "if (input.commission !== null) blocked.push(`--to: ${LADDER_WORDS}`);", ""),
    E("E27", "a ladder strategy may get a new end", "if (input.end !== null) blocked.push(`--end: the end time of a ladder", "if (false) blocked.push(`--end: the end time of a ladder"),
    E("E28", "a ladder strategy may get a 投放内容要求", "if (input.ad !== null) blocked.push('--ad-requirement: 投放内容要求 is drawn by the page only for a double commission, and this strategy is a ladder');", ""),
    E("E29", "a kept end less than 3 minutes ahead is accepted", "if (late !== null) blocked.push(input.end !== null ?", "if (false) blocked.push(input.end !== null ?"),
    E("E30", "a row without an end_time is accepted", "else if (row.endTime === null) blocked.push(", "else if (false) blocked.push("),
    E("E31", "a shop without the double commission is offered it", "if (type === TYPE.double && cur.type !== TYPE.double && !nav.isAdDoubleCos) blocked.push(", "if (false) blocked.push("),
    E("E32", "投放内容要求 is accepted for a strategy that would not be a double one", "if (input.ad !== null && type !== TYPE.double) blocked.push(", "if (false) blocked.push("),
    E("E33", "the page's ranges are not applied to a changed commission", "for (const problem of boundProblems({ type: final.type, ratio: final.ratio, bar: null, second: final.second }, bounds, rule)) blocked.push(", "for (const problem of []) blocked.push("),
    E("E34", "a double -> fixed switch keeps the double's second value", "second = type === TYPE.double ? to.second : cur.type === TYPE.fixed ? cur.second : null;", "second = type === TYPE.double ? to.second : cur.second;"),
    E("E35", "an edit of the end alone is no change", "const noChange = blocked.length === 0 && adds.length === 0 && dels.length === 0 && !commissionChanged && !endChanged;", "const noChange = blocked.length === 0 && adds.length === 0 && dels.length === 0 && !commissionChanged;"),
    E("E36", "a change of the 投放内容要求 alone is no change", "const commissionChanged = valuesChanged || adChanged;", "const commissionChanged = valuesChanged;"),
    E("E37", "a change of the second value alone is no change", "(final.type === TYPE.double && final.second !== cur.second));\n    const adChanged", "false);\n    const adChanged"),
    E("E38", "a kept commission of the effect period is not warned about", "} else if (final !== null && final.type !== TYPE.ladder && input.commission === null && rule.mode === 'refuse') {", "} else if (false) {"),
    E("E39", "the warning period does not warn", "        if (rule.mode === 'warn') {\n            for (const [name, value]", "        if (false) {\n            for (const [name, value]"),
    E("E40", "a seckill strategy is not mentioned", "if (row.source === 6) warnings.push(", "if (false) warnings.push("),
    E("E41", "an unknown commission type is accepted", "if (![TYPE.fixed, TYPE.ladder, TYPE.double].includes(cur.type)) {", "if (false) {"),
    E("E42", "a kept double commission without its second value is accepted", "if (type === TYPE.double && cur.second === null) blocked.push(", "if (false) blocked.push("),
    E("R01", "the creators are checked for a run that is refused", "if (e.blocked.length > 0 || e.noChange) checkSkipped =", "if (false) checkSkipped ="),
    E("R02", "the product of the form is read for a strategy of another kind", "const pdAnswer = editable ? await readPromotionData(t, [input.product]) : null;", "const pdAnswer = await readPromotionData(t, [input.product]);"),
    E("R03", "the limits are read although the commission is kept", "const limits = editable && input.commission !== null ? await readCosLimits(t, [input.product]) : null;", "const limits = editable ? await readCosLimits(t, [input.product]) : null;"),
    E("R04", "the read just before the send does not compare the state", "if (now !== String(plan.current)) return refuse(", "if (false) return refuse("),
    E("R05", "the read just before the send does not judge again", "if (e2.blocked.length > 0) return refuse(", "if (false) return refuse("),
    E("R06", "the read just before the send judges with the clock of the first read", "const e2 = evaluateEdit({ ...shared, row: again.row, kols: again.kols, check, nowMs: clock() });", "const e2 = evaluateEdit({ ...shared, row: again.row, kols: again.kols, check, nowMs: 0 });"),
    E("R07", "the creators are not read again just before the send", "fresh = { row: again.row, kols: again.kols };", "fresh = { row: again.row, kols: first.kols };", "a run that sends has the same strategy in both reads (a state that moved is refused before the send), so the read-back's before-state is the same whichever read it is taken from"),
    E("R10", "a wall met while reading the drawer after the write is read as a reason", "        if (stopOf(err)) throw err;\n        rowWhy =", "        rowWhy ="),
    E("R11", "a wall met while reading the creators after the write is read as a reason", "            if (stopOf(err)) throw err;\n            kolsWhy =", "            kolsWhy ="),
    E("J01", "a removal still listed with no removal shown is taken for done", "else stillListed.push(d.uid);", "else removedGone.push(d.uid);"),
    E("J02", "a removal scheduled is taken for a removal not shown (other words)", "if (hit.delTime !== LONG_TERM) waits.push(`creator ${d.uid} is still listed", "if (false) waits.push(`creator ${d.uid} is still listed"),
    E("J03", "an added creator with a future add_time is taken for added", "if (timing === 'future') waits.push(", "if (false) waits.push("),
    E("J04", "an added creator that is not listed is taken for added", "if (hit === undefined) { notListed.push(a.uid); continue; }", "if (hit === undefined) { addedListed.push(a.uid); continue; }"),
    E("J05", "a pending decrease is a difference, not a scheduled change", "if (commission.length > 0 && pendingNow !== null && pendingNow !== pendingBefore) {", "if (false) {"),
    E("J06", "the commission is not compared", "if (row.cosRatio !== f.ratio) term(", "if (false) term("),
    E("J07", "the end is not compared", "else if (e.end.long ? !row.endTime.startsWith('3000-') : row.endTime !== e.end.text) differ(", "else if (false) differ("),
    E("J08", "a creator that was not asked about and is gone is not noticed", "if (gone.length > 0) differ(", "if (false) differ("),
    E("J09", "a creator that was not asked about and is new is not noticed", "if (fresh.length > 0) differ(", "if (false) differ("),
    E("J10", "a creator that was not asked about and now shows a removal is not noticed", "if (scheduled.length > 0) differ(", "if (false) differ("),
    E("J11", "a changed kind is not noticed", "if (row.kind !== KIND.DESIGNATED) differ(", "if (false) differ("),
    E("J12", "the 投放内容要求 is not compared", "else if (f.ad !== null && !sameList(row.adRequirement, f.ad)) differ(", "else if (false) differ("),
    E("J13", "an incomplete creator list after the write is not said", "else if (!after.kols.complete) gaps.push(", "else if (false) gaps.push("),
    E("J14", "masked uids after the write are not said", "if (masked && notListed.length > 0) gaps.push(", "if (false) gaps.push("),
    E("J15", "a ladder's values are not compared", "if (was !== null && now !== was) commission.push(", "if (false) commission.push("),
    E("J16", "everything read back is called as requested", "if (parts.length === 0) return { text: e.desired, ...base };", "if (true) return { text: e.desired, ...base };"),
    E("J17", "the commission type is not compared", "if (row.cosRatioType !== f.type) term(", "if (false) term("),
    E("J18", "the second value of a double is not compared", "if (f.type === TYPE.double && row.ladderCosRatio !== f.second) term(", "if (false) term("),
    E("Y01", "the restore does not remove the added creators", "if (e.adds.length > 0) agreement.remove = e.adds.map((a) => a.uid);", ""),
    E("Y02", "the restore does not add the removed creators", "        agreement.add = e.dels.map((d) => d.uid);\n", ""),
    E("Y03", "the restore does not put the commission back", "    if (e.valuesChanged) {\n        if (e.cur.type === TYPE.fixed)", "    if (false) {\n        if (e.cur.type === TYPE.fixed)"),
    E("Y04", "the restore does not put the end back", "if (e.endChanged && row.endTime !== null) agreement.end =", "if (false) agreement.end ="),
    E("Y05", "the restore says \"douyin\" for every platform", "else if (apps.size === 1 && [...apps][0] === APP_ID.xigua) agreement.platform = 'xigua';", "else if (apps.size === 1 && [...apps][0] === APP_ID.xigua) agreement.platform = 'douyin';"),
    C("X01", "the check of the edit drawer does not carry the strategy", "...(strategyId === undefined || strategyId === null ? {} : { strategy_id: strategyId }), is_check_swap: true,", "is_check_swap: true,"),
    C("X02", "the check puts strategy_id after is_check_swap", "product_ids: productIds.join(','),\n    ...(strategyId === undefined || strategyId === null ? {} : { strategy_id: strategyId }), is_check_swap: true,", "product_ids: productIds.join(','), is_check_swap: true,\n    ...(strategyId === undefined || strategyId === null ? {} : { strategy_id: strategyId }),"),
    C("X03", "the creator list does not read del_time", "delTime: text(k.del_time),", "delTime: null,"),
    C("X04", "the creator list does not read add_time", "addTime: text(k.add_time),", "addTime: null,"),
    C("X05", "the creator list does not read kol_source", "kolSource: Number.isInteger(k.kol_source) ? k.kol_source : null,", "kolSource: null,"),
    C("X06", "the creator list does not read now_time", "nowTime: text(k.now_time) };", "nowTime: null };"),
    S("X07", "the refusal of a designated strategy names no other way", "${instead === null ? '' : `, or ${instead}`})`;", ")`;"),
    K("X08", "the commission command does not name the edit command", "const designated = designatedRefusal(s.kind, 'change its commission', { instead:", "const designated = designatedRefusal(s.kind, 'change its commission', { instead0:"),
    E("F101", "the DROPPED 投放内容要求 is not said", "`${droppedAd === null ? '' : `, 投放内容要求 none (the double's ${adWords(droppedAd)} is DROPPED", "`${true ? '' : `, 投放内容要求 none (the double's ${adWords(droppedAd)} is DROPPED"),
    E("F102", "the restore does not bring the dropped list back", "if (e.cur.type === TYPE.double && (e.adChanged || e.adDropped !== null)) {", "if (e.cur.type === TYPE.double && (e.adChanged)) {"),
    E("F103", "nothing is dropped when the double goes fixed", "const adDropped = final !== null && final.type === TYPE.fixed && cur.type === TYPE.double && cur.ad !== null && cur.ad.length > 0 ? cur.ad : null;", "const adDropped = null;"),
    E("F104", "the result does not say the list is dropped", "...(e.adDropped !== null ? { adRequirement: { from: e.adDropped, to: [], dropped:", "...(false ? { adRequirement: { from: e.adDropped, to: [], dropped:"),
    E("F201", "an add to a ladder strategy is not said to be irreversible", "if (ladder && input.add.length > 0) {", "if (false) {"),
    E("F202", "a restoreAgreement is offered for an add to a ladder strategy", "if (e.cur.type === TYPE.ladder) {\n        return { agreement: null,", "if (false) {\n        return { agreement: null,"),
    E("F203", "the result does not say a ladder add is not reversible", "...(e.cur.type === TYPE.ladder && e.adds.length > 0 ? { reversible: false,", "...(false ? { reversible: false,"),
    E("F301", "a creator without its add_time is taken for effective", "if (add === null || now === null) return 'unknown';", "if (add === null || now === null) return 'effective';"),
    E("F302", "an add of unknown timing is not said", "else if (timing === 'unknown') gaps.push(", "else if (false) gaps.push("),
    E("F401", "the read-back never reads again", "                    if (!seen.lagging) break;\n", "                    break;\n"),
    E("F402", "the read-back reads again although something read contradicts it", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && gaps.length === 0;"),
    E("F403", "the read-back reads again although something could not be compared", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts;"),
    E("F404", "a term of the row that reads as before is not a lag", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;", "const lagging = (notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;"),
    E("F405", "an added creator that is not listed yet is not a lag", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;", "const lagging = (lags || stillListed.length > 0) && !contradicts && gaps.length === 0;"),
    E("F406", "a removed creator still listed is not a lag", "const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;", "const lagging = (lags || notListed.length > 0) && !contradicts && gaps.length === 0;"),
    E("F407", "a difference is always a lag, never a contradiction", "const differ = (text, lag) => { differs.push(text); if (lag) lags = true; else contradicts = true; };", "const differ = (text, lag) => { differs.push(text); lags = true; };"),
    E("F408", "a term that reads as neither the old nor the requested value is a lag", "const term = (text, now, was) => commission.push({ text, lag: now === was });", "const term = (text, now, was) => commission.push({ text, lag: true });"),
    E("F409", "an end that reads as neither the old nor the requested one is a lag", "row.endTime === e.curEnd);", "true);"),
    E("F501", "a fixed -> double edit with a list gets the \"clear it in the page\" note", "if (e.cur.type === TYPE.double && (e.adChanged || e.adDropped !== null)) {", "if ((e.adChanged || e.adDropped !== null)) {"),
    E("F601", "a pending commission adjustment of the row is not warned about", "if (final !== null && final.type !== TYPE.ladder && (row.pendingCos !== null || row.pendingCosAd !== null)) {", "if (false) {"),
    E("F602", "a pending adjustment that is gone is not noticed", "if (f.type !== TYPE.ladder && pendingBefore !== null && !e.valuesChanged && pendingNow !== pendingBefore) {", "if (false) {"),
    E("F603", "a pending adjustment that is gone is held against a write that changed the commission", "if (f.type !== TYPE.ladder && pendingBefore !== null && !e.valuesChanged && pendingNow !== pendingBefore) {", "if (f.type !== TYPE.ladder && pendingBefore !== null && pendingNow !== pendingBefore) {"),
    E("F604", "a pending adjustment that was there before explains a commission that is not applied", "if (commission.length > 0 && pendingNow !== null && pendingNow !== pendingBefore) {", "if (commission.length > 0 && pendingNow !== null) {"),
    E("F901", "the plan may hold two targets", "maxTargets: 1, restorable: false,", "maxTargets: 2, restorable: false,"),
    E("F902", "the write is taken for restorable (the base fills a restore of its own)", "maxTargets: 1, restorable: false,", "maxTargets: 1, restorable: true,"),
    E("F903", "nothing is watched", "watchFields: ['strategyId', 'kind'], expectFields: ['status'],", "watchFields: [], expectFields: ['status'],"),
    E("F904", "a change of the status is not expected", "watchFields: ['strategyId', 'kind'], expectFields: ['status'],", "watchFields: ['strategyId', 'kind'], expectFields: [],"),
    E("F905", "a change of the status is a side effect", "watchFields: ['strategyId', 'kind'], expectFields: ['status'],", "watchFields: ['strategyId', 'kind', 'status'], expectFields: [],"),
];

/**
 * @param {string[]} argv  the options of tools/w0-tools-mutants.mjs
 * @param {{ mutants?: object[] }} [deps] another table (tests); the command line passes none
 */
export async function main(argv, deps = {}) {
    return runMutants(argv, { mutants: deps.mutants ?? MUTANTS });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}

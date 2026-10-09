#!/usr/bin/env node
// tools/qc-create-precheck-mutants.mjs — hand-written mutants of the product picker's check (src/commands/qianchuan/product-precheck.mjs and the places where plan-create-uni-product and
// plan-edit-products call it), and the runner that applies them one at a time to scratch copies.
//
//   node tools/qc-create-precheck-mutants.mjs                       run every mutant (3 at a time)
//   node tools/qc-create-precheck-mutants.mjs --only M01,C03        some of them
//   node tools/qc-create-precheck-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/qc-create-precheck-mutants.mjs --list                the table, nothing is run
//   node tools/qc-create-precheck-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// The runner is the one of tools/w0-tools-mutants.mjs (see its header): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and
// nothing is run); it is applied to a scratch copy of this working tree — in a directory under the temporary folder, never in the working tree — and the test files below are run against it with
// the hermetic loader; a failing run (or a timeout) means the mutant was KILLED. A mutant that SURVIVES must carry `explained` (why the change cannot be seen by a test: an equivalent change, or a
// second layer that holds). Run it under `nice -n 15`.
//
// The tests that hold each mutant: the three files of the check itself (the shared module, the create command, the edit command), the differential against main 5dcba61 and the older tests
// of the two commands whose reads the check changed.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runMutants } from './w0-tools-mutants.mjs';

const MODULE = 'src/commands/qianchuan/product-precheck.mjs';
const CREATE = 'src/commands/qianchuan/plan-create-uni-product.mjs';
const EDIT = 'src/commands/qianchuan/plan-edit-products.mjs';
const FORM = 'src/commands/qianchuan/edit-form-write.mjs';
const PICKER = 'src/commands/qianchuan/product-picker.mjs';
const CREATE_READS = 'src/commands/qianchuan/create-reads.mjs';
const EDIT_READS = 'src/commands/qianchuan/edit-form-reads.mjs';

export const TESTS = [
    'test/qianchuan-product-precheck.test.mjs',
    'test/qianchuan-create-precheck.test.mjs',
    'test/qianchuan-edit-products-precheck.test.mjs',
    'test/qianchuan-precheck-differential.test.mjs',
    'test/qianchuan-create-uni-product.test.mjs',
    'test/qianchuan-plan-edit-products.test.mjs',
];

/** [id, what the change does, find, replace, explained?] */
const m = (file) => (id, what, find, replace, explained) => ({ id, file, tests: TESTS, what, find, replace, explained });
const M = m(MODULE);
const C = m(CREATE);
const E = m(EDIT);
const F = m(FORM);
const P = m(PICKER);
const R = m(CREATE_READS);
const S = m(EDIT_READS);

export const MUTANTS = [
    // ---- src/commands/qianchuan/product-precheck.mjs: the lookup
    M('M01', 'the lookup ticks 「只看未投放商品」: a product with a plan is left out of the answer instead of listed with its reason', `singleVideoAuth: setup.singleVideoAuth, undeliveredOnly: false,`, `singleVideoAuth: setup.singleVideoAuth, undeliveredOnly: true,`),
    M('M02', 'the lookup searches for nothing', `page: 1, pageSize: LOOKUP_PAGE_SIZE, keyword: id, awemeId,`, `page: 1, pageSize: LOOKUP_PAGE_SIZE, keyword: '', awemeId,`),
    M('M03', 'the lookup asks 10 rows, not the 30 of the drawer\'s first request', `export const LOOKUP_PAGE_SIZE = 30;`, `export const LOOKUP_PAGE_SIZE = 10;`),
    M('M04', 'the lookup is made without the 抖音号', `keyword: id, awemeId, singleVideoAuth: setup.singleVideoAuth,`, `keyword: id, awemeId: '', singleVideoAuth: setup.singleVideoAuth,`),
    M('M05', 'the 星选 flag of the account does not reach the lookup', `needCosRatio: setup.needCosRatio, needRelatedStarTask: setup.needRelatedStarTask, tab: setup.tab,`, `needCosRatio: setup.needCosRatio, needRelatedStarTask: false, tab: setup.tab,`),
    M('M06', 'the single-video authorization of the 抖音号 does not reach the lookup', `singleVideoAuth: setup.singleVideoAuth, undeliveredOnly: false,`, `singleVideoAuth: false, undeliveredOnly: false,`),
    M('M07', 'the 官方 抖音号 is read as an unofficial one when the page chooses its authorization sentence', `projectRow(hits[0], { official: setup.official }, \`\${what} row\`)`, `projectRow(hits[0], { official: false }, \`\${what} row\`)`),
    M('M08', 'the first row of the answer is taken for the product, whatever its id', `const hits = answer.held.filter((h) => h.product.id === id);`, `const hits = answer.held.slice(0, 1);`),
    M('M09', 'a product listed twice in one answer is accepted (the first row counts)', `if (hits.length > 1) throw schemaMismatch(what, \`the product is listed \${hits.length} times in one answer\`);`, ``),
    M('M10', 'a product the picker does not list is let through: it simply is not looked at', `for (const id of ids) picks.push(await readPick(t, account, check, id));`, `for (const id of ids) { try { picks.push(await readPick(t, account, check, id)); } catch (error) { if (error.code !== 'PRODUCT_NOT_FOUND') throw error; } }`),
    M('M11', 'the lookups are made all at once', `for (const id of ids) picks.push(await readPick(t, account, check, id));`, `picks.push(...await Promise.all(ids.map((id) => readPick(t, account, check, id))));`),
    M('M12', 'the platform\'s reasons for a product it does not list are not quoted', `const said = reasons.length\n        ?`, `const said = false\n        ?`),
    M('M13', 'an account or 抖音号 whose drawer is another request is let through', `if (!setup.modelled.ok) {`, `if (false) {`),
    M('M14', 'the start-up answers are not looked at: the flags of the account are the page\'s defaults', `const setup = pickerSetup(pickerFactsOf(info, white), awemeRow);`, `const setup = pickerSetup({ ecpAccountType: 1, flags: {} }, awemeRow);`),
    // ---- the verdict
    M('M15', 'an unavailable product does not block the plan', `if (!row.available) blocked.push(blockedText(pick));`, `if (false) blocked.push(blockedText(pick));`),
    M('M16', 'a product held by the 全店托管 plan blocks the plan (the page lets the operator pick it)', `if (!row.available) blocked.push(blockedText(pick));`, `if (!row.available || row.reason?.kind === 'shop-plan') blocked.push(blockedText(pick));`),
    M('M17', 'a product held by the 全店托管 plan is not said', `else if (row.reason?.kind === 'shop-plan') takeover.push(pick.id);`, `else if (row.reason?.kind === 'shop-plan') void pick.id;`),
    M('M18', 'the page\'s sentence under an unavailable product is not quoted', `const words = row.reason?.text ?? null;`, `const words = null;`),
    M('M19', 'the 控成本 and the 放量 plan are swapped in the text that names the plans', `[['custom', '控成本'], ['nobid', '放量'], ['overall', '乘方']]`, `[['custom', '放量'], ['nobid', '控成本'], ['overall', '乘方']]`),
    M('M20', 'the 乘方 plan is not named', `[['custom', '控成本'], ['nobid', '放量'], ['overall', '乘方']]`, `[['custom', '控成本'], ['nobid', '放量']]`),
    M('M21', 'a sentence the page writes without graying the row is not said', `else if (row.reason) hints.push(`, `else if (false) hints.push(`),
    M('M22', 'a row without isCreateRoi2Limit (the check is blind to the plans of that product) is not said', `if (row.available && row.flags.isCreateRoi2Limit === null) {`, `if (false) {`),
    M('M23', 'the report of a product carries its title', `id, available: row.available, unavailableBecause: row.unavailableBecause, reason: row.reason,`, `id, name: row.name, available: row.available, unavailableBecause: row.unavailableBecause, reason: row.reason,`),
    M('M24', 'the report carries the shop\'s authorization status of nothing (it is dropped)', `shopAuthorization: row.shopAuthorization, grayOut: row.grayOut, flags: row.flags,`, `grayOut: row.grayOut, flags: row.flags,`),
    // ---- the second round
    M('M25', 'the second round does not refuse a product that has become unavailable', `if (judged.blocked.length) return \`the product picker, read again immediately before the send, marks a product unavailable:`, `if (false) return \`the product picker, read again immediately before the send, marks a product unavailable:`),
    M('M26', 'the second round does not refuse a product newly held by the 全店托管 plan', `if (newlyHeld.length) {`, `if (false) {`),
    M('M27', 'the second round refuses every held product, also those announced in the first', `const newlyHeld = judged.takeover.filter((id) => !first.takeover.includes(id));`, `const newlyHeld = judged.takeover;`),
    M('M28', 'the second round forgets to record what it saw', `first.report.beforeSend = { listProducts: first.ids.length,`, `void { listProducts: first.ids.length,`),
    M('M29', 'the first round reports 「只看未投放商品」 as ticked', `listProducts: ids.length, undeliveredOnly: false,`, `listProducts: ids.length, undeliveredOnly: true,`),
    M('M37', 'a plan named in an available row (the flag is not true) is not said', `if (row.available && plansText(row.existingPlans) !== '') {`, `if (false) {`),
    M('M30', 'the second round asks the first product only', `const picks = await readPicks(t, account, first.check, first.ids);\n    const judged = judgePicks(picks);\n    first.report.beforeSend`, `const picks = await readPicks(t, account, first.check, first.ids.slice(0, 1));\n    const judged = judgePicks(picks);\n    first.report.beforeSend`),
    M('M31', 'the report counts one lookup whatever the number of products', `report: { asked: true, tab: 'All4Fxg (全部)', listProducts: ids.length,`, `report: { asked: true, tab: 'All4Fxg (全部)', listProducts: 1,`),
    M('M32', 'the report drops the page\'s words', `reason: row.reason, inShopPlan: row.inShopPlan, existingPlans: row.existingPlans,`, `reason: null, inShopPlan: row.inShopPlan, existingPlans: row.existingPlans,`),
    M('M33', 'the takeover sentence says "it" for any number of products', `so this plan takes \${ids.length === 1 ? 'it' : 'them'} over`, `so this plan takes it over`),
    M('M34', 'a stop for another drawer does not say that nothing was written', `; no write was sent\`, {`, `\`, {`),
    M('M35', 'the platform\'s reasons are joined with a comma', `.join(' | ')}.\`\n        : '';`, `.join(', ')}.\`\n        : '';`),
    M('M36', 'the pre-send refusal for an unavailable product does not say that nothing was sent', `\${judged.blocked.join('; ')}; nothing was sent\`;`, `\${judged.blocked.join('; ')}\`;`),
    M('M38', 'the second round names only the first unavailable product', `\${judged.blocked.join('; ')}; nothing was sent\`;`, `\${judged.blocked[0]}; nothing was sent\`;`),
    M('M39', 'the help does not say that a product newly held in the second round stops the run', `The one exception is the second round:`, `There is no exception:`),
    M('M40', 'the evidence does not cite the sweep that showed unavailable products on the wire', ` (docs/VALIDATION.md section 36)`, ``),
    // ---- plan-create-uni-product.mjs
    C('C01', 'the create command never asks the picker', `const picker = pickerWhy !== null ? null : await consultPicker(`, `const picker = true ? null : await consultPicker(`),
    C('C02', 'the picker\'s blocks do not reach the verdict', `if (picker !== null) blocked.push(...picker.blocked);`, ``),
    C('C03', 'the second round before the send is not made', `const reason = await reconsultPicker(t, account, picker);`, `const reason = null;`),
    C('C04', 'the second round\'s refusal is not honoured', `if (reason !== null) return { reason };`, `if (reason !== null) return null;`),
    C('C05', 'a product get-product-detail does not know is asked of the picker too', `const foundIds = products.filter((p) => p.found).map((p) => p.id);`, `const foundIds = products.map((p) => p.id);`),
    C('C06', 'the picker is asked although the 抖音号 was not found', `if (awemeRow === null) pickerWhy =`, `if (false) pickerWhy =`),
    C('C07', 'the picker is asked although get-product-detail found nothing', `else if (foundIds.length === 0) pickerWhy =`, `else if (false) pickerWhy =`),
    C('C08', 'the takeover is not said on stderr before the send', `if (picker !== null && picker.takeover.length > 0) ctx.note?.(\`note: \${effects[1]}\`);`, ``),
    C('C09', 'the picker\'s hints do not reach the caveats', `hints: picker?.hints ?? [] });`, `hints: [] });`),
    C('C10', 'platformEffects does not know what the picker read', `const effects = platformEffects({ picker });`, `const effects = platformEffects();`),
    C('C11', 'the result does not show what the picker read', `picker: picker === null ? { asked: false, why: pickerWhy } : picker.report,`, ``),
    C('C12', 'a product held by the 全店托管 plan blocks the create', `if (picker !== null) blocked.push(...picker.blocked);`, `if (picker !== null) blocked.push(...picker.blocked, ...picker.takeover);`),
    C('C13', 'the sentence about the takeover is the same whether or not a product is held', `picker === null ? TAKEOVER_NOT_READ_WORDS : picker.takeover.length > 0 ? takeoverWords(picker.takeover) : NO_TAKEOVER_WORDS,`, `picker === null ? TAKEOVER_NOT_READ_WORDS : NO_TAKEOVER_WORDS,`),
    C('C15', 'the picker\'s blocks come after the name\'s in the verdict', `if (picker !== null) blocked.push(...picker.blocked);\n        if (nameTaken) blocked.push('计划名称重复，请修改');`, `if (nameTaken) blocked.push('计划名称重复，请修改');\n        if (picker !== null) blocked.push(...picker.blocked);`),
    C('C16', 'the picker is read again BEFORE the gates, not after the ROI cap', `const reason = submitGateRefusal(await readSubmitGates(t, account, { page: 'product', facts }), facts);\n                if (reason) return { reason };`, `if (picker !== null) { const again = await reconsultPicker(t, account, picker); if (again !== null) return { reason: again }; }\n                const reason = submitGateRefusal(await readSubmitGates(t, account, { page: 'product', facts }), facts);\n                if (reason) return { reason };`),
    C('C17', 'the lookups are made with the plan\'s name where the 抖音号 belongs', `{ awemeId: req.aweme, awemeRow, info: startUp.info,`, `{ awemeId: req.name, awemeRow, info: startUp.info,`),
    C('C14', 'the two start-up answers are not kept for the picker', `const facts = await readAccountFacts(t, account, startUp);`, `const facts = await readAccountFacts(t, account);`),
    // ---- plan-edit-products.mjs and the whole-form run
    E('E01', 'the edit asks the picker for every product of the new list, the kept ones too', `const foundIds = products.filter((p) => p.found).map((p) => p.id);`, `const foundIds = delta(target.change, currentIds(c.facts)).next;`),
    E('E02', 'the picker\'s blocks do not reach the edit\'s verdict', `if (c.extra.picker) reasons.push(...c.extra.picker.blocked);`, ``),
    E('E03', 'the edit makes no second round before the send', `preSend: async (t, account, target, c) => (c.extra.picker ? reconsultPicker(t, account, c.extra.picker) : null),`, `preSend: async () => null,`),
    E('E04', 'the edit says that no product is held whatever the picker read', `picker === null ? TAKEOVER_NOT_READ_WORDS : picker.takeover.length > 0 ? takeoverWords(picker.takeover) : NO_TAKEOVER_WORDS`, `picker === null ? TAKEOVER_NOT_READ_WORDS : NO_TAKEOVER_WORDS`),
    E('E05', 'the edit\'s result does not show what the picker read', `const report = added.length === 0 ? undefined :`, `const report = true ? undefined :`),
    E('E06', 'the picker\'s hints do not reach the edit\'s notes', `...(c.extra.picker?.hints ?? []).map((hint) => \`product picker: \${hint}\`),`, ``),
    E('E08', 'the edit looks a product up with the plan\'s id where the 抖音号 belongs', `{ awemeId: c.aweme.userId, awemeRow: c.aweme,`, `{ awemeId: target.id, awemeRow: c.aweme,`),
    E('E09', 'the edit says something about the takeover even when nothing is added', `if (delta(target.change, currentIds(c.facts)).added.length > 0) {\n            const picker`, `if (true) {\n            const picker`),
    E('E07', 'the edit asks the picker although nothing was found by get-product-detail', `const picker = foundIds.length > 0\n            ?`, `const picker = true\n            ?`),
    E('E10', 'the edit command\'s help says its second round is made after the gates (it is made ahead of the last re-reads of the plan)', `again: 'immediately before the send, ahead of the last re-reads of the plan and of its excluded materials (those two stay the last reads before the send)',`, `again: 'immediately before the send, after the gates',`),
    F('F01', 'the whole-form run never calls the command\'s own last read', `if (typeof spec.preSend !== 'function') return null;`, `return null;`),
    F('F04', 'the plan and its excluded materials are read although the command\'s own last read has already refused', `const why = (await ownLastRead()) ?? (await freshnessReads());`, `const why = [await ownLastRead(), await freshnessReads()].find((reason) => reason !== null) ?? null;`),
    F('F05', 'the command\'s own last read is made AFTER the plan and its excluded materials: its requests (one per product) stand between the freshness reads and the send', `const why = (await ownLastRead()) ?? (await freshnessReads());`, `const why = (await freshnessReads()) ?? (await ownLastRead());`),
    F('F06', 'a reason of the command\'s own last read is not honoured', `const why = (await ownLastRead()) ?? (await freshnessReads());`, `const why = (await ownLastRead(), await freshnessReads());`),
    F('F02', 'the whole-form run drops the report of the command\'s reads', `if (c.extra.report !== undefined) Object.assign(reads, c.extra.report);`, ``),
    F('F03', 'the whole-form run does not keep the start-up answers', `c.accountFacts = await readEditAccountFacts(t, account, c.startUp);`, `c.accountFacts = await readEditAccountFacts(t, account);`),
    // ---- the shared reads
    P('P01', 'the whitelist flags are not part of the picker\'s facts', `return { ecpAccountType: accountTypeOf(info), flags: flagsOf(white) };\n}`, `return { ecpAccountType: accountTypeOf(info), flags: {} };\n}`),
    P('P02', 'an account without a type is not refused', `if (!Number.isSafeInteger(type)) throw wrong(INFO_WHAT, 'accountInfo.ecpAccountType', type, 'an integer');`, ``),
    R('R01', 'readAccountFacts does not hand over user/info\'s data', `if (keep !== null) keep.info = info;`, ``),
    R('R02', 'readAccountFacts does not hand over get-whitelist\'s data', `if (keep !== null) keep.white = white;`, ``),
    S('S01', 'readEditAccountFacts does not hand over user/info\'s data', `if (keep !== null) keep.info = info;`, ``),
    S('S02', 'readEditAccountFacts does not hand over get-whitelist\'s data', `if (keep !== null) keep.white = white;`, ``),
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

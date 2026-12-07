#!/usr/bin/env node
// tools/qc-overall-create-mutants.mjs — hand-written mutants of `qianchuan plan-create-overall-product` (the 商品乘方 create of the multi-抖音号 form): the body builder, the reads, the picker pre-check, the
// read-back, the command and the pause kind it added to pause-after-create.mjs — and the runner that applies them one at a time to scratch copies.
//
//   node tools/qc-overall-create-mutants.mjs                       run every mutant (3 at a time)
//   node tools/qc-overall-create-mutants.mjs --only O01,K03        some of them
//   node tools/qc-overall-create-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/qc-overall-create-mutants.mjs --list                the table, nothing is run
//   node tools/qc-overall-create-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// A mutant is a change of ONE exact piece of one source file (`find` must occur exactly once in the file, else the mutant is BAD and nothing is run) that weakens ONE rule. It is applied to a scratch copy
// of this working tree — in a directory under the temporary folder, never in the working tree — and the test files named for it are run against it with the hermetic loader; a failing run (or a timeout)
// means the mutant was KILLED, and the first failing test is the one that killed it. A mutant that SURVIVES must carry `explained` (why the change cannot be seen by a test: an equivalent change, or a second
// layer that holds) — a survivor without one is reported as UNEXPLAINED and the run ends with exit 1, and so does an explained mutant that gets killed (the explanation is stale). Every run of a test uses an
// environment that cannot reach the debugging port of Chrome or a session. Run it under `nice -n 15`. The runner is the one of tools/qc-overall-upgrade-mutants.mjs (and tools/w0-tools-mutants.mjs).
//
// The ids: O the body builder (create-body-overall.mjs), R the reads (create-reads-overall.mjs), K the picker pre-check (create-picker-overall.mjs), L the plan listings and their comparison
// (create-listings-overall.mjs, the patient read of the listings after the create included), B the read-back (create-readback-overall.mjs), C the
// command (plan-create-overall-product.mjs), P the pause kind (pause-after-create.mjs), D the 全域 create's own body (create-body.mjs, which this work must not change: the differential test holds it),
// W the announcement of a wait past the shared ones (read-back.mjs announcingPause), T the batch command's own rules about walls, the interrupt and the one comparison (plan-create-batch.mjs), Y the read-retry
// scope (src/read-retry.mjs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Q = 'src/commands/qianchuan/';
const BODY = 'test/qianchuan-create-overall-body.test.mjs';
const DIFF = 'test/qianchuan-create-overall-differential.test.mjs';
const READS = 'test/qianchuan-create-overall-reads.test.mjs';
const PICKER = 'test/qianchuan-create-overall-picker.test.mjs';
const READBACK = 'test/qianchuan-create-overall-readback.test.mjs';
const LISTINGS_TEST = 'test/qianchuan-create-overall-listings.test.mjs';
const PAUSEKIND = 'test/qianchuan-create-overall-pause-kind.test.mjs';
const COMMAND = 'test/qianchuan-create-overall-command.test.mjs';
const WRITES = 'test/qianchuan-create-overall-writes.test.mjs';
const PAUSE = 'test/qianchuan-create-overall-pause.test.mjs';
const PATIENCE = 'test/qianchuan-create-overall-patience.test.mjs';
const CLOSING = 'test/qianchuan-create-overall-closing.test.mjs';
const FAILING = 'test/qianchuan-create-overall-failing-read.test.mjs';
const LONGWAIT = 'test/qianchuan-create-overall-longwait.test.mjs';
const PERLISTING = 'test/qianchuan-create-overall-perlisting.test.mjs';
const SETTLE = 'test/qianchuan-create-batch-overall-settle.test.mjs';
const PERBATCH = 'test/qianchuan-create-batch-overall-perbatch.test.mjs';
const WALL = 'test/qianchuan-create-batch-overall-wall.test.mjs';
const FINAL = 'test/qianchuan-create-batch-overall-final.test.mjs';
const RETRIES = 'test/qianchuan-create-batch-overall-retries.test.mjs';
const READRETRY = 'test/read-retry.test.mjs';
const PAC ='test/qianchuan-pause-after-create.test.mjs';
const PAC_KINDS = 'test/qianchuan-pause-after-create-kinds.test.mjs';
const PAC_WORDS = 'test/qianchuan-pause-after-create-words.test.mjs';
const UNI_BODY = 'test/qianchuan-create-body.test.mjs';

export const TESTS = Object.freeze([BODY, DIFF, READS, PICKER, LISTINGS_TEST, READBACK, PAUSEKIND, COMMAND, WRITES, PAUSE, PATIENCE, CLOSING, FAILING, LONGWAIT, PERLISTING, SETTLE, PERBATCH, WALL, FINAL, RETRIES, READRETRY, PAC, PAC_KINDS, PAC_WORDS, UNI_BODY]);

/** [file, tests, id, what the change does, find, replace, explained?] */
const M = (file, tests) => (id, what, find, replace, explained) => ({ id, file: `${Q}${file}`, tests, what, find, replace, explained });
const O = M('create-body-overall.mjs', [BODY, COMMAND]);
const R = M('create-reads-overall.mjs', [READS, COMMAND]);
const K = M('create-picker-overall.mjs', [PICKER, COMMAND]);
const L = M('create-listings-overall.mjs', [LISTINGS_TEST, READBACK, COMMAND, PATIENCE, CLOSING, FAILING, LONGWAIT, PERLISTING]);
// the rows a batch of 商品乘方 plans expects (settled by the count of the rows, the comparison made once for the batch): the batch's own tests kill these
const LS = M('create-listings-overall.mjs', [SETTLE, PERBATCH, LISTINGS_TEST, PATIENCE]);
const B = M('create-readback-overall.mjs', [READBACK, COMMAND, WRITES, PATIENCE, CLOSING, FAILING, LONGWAIT, PERLISTING]);
const C = M('plan-create-overall-product.mjs', [COMMAND, WRITES, PAUSE, PATIENCE, CLOSING, FAILING, LONGWAIT]);
const P = M('pause-after-create.mjs', [PAUSEKIND, PAUSE, PAC, PAC_KINDS, PAC_WORDS]);
const D = M('create-body.mjs', [DIFF, UNI_BODY]);
const W = M('read-back.mjs', [PATIENCE, COMMAND, LONGWAIT]);
// the batch of 商品乘方 plans (2026-10-16): the command that runs the targets and makes the one comparison (T), and the scope that asks a READ again (Y, in src/)
const T = M('plan-create-batch.mjs', [WALL, FINAL, PERBATCH, RETRIES]);
const Y = (id, what, find, replace, explained) => ({ id, file: 'src/read-retry.mjs', tests: [READRETRY, RETRIES], what, find, replace, explained });

export const MUTANTS = [
    // ---- create-body-overall.mjs: the constants, the pairs, the decisions
    O('O01', 'the form is the single-抖音号 form', `export const FORM_PATH = '/uni-creation/overall-product-multi';`, `export const FORM_PATH = '/uni-creation/overall-product';`),
    O('O02', 'the entry tag is another word', `export const ENTER_FROM_INSIDE = 'promotion_overall_header_create';`, `export const ENTER_FROM_INSIDE = 'promotion_overall_header_creat';`),
    O('O03', 'the cost items are [3] alone', `export const COST_ITEMS = Object.freeze([3, 4]);`, `export const COST_ITEMS = Object.freeze([3]);`),
    O('O04', 'a plan may hold 31 products', `export const MAX_PRODUCTS = 30;`, `export const MAX_PRODUCTS = 31;`),
    O('O05', 'a product may have 31 抖音号', `export const MAX_AWEME_PER_PRODUCT = 30;`, `export const MAX_AWEME_PER_PRODUCT = 31;`),
    O('O06', '--aigc omit is not a choice', `Object.freeze(['auto', 'on', 'off', 'omit']);`, `Object.freeze(['auto', 'on', 'off']);`),
    O('O07', 'the pairs are not grouped by product (a group per pair)', `let group = groups.find((g) => g.productId === pair.productId);`, `let group;`),
    O('O08', 'a pair\'s null channel is dropped on the way into the groups', `group.awemes.push({ uid: pair.awemeUid, channelInfo: pair.channelInfo });`, `group.awemes.push({ uid: pair.awemeUid, channelInfo: pair.channelInfo ?? undefined });`),
    O('O09', 'the page\'s tH without its (redundant) "not both" clause', `return unlimited || (relaxation && !both);`, `return unlimited || relaxation;`,
        'the page\'s own expression is redundant: `both` is true only when `unlimited` is, and then `unlimited ||` already holds, so `relaxation && !both` and `relaxation` give the same tH in every case (the comparison is exhaustive: 8 flag combinations)'),
    O('O10', 'tH reads uni_material_unlimited alone', `return unlimited || (relaxation && !both);`, `return unlimited;`),
    O('O11', 'tH reads the relaxation clause alone', `return unlimited || (relaxation && !both);`, `return relaxation && !both;`),
    O('O12', 'AIGC auto without the switch sends false', `        return { value: null, blocked: null, caveat: null };\n    }\n    if (requested === 'omit') {`, `        return { value: false, blocked: null, caveat: null };\n    }\n    if (requested === 'omit') {`),
    O('O13', 'AIGC on without the switch is not blocked', `        if (requested === 'on') {\n            return { value: null, blocked:`, `        if (false) {\n            return { value: null, blocked:`),
    O('O14', 'AIGC off without the switch sends false', `        if (requested === 'off') {\n            return {\n                value: null, blocked: null,`, `        if (requested === 'off') {\n            return {\n                value: false, blocked: null,`),
    O('O15', 'AIGC omit with the switch sends true', `    if (requested === 'omit') {\n        return {\n            value: null, blocked: null,`, `    if (requested === 'omit') {\n        return {\n            value: true, blocked: null,`),
    O('O16', 'AIGC on with no 官方 or 自运营 抖音号 is not blocked', `        if (officialOrSelf !== true) {\n            return {`, `        if (false) {\n            return {`),
    O('O17', 'AIGC auto is always true', `return { value: officialOrSelf === true, blocked: null, caveat: null };`, `return { value: true, blocked: null, caveat: null };`),
    O('O18', 'AIGC off sends true', `if (requested === 'off') return { value: false, blocked: null, caveat: null };`, `if (requested === 'off') return { value: true, blocked: null, caveat: null };`),
    O('O19', 'AIGC on sends false', `        return { value: true, blocked: null, caveat: null };\n    }\n    if (requested === 'off') return`, `        return { value: false, blocked: null, caveat: null };\n    }\n    if (requested === 'off') return`),
    O('O20', 'the trace always carries the tag (the React table\'s null becomes the Vue tag)', `JSON.stringify(entryTag === null ? { aavid } : { aavid, enter_from_inside: entryTag })`, `JSON.stringify({ aavid, enter_from_inside: entryTag ?? ENTER_FROM_INSIDE })`),
    O('O21', 'the trace lists the tag before the aavid', `{ aavid, enter_from_inside: entryTag }`, `{ enter_from_inside: entryTag, aavid }`),
    O('O22', 'the trace never carries the tag', `entryTag === null ? { aavid } : { aavid, enter_from_inside: entryTag }`, `{ aavid }`),
    O('O23', 'the two tables\' tags are swapped', `    if (table === 'vue') return ENTER_FROM_INSIDE;\n    if (table === 'react') return null;`, `    if (table === 'vue') return null;\n    if (table === 'react') return ENTER_FROM_INSIDE;`),
    O('O24', 'a table that is neither is taken for the React one', `    if (table === 'react') return null;\n    throw new TypeError(`, `    if (table === 'react') return null;\n    return null; new TypeError(`),
    O('O25', 'the builder takes an entryTag that is not text', `if (p.entryTag !== null && !(typeof p.entryTag === 'string' && p.entryTag !== '')) throw badInput(`, `if (false) throw badInput(`),
    O('O26', 'the base fragment takes an entryTag that is not text', `if (entryTag !== null && !(typeof entryTag === 'string' && entryTag !== '')) throw new TypeError(`, `if (false) throw new TypeError(`),
    O('O27', 'the Content of orderSourceTag is the single form\'s path', `Platform: 1, Category: 0, Content: formPath, Name: '', CreateTemplate: 0,`, `Platform: 1, Category: 0, Content: '/uni-creation/overall-product', Name: '', CreateTemplate: 0,`),
    O('O28', 'the plan is a 全域 plan (adlabScene 0)', `enableAutoManage: true, adlabScene: ADLAB_SCENE_OVERALL },`, `enableAutoManage: true, adlabScene: 0 },`),
    O('O29', 'the plan is a 直播 plan (marGoal 2)', `marGoal: MAR_GOAL_PRODUCT, campaignScene: CAMPAIGN_SCENE_NON_SCENE,`, `marGoal: 2, campaignScene: CAMPAIGN_SCENE_NON_SCENE,`),
    O('O30', 'the body carries an aavid key', `            orderChannel: ORDER_CHANNEL_PC,\n            // module 4127`, `            orderChannel: ORDER_CHANNEL_PC, aavid,\n            // module 4127`),
    O('O31', 'enableComment is false', `creativeSetting: { enableComment: true } } }],`, `creativeSetting: { enableComment: false } } }],`),
    O('O32', 'the product tags are dropped', `productTagList: rows.reduce((acc, r) => { acc[r.id] = r.tags; return acc; }, {})`, `productTagList: {}`),
    O('O33', 'the products come in reverse order', `productIDs: rows.map((r) => r.id),`, `productIDs: rows.map((r) => r.id).reverse(),`),
    O('O34', 'an entry says isUserEdit true', `isUserEdit: false,`, `isUserEdit: true,`),
    O('O35', 'deleteProductMaterials is true', `...(deleteProductMaterials ? { deleteProductMaterials: false } : {}),`, `...(deleteProductMaterials ? { deleteProductMaterials: true } : {}),`),
    O('O36', 'deleteProductMaterials is always sent', `...(deleteProductMaterials ? { deleteProductMaterials: false } : {}),`, `...{ deleteProductMaterials: false },`),
    O('O37', 'channelInfo comes after isUserEdit', `...(aweme.channelInfo === undefined ? {} : { channelInfo: aweme.channelInfo }), isUserEdit: false,`, `isUserEdit: false, ...(aweme.channelInfo === undefined ? {} : { channelInfo: aweme.channelInfo }),`),
    O('O38', 'channelInfo is never sent', `...(aweme.channelInfo === undefined ? {} : { channelInfo: aweme.channelInfo }), isUserEdit: false,`, `isUserEdit: false,`),
    O('O39', 'an entry\'s creative names the placeholder, not the 抖音号', `creativeSetting: { iesCoreUserId: aweme.uid, creativeSource: '', hideInAweme: true },`, `creativeSetting: { iesCoreUserId: '1', creativeSource: '', hideInAweme: true },`),
    O('O40', 'an entry\'s creativeSource is not empty', `iesCoreUserId: aweme.uid, creativeSource: '', hideInAweme: true }`, `iesCoreUserId: aweme.uid, creativeSource: 'x', hideInAweme: true }`),
    O('O41', 'an entry says hideInAweme false', `creativeSource: '', hideInAweme: true }`, `creativeSource: '', hideInAweme: false }`),
    O('O42', 'an entry\'s procedural creative lacks blockImageMaterials', `blockVideoMaterial: [], blockImageMaterials: [] },`, `blockVideoMaterial: [] },`),
    O('O43', 'the form\'s hideInAweme is false', `hideInAweme: entries.some((e) => e.createCreativeInfo.creativeSetting.hideInAweme)`, `hideInAweme: false`),
    O('O44', 'boundUserID repeats a 抖音号 shared by two products', `const userIds = [...new Set(groups.flatMap((g) => g.awemes.map((a) => a.uid)))];`, `const userIds = groups.flatMap((g) => g.awemes.map((a) => a.uid));`),
    O('O45', 'the plan is not marked multi-抖音号', `autoManageCmd: { noAwemeUID: false, isMultiAwemeUID: true },`, `autoManageCmd: { noAwemeUID: false, isMultiAwemeUID: false },`),
    O('O46', 'the plan is marked 商城-only (noAwemeUID)', `autoManageCmd: { noAwemeUID: false, isMultiAwemeUID: true },`, `autoManageCmd: { noAwemeUID: true, isMultiAwemeUID: true },`),
    O('O47', 'the placeholder is the first 抖音号, not "1"', `deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: '1' }, createCreativeInfo: { creativeSetting: { iesCoreUserId: '1' } } }],`, `deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: userIds[0] }, createCreativeInfo: { creativeSetting: { iesCoreUserId: '1' } } }],`),
    O('O48', 'the auto-pull switch is sent on', `data: { deliveryCmds: [{ promotionObjectCmd: { autoAwemeMaterial: false, blockAwemeUidList: [] } }] } };`, `data: { deliveryCmds: [{ promotionObjectCmd: { autoAwemeMaterial: true, blockAwemeUidList: [] } }] } };`),
    O('O49', 'the shipping insurance key is another', `{ smartShippingInsuranceMode: mode }`, `{ smartShippingInsurance: mode }`),
    O('O50', 'the installment key is another', `{ smartInstallmentMode: mode }`, `{ smartInstallment: mode }`),
    O('O51', 'the star fragment merges before the AIGC one', `        label(fragmentAigc(p.aigc), 'EnableAigcCreativeCreateOrderForOverallProduct', 93653),\n        label(fragmentStarCreative(false), 'MultiAwemeEnableStarCreativeCreateOrderForOverallProduct', 79772),`, `        label(fragmentStarCreative(false), 'MultiAwemeEnableStarCreativeCreateOrderForOverallProduct', 79772),\n        label(fragmentAigc(p.aigc), 'EnableAigcCreativeCreateOrderForOverallProduct', 93653),`),
    O('O52', 'the materials fragment merges before the product one', `        fragmentProductsMulti(rows),\n        fragmentMultiMaterialsOverall(groups, { deleteProductMaterials: p.deleteProductMaterials }),`, `        fragmentMultiMaterialsOverall(groups, { deleteProductMaterials: p.deleteProductMaterials }),\n        fragmentProductsMulti(rows),`),
    O('O53', 'the shipping insurance merges before the coupon mode', `        fragmentQcpx(p.qcpx),\n        ...(shipping === null ? [] : [fragmentShippingInsurance(shipping)]),`, `        ...(shipping === null ? [] : [fragmentShippingInsurance(shipping)]),\n        fragmentQcpx(p.qcpx),`),
    O('O54', 'the name field is not merged (the clock\'s fallback stays)', `        fragmentOrderName(p.name),\n    ];`, `    ];`),
    O('O55', 'the builder lets one pair be named twice', `if (seen.has(key)) throw badInput(`, `if (false) throw badInput(`),
    O('O56', 'the builder takes 31 products', `if (groups.length > MAX_PRODUCTS) throw badInput(`, `if (groups.length > MAX_PRODUCTS + 1) throw badInput(`),
    O('O57', 'the builder takes 31 抖音号 under a product', `if (g.awemes.length > MAX_AWEME_PER_PRODUCT) throw badInput(`, `if (g.awemes.length > MAX_AWEME_PER_PRODUCT + 1) throw badInput(`),
    O('O58', 'the builder takes a product it has no row for', `if (row === undefined) throw badInput(`, `if (false) throw badInput(`),
    O('O59', 'the builder takes a budget of zero', `!/^[1-9]\\d*$/.test(p.budgetUnits)) throw badInput(`, `!/^\\d*$/.test(p.budgetUnits)) throw badInput(`),
    O('O60', 'the builder takes a coupon mode that is neither 1 nor 2', `if (p.qcpx !== 1 && p.qcpx !== 2) throw badInput(`, `if (false) throw badInput(`),
    O('O61', 'the builder takes an empty name', `if (typeof p.name !== 'string' || p.name.trim() === '') throw badInput(`, `if (false) throw badInput(`),
    O('O62', 'the builder takes an aigc that is not true, false or null', `if (p.aigc !== null && typeof p.aigc !== 'boolean') throw badInput(`, `if (false) throw badInput(`),
    O('O63', 'the builder takes an autoAweme that is not a boolean', `if (typeof p.autoAweme !== 'boolean') throw badInput(`, `if (false) throw badInput(`),
    O('O64', 'the builder takes a deleteProductMaterials that is not a boolean', `if (typeof p.deleteProductMaterials !== 'boolean') throw badInput(`, `if (false) throw badInput(`),
    O('O65', 'the builder takes no ROI goal', `if (!(typeof p.roi === 'number' ? Number.isFinite(p.roi) : typeof p.roi === 'string' && p.roi.trim() !== '')) throw badInput(`, `if (false) throw badInput(`),
    O('O66', 'the builder takes a shipping mode that is not a whole number', `if (!wholeOrNull(p.shippingInsuranceMode)) throw badInput(`, `if (false) throw badInput(`),
    O('O67', 'the builder takes an installment mode that is not a whole number', `if (!wholeOrNull(p.installmentMode)) throw badInput(`, `if (false) throw badInput(`),
    O('O68', 'the builder takes cost items that are not whole numbers', `if (!Array.isArray(costItems) || costItems.length === 0 || !costItems.every((n) => Number.isSafeInteger(n))) throw badInput(`, `if (false) throw badInput(`),
    O('O69', 'the builder takes no pair', `if (!Array.isArray(p.pairs) || p.pairs.length === 0) throw badInput(`, `if (false) throw badInput(`),
    O('O70', 'the builder takes a pair whose ids are not ids', `if (pair === null || typeof pair !== 'object' || !isId(pair.productId) || !isId(pair.awemeUid)) throw badInput(`, `if (false) throw badInput(`),
    O('O71', 'the builder takes no aavid', `if (typeof p.aavid !== 'string' || p.aavid === '') throw badInput(`, `if (false) throw badInput(`),
    O('O72', 'the builder takes products that are not a list', `if (!Array.isArray(p.products)) throw badInput(`, `if (false) throw badInput(`),
    O('O73', 'a null channel is dropped when the entry is built', `...(aweme.channelInfo === undefined ? {} : { channelInfo: aweme.channelInfo }), isUserEdit: false,`, `...(aweme.channelInfo === undefined || aweme.channelInfo === null ? {} : { channelInfo: aweme.channelInfo }), isUserEdit: false,`),
    O('O74', 'the grade comment says no create was ever sent', `This tool sent a 乘方 create TWICE (2026-10-10, docs/VALIDATION.md sections 49 and 51:`, `No 乘方 create was ever sent by this tool (2026-10-10, docs/VALIDATION.md sections 49 and 51:`),
    O('O75', 'the grade comment says the body was sent and accepted once', `This tool sent a 乘方 create TWICE (2026-10-10, docs/VALIDATION.md sections 49 and 51: one pair, 控成本, a start ten days ahead, --aigc off, both times) and the platform accepted the body both times; what it accepts beyond those runs`, `This tool sent a 乘方 create ONCE (2026-10-10, docs/VALIDATION.md section 49: one pair, 控成本, a start ten days ahead, --aigc off) and the platform accepted the body; what it accepts beyond that run`),

    // ---- create-reads-overall.mjs: the flags, the route, the 抖音号 row, the delivery type, the ROI suggestion, the two switches
    R('R01', 'check-product-delivery-type is asked at another path', `deliveryType: '/ad/api/creation/v1/product/check-product-delivery-type',`, `deliveryType: '/ad/api/creation/v1/product/check-product-delivery-types',`),
    R('R02', 'the shipping switch is asked at another path', `shippingSwitch: '/ad/api/creation/agw/GetSmartShippingInsuranceSwitch',`, `shippingSwitch: '/ad/api/creation/agw/GetSmartShippingInsuranceSwitch2',`),
    R('R03', 'an absent flag is read as true', `if (v === undefined || v === null) flags[name] = false;`, `if (v === undefined || v === null) flags[name] = true;`),
    R('R04', 'a flag that is not a boolean is taken', `else if (typeof v !== 'boolean') throw schemaMismatch(what,`, `else if (false) throw schemaMismatch(what,`),
    R('R05', 'the suggestion graph needs both flags', `flags.graph = flags.HitOverallMarketingSuggestRoiGraph || flags.hitCommissionFreeUpgrade;`, `flags.graph = flags.HitOverallMarketingSuggestRoiGraph && flags.hitCommissionFreeUpgrade;`),
    R('R06', 'the suggestion graph ignores hitCommissionFreeUpgrade', `flags.graph = flags.HitOverallMarketingSuggestRoiGraph || flags.hitCommissionFreeUpgrade;`, `flags.graph = flags.HitOverallMarketingSuggestRoiGraph;`),
    R('R07', 'the account works in the React table only when all six flags are true', `REDIRECT_FLAGS.some((name) => flags[name])`, `REDIRECT_FLAGS.every((name) => flags[name])`),
    R('R08', 'the account always works in the Vue table', `flags.table = tableOfTests(REDIRECT_FLAGS.some((name) => flags[name]), flags.educationSurvey);`, `flags.table = 'vue';`),
    R('R09', 'the six redirect flags are not read', `    ...REDIRECT_FLAGS,\n])]);`, `])]);`),
    R('R10', 'an account outside the multi-抖音号 whitelist is not blocked', `if (!flags.inMultiAwemeWhiteList) {`, `if (false) {`),
    R('R11', 'Hit24PurPayROI does not block the account', `if (flags.Hit24PurPayROI) {`, `if (false) {`),
    R('R12', 'inGoodsPaymentQcpx does not block the account', `if (flags.inGoodsPaymentQcpx) {`, `if (false) {`),
    R('R13', 'the legacy app is the route when EITHER of its two flags is absent', `if (!flags.uni_live_migration && !flags.inFrozenStarWhiteList) {`, `if (!flags.uni_live_migration || !flags.inFrozenStarWhiteList) {`),
    R('R14', 'an account with inStarWhiteList is not blocked', `if (flags.inStarWhiteList) {`, `if (false) {`),
    R('R15', 'an account with isHitCofundedAdWhiteList is not blocked', `if (flags.isHitCofundedAdWhiteList) {`, `if (false) {`),
    R('R16', 'a row for another 抖音号 is taken', `if (row.userId !== awemeUid) throw schemaMismatch(at,`, `if (false) throw schemaMismatch(at,`),
    R('R17', 'a row whose awemeUserInfo.id is not its userId is taken', `if (info.id !== row.userId) throw schemaMismatch(at,`, `if (false) throw schemaMismatch(at,`),
    R('R18', '官方 is read from authTypes 2', `const official = authTypes.includes(1);`, `const official = authTypes.includes(2);`),
    R('R19', '自运营 is read from authTypes 1', `const self = authTypes.includes(2);`, `const self = authTypes.includes(1);`),
    R('R20', 'isProductUniPromDisabled is not read', `disabled: disabled === true,`, `disabled: false,`),
    R('R21', 'productDisableReasons are not read', `disableReasons: reasons ?? [],`, `disableReasons: [],`),
    R('R22', 'the row\'s productInfo.channel is not read', `const channel = productInfo?.channel;\n`, `const channel = undefined;\n`),
    R('R23', 'the 抖音号 list is asked with action 1', `action: '11', needCanApply: '0'`, `action: '1', needCanApply: '0'`),
    R('R24', 'the 抖音号 list is asked without the productId', `needCanApply: '0', awemeUids: awemeUid, productId,`, `needCanApply: '0', awemeUids: awemeUid,`),
    R('R25', 'the 抖音号 list is asked for 20 rows', `page: '1', pageSize: '1', marGoal: '1', entry: '1',`, `page: '1', pageSize: '20', marGoal: '1', entry: '1',`),
    R('R26', 'the 抖音号 list is asked for marGoal 2', `page: '1', pageSize: '1', marGoal: '1', entry: '1',`, `page: '1', pageSize: '1', marGoal: '2', entry: '1',`),
    R('R27', 'a list that names the 抖音号 twice is taken', `if (mine.length > 1) throw schemaMismatch(what,`, `if (false) throw schemaMismatch(what,`),
    R('R28', 'a list without the pair is read as having it', `if (mine.length === 0) {`, `if (false) {`),
    R('R29', 'check-product-delivery-type is asked with checkAll false', `checkAll: 'true'`, `checkAll: 'false'`),
    R('R30', 'an answer that does not mention the product is taken', `if (!Object.hasOwn(results, productId)) throw schemaMismatch(what,`, `if (false) throw schemaMismatch(what,`),
    R('R31', 'what the platform lists for the product is dropped', `return { productId, flagged, desc };`, `return { productId, flagged: [], desc };`),
    R('R32', 'the suggestion is asked for scene 0', `deepExternalAction: EXTERNAL_ACTION_PURE_PAY_ROI, adlabScene: ADLAB_SCENE_OVERALL,`, `deepExternalAction: EXTERNAL_ACTION_PURE_PAY_ROI, adlabScene: 0,`),
    R('R33', 'the suggestion is asked with authorId "1"', `authorId: '0', adId: 0,`, `authorId: '1', adId: 0,`),
    R('R34', 'the suggestion names only the first 抖音号 of a product', `byProduct[g.productId] = g.awemes.map((a) => a.uid);`, `byProduct[g.productId] = g.awemes.map((a) => a.uid).slice(0, 1);`),
    R('R35', 'the suggestion always says the graph flag is on', `whiteListMap: { overallMarketingSuggestRoiGraph: graph === true },`, `whiteListMap: { overallMarketingSuggestRoiGraph: true },`),
    R('R36', 'with the graph flag the typed goal never goes into the second read\'s inputs', `.map((o) => ({ ...base, ...o }));`, `.map(() => ({ ...base }));`),
    R('R37', 'without the graph flag the goal is typed into the inputs (the whole-shop form\'s read)', `if (graph !== true) return { ...(await readRoiSuggestion(t, account, [base])), baseline: about };`, `if (graph !== true) return { ...(await readRoiSuggestion(t, account, [{ ...base, filledRoi2Goal: roi }])), baseline: about };`),
    R('R38', 'the cap is the first answer\'s', `return { ...(await readRoiSuggestion(t, account, inputs)), baseline: about };`, `await readRoiSuggestion(t, account, inputs);\n    return { ...baseline, baseline: about };`),
    R('R39', 'a refused baseline does not end the read', `    if (!baseline.available) return { ...baseline, baseline: about };\n`, ``),
    R('R40', 'a missing suggested goal is not counted as nothing', `const pageZero = (v) => (v === null || v === undefined ? 0 : v);`, `const pageZero = (v) => v;`,
        'second layer: graphGoalOverrides (create-shop-roi.mjs) applies the same zero rule to both numbers itself — it defaults `suggestedGoal` to 0, reads a null one as falsy as 0 is, and runs `historySetRoi` through its own pageZero — so the zero rule here only restates the page\'s and no input differs'),
    R('R41', 'a goal AT the cap is refused', `return roi > cap ?`, `return roi >= cap ?`),
    R('R42', 'a cap of zero or null is a cap (only an absent one is none)', `if (!(cap > 0)) return null;`, `if (cap === undefined) return null;`),
    R('R43', 'a goal AT the suggested goal is warned about', `return roi > suggested ?`, `return roi >= suggested ?`),
    R('R44', 'a suggested goal of zero or null still warns', `if (!(suggested > 0)) return null;`, `if (suggested === undefined) return null;`),
    R('R45', 'the shipping switch is asked with MarGoal 2', `{ MarGoal: '1' }`, `{ MarGoal: '2' }`),
    R('R46', 'a shipping switch that is not true or false is taken', `if (typeof data.EnableOpen !== 'boolean') throw schemaMismatch(`, `if (false) throw schemaMismatch(`),
    R('R47', 'an open shipping switch means DISABLED', `(enableOpen ? 2 : 1)`, `(enableOpen ? 1 : 2)`),
    R('R48', 'the default-on installment whitelist means DISABLED', `(flags.smart_installment_default_on_white_list ? 2 : 1)`, `(flags.smart_installment_default_on_white_list ? 1 : 2)`),
    R('R49', 'a flag that is null is a changed answer', `if (v === undefined || v === null) flags[name] = false;`, `if (v === undefined) flags[name] = false;`),
    R('R50', 'the A/B variable is not one of the redirect\'s tests', `flags.table = tableOfTests(REDIRECT_FLAGS.some((name) => flags[name]), flags.educationSurvey);`, `flags.table = tableOfTests(REDIRECT_FLAGS.some((name) => flags[name]), false);`),
    R('R56', 'the flags are decided without user/info\'s data', `    if (info === null || typeof info !== 'object' || Array.isArray(info)) {\n        throw new TypeError(`, `    if (false) {\n        throw new TypeError(`),
    R('R59', 'the creation reads no A/B variable', `flags.educationSurvey = abVariableIs(info, REDIRECT_AB_VARIABLE, 1);`, `flags.educationSurvey = false;`),
    R('R60', 'the creation asks the A/B variable for another version', `flags.educationSurvey = abVariableIs(info, REDIRECT_AB_VARIABLE, 1);`, `flags.educationSurvey = abVariableIs(info, REDIRECT_AB_VARIABLE, 2);`),
    R('R57', 'an explicit null channel of a row is read as no channel', `    const channel = productInfo?.channel;\n`, `    const channel = productInfo?.channel === null ? undefined : productInfo?.channel;\n`),

    // ---- create-picker-overall.mjs: the guard that matters most
    K('K01', 'a pair that a plan holds is not refused', `if (held !== '') {`, `if (false) {`),
    K('K02', 'the refusal of a 全域 · 控成本 hold does not name the upgrade', `if (row.existingPlans.custom !== null && row.existingPlans.custom !== undefined && !overallHolds) {`, `if (false) {`),
    K('K03', 'the refusal names another command as the page\'s alternative', `页面自己的办法是升级那条全域 · 控成本计划：qianchuan plan-upgrade-overall --id`, `页面自己的办法是升级那条全域 · 控成本计划：qianchuan plan-upgrade-uni --id`),
    K('K04', 'the refusal of a 放量 hold does not say there is no upgrade', `if (row.existingPlans.nobid !== null && row.existingPlans.nobid !== undefined) {`, `if (false) {`),
    K('K05', 'the refusal of a 乘方 hold does not say how to change that plan', `if (overallHolds) {`, `if (false) {`),
    K('K17', 'the upgrade is advised for a pair a 乘方 plan holds too', `row.existingPlans.custom !== undefined && !overallHolds) {`, `row.existingPlans.custom !== undefined) {`),
    K('K06', 'the page\'s own words under the row are not quoted', `if (typeof row.reason?.text === 'string') parts.push(`, `if (false) parts.push(`),
    K('K07', 'a product in the 全店托管 plan is not refused', `if (row.inShopPlan === true || row.reason?.kind === 'shop-plan') {`, `if (false) {`),
    K('K08', 'a row the picker grays out is not refused', `if (!row.available) return blockedText({ id, row });`, ``),
    K('K09', 'a row that cannot show a hold (no isCreateRoi2Limit) is not refused', `if (row.flags?.isCreateRoi2Limit === null || row.flags?.isCreateRoi2Limit === undefined) {`, `if (false) {`),
    K('K10', 'a pair the multi list did not offer is looked up too', `if (!rows[i]?.found) continue;`, ``),
    K('K11', 'one picker check is shared by all the 抖音号', `if (!checks.has(awemeUid)) checks.set(awemeUid, openPrecheck(`, `if (checks.size === 0) checks.set(awemeUid, openPrecheck(`),
    K('K12', 'the picker read before the send never refuses', `    if (refused.length === 0) return null;\n`, `    return null;\n`),
    K('K13', 'the picker read before the send looks at the first pair only', `for (const { productId, awemeUid } of first.items) {`, `for (const { productId, awemeUid } of first.items.slice(0, 1)) {`),
    K('K14', 'the verdict of the first round refuses nothing', `const blocked = picks.map(judgeOverallPick).filter((reason) => reason !== null);\n    return {`, `const blocked = [];\n    return {`),
    K('K15', 'the pairs lose their 抖音号 on the way to the judge', `picks.push({ ...pick, awemeUid });\n    }\n    const blocked`, `picks.push({ ...pick });\n    }\n    const blocked`),
    K('K16', 'the report says the lookup was for undelivered products only', `tab: 'All4Fxg (全部)', listProducts: items.length, undeliveredOnly: false,`, `tab: 'All4Fxg (全部)', listProducts: items.length, undeliveredOnly: true,`),

    // ---- create-listings-overall.mjs: the six listings, the fingerprint, the comparison
    L('L01', 'the 乘方 table\'s 全店托管 view is not one of the listings', `    define('overall', 'product'), define('overall', 'shop'),\n`, `    define('overall', 'product'),\n`),
    L('L02', 'the 放量 views of the 全域 table are not listings', `define('uni', 'product', 'custom'), define('uni', 'product', 'nobid'), define('uni', 'shop', 'custom'), define('uni', 'shop', 'nobid'),`, `define('uni', 'product', 'custom'), define('uni', 'shop', 'custom'),`),
    L('L03', 'a 乘方 listing is read for the 商品自选 view whatever its definition says', `uniPromShopView: VIEWS[listing.view].uniPromShopView,`, `uniPromShopView: 1,`),
    L('L04', 'the fingerprint leaves the name out', `name: scalar(ad.name),`, `name: null,`),
    L('L05', 'the fingerprint leaves marGoal out', `marGoal: scalar(ad.marGoal),`, `marGoal: null,`),
    L('L06', 'the fingerprint leaves smartBidType out', `smartBidType: scalar(ad.smartBidType),`, `smartBidType: null,`),
    L('L07', 'the fingerprint leaves the budget out', `budget: scalar(ad.budget),`, `budget: null,`),
    L('L08', 'the fingerprint leaves the budget mode out', `budgetMode: scalar(ad.budgetMode),`, `budgetMode: null,`),
    L('L09', 'the fingerprint leaves the ROI goal out', `roiGoal: scalar(ad.ecpRoi2Goal),`, `roiGoal: null,`),
    L('L10', 'the fingerprint leaves the start out', `startTime: scalar(ad.startTime),`, `startTime: null,`),
    L('L11', 'the fingerprint leaves the end out', `endTime: scalar(ad.endTime),`, `endTime: null,`),
    L('L12', 'the fingerprint leaves the switch out', `switch: scalar(ad.adOptType),`, `switch: null,`),
    L('L13', 'the fingerprint leaves the products out', `products: productsOf(ad.goods, ad.id, what),`, `products: null,`),
    L('L14', 'the products are not a sorted set', `return [...new Set(ids)].sort();`, `return ids;`),
    L('L15', 'a goods entry that names no product is taken', `if (v === undefined || v === null || v === '') throw mismatch(`, `if (false) throw mismatch(`),
    L('L16', 'a product id above 2^53 is taken', `if (Number.isSafeInteger(v) && v >= 0) return String(v);`, `return String(v);`),
    L('L17', 'goods that are not a list are taken', `if (!Array.isArray(goods)) throw mismatch(`, `if (false) throw mismatch(`),
    L('L18', 'a goods entry that is not an object is taken', `if (!isObject(g)) throw mismatch(what,`, `if (false) throw mismatch(what,`),
    L('L19', 'the snapshot counts a listing that stopped short as complete', `complete: listings.every((l) => l.complete === true),`, `complete: true,`),
    L('L20', 'the listings are read only as far as the first', `for (const listing of LISTINGS) {\n        let read = await readListing(t, account, listing, day);`, `for (const listing of LISTINGS.slice(0, 1)) {\n        let read = await readListing(t, account, listing, day);`),
    L('L21', 'a plan that is gone is never reported', `(after.complete === true ? missing : unconfirmed).push({ id, listing: old.listing });`, `unconfirmed.push({ id, listing: old.listing });`),
    L('L22', 'a plan absent from rows that stopped short is reported as gone', `(after.complete === true ? missing : unconfirmed).push({ id, listing: old.listing });`, `missing.push({ id, listing: old.listing });`),
    L('L23', 'a plan that moved to another table is not noticed', `if (current.listing !== old.listing || twice !== undefined) fields.push('listing');`, `if (twice !== undefined) fields.push('listing');`),
    L('L24', 'the new plan is reported as added', `.filter((id) => !was.has(id) && !except.has(id));`, `.filter((id) => !was.has(id));`),
    L('L25', 'the comparison is complete although the baseline stopped short', `complete: before.complete === true && after.complete === true, missing,`, `complete: after.complete === true, missing,`),
    L('L26', 'the comparison is complete although the read after the create stopped short', `complete: before.complete === true && after.complete === true, missing,`, `complete: before.complete === true, missing,`),
    L('L27', 'a comparison without a baseline is made', `if (before === null || before === undefined || after === null || after === undefined) {`, `if (false) {`),
    L('L28', 'the products of a plan are compared as plain values', `const same = (field, a, b) => (field === 'products' ? sameProducts(a, b) : sameScalar(a, b));`, `const same = (field, a, b) => sameScalar(a, b);`),
    L('L29', 'a plan found in two tables is looked for in the last', `if (!index.has(plan.id)) index.set(plan.id, { listing: l.label, plan });`, `index.set(plan.id, { listing: l.label, plan });`),
    L('L30', 'the listings that stopped short are not named', `if (open.length === 0) return null;`, `return null;`),
    L('L31', 'the report carries the plans\' names', `listings: snapshot.listings.map((l) => ({ listing: l.label, total: l.total, rows: l.rows, complete: l.complete, ...(l.settledByCount === true ? { settledByCount: true } : {}) })),`, `listings: snapshot.listings.map((l) => ({ listing: l.label, total: l.total, rows: l.rows, complete: l.complete, plans: l.plans, ...(l.settledByCount === true ? { settledByCount: true } : {}) })),`),
    L('L32', 'a listing is read at the 全域 table\'s request for a 乘方 view', `if (listing.scene === 'overall') {`, `if (false) {`),
    L('L33', 'the plans that list a product are found for the first product only', `for (const productId of productIds) if (plan.products.includes(productId)) found[productId].push({ id, listing });`, `for (const productId of productIds.slice(0, 1)) if (plan.products.includes(productId)) found[productId].push({ id, listing });`),
    L('L34', 'a plan with no products read lists every product', `if (plan.products === null) continue;`, `if (plan.products === null) { for (const productId of productIds) found[productId].push({ id, listing }); continue; }`),
    L('L35', 'a plan in two tables is found twice', `for (const [id, { listing, plan }] of indexOf(snapshot)) {`, `for (const [id, { listing, plan }] of snapshot.listings.flatMap((l) => l.plans.map((p) => [p.id, { listing: l.label, plan: p }]))) {`),

    // ---- the patient read of the listings after the create (create-listings-overall.mjs readListingsPatiently): the totals lag behind the rows, the waits, the record, the words
    L('L36', 'the listings after the create are read once, not patiently', `await readPatiently(round, allSettled, { waits, pause });`, `await readPatiently(round, () => true, { waits, pause });`),
    L('L37', 'the patient read does not wait with the run\'s pause', `await readPatiently(round, allSettled, { waits, pause });`, `await readPatiently(round, allSettled, { waits });`),
    L('L38', 'the patient read waits the shared waits only when none is given', `waits = LISTING_LAG_WAITS_MS, planId = null, planIds = null, expected = null, hold = {} }) {`, `waits = READ_BACK_WAITS_MS, planId = null, planIds = null, expected = null, hold = {} }) {`),
    L('L39', 'every listing is read again with every round', `const todo = LISTINGS.filter((l) => !latest.has(l.key) || !settledRead(latest.get(l.key)));`, `const todo = LISTINGS;`),
    L('L40', 'only the 乘方 listings are read again when they are not complete', `const todo = LISTINGS.filter((l) => !latest.has(l.key) || !settledRead(latest.get(l.key)));`, `const todo = LISTINGS.filter((l) => !latest.has(l.key) || (l.scene === 'overall' && !settledRead(latest.get(l.key))));`),
    L('L41', 'a 乘方 listing that lists the plan is settled whatever its total says', `const settledRead = (read) => accepts(read) && (read.key !== planListing.key || lists(read));`, `const settledRead = (read) => (read.key === planListing.key ? lists(read) : accepts(read));`),
    L('L42', 'a complete 乘方 listing is settled although it does not list the plan', `const settledRead = (read) => accepts(read) && (read.key !== planListing.key || lists(read));`, `const settledRead = (read) => accepts(read);`),
    L('L43', 'a plan the 乘方 table does not list is given up after the shared reads while every listing is complete (the early give-up of the rule before 2026-10-12)', `await readPatiently(round, allSettled, { waits, pause });`, `await readPatiently(round, () => allSettled() || (LISTINGS.every((l) => latest.get(l.key).complete === true) && rounds.length > READ_BACK_WAITS_MS.length), { waits, pause });`),
    L('L44', 'the waiting ends after the shared reads although a listing is not complete', `await readPatiently(round, allSettled, { waits, pause });`, `await readPatiently(round, () => allSettled() || (rounds.length > READ_BACK_WAITS_MS.length), { waits, pause });`),
    L('L45', 'the waiting ends one read early: the last wait of the schedule is not used', `await readPatiently(round, allSettled, { waits, pause });`, `await readPatiently(round, allSettled, { waits: waits.slice(0, -1), pause });`),
    L('L46', 'the record counts one wait too many', `: Math.max(0, rounds.length - 1));`, `: rounds.length);`),
    L('L47', 'the record does not add the waits up', `waitedSeconds: waitsMs.reduce((a, b) => a + b, 0) / 1000,`, `waitedSeconds: waitsMs.length / 1000,`),
    L('L48', 'a round does not record which listings came back incomplete', `incomplete: todo.map((l) => latest.get(l.key)).filter((read) => read.complete !== true).map(openOf),`, `incomplete: [],`),
    L('L49', 'the record does not say what is still incomplete', `stillIncomplete: read.map((l) => latest.get(l.key)).filter((r) => r.complete !== true).map(openOf),`, `stillIncomplete: [],`),
    L('L50', 'a round says the plan is listed whatever the table shows', `.map(openOf),\n            planListed: wanted.length === 0 ? null : lists(latest.get(planListing.key)),\n        });`, `.map(openOf),\n            planListed: wanted.length === 0 ? null : true,\n        });`),
    L('L51', 'the snapshot is the FIRST read of each listing, the later reads are made and thrown away', `            shapes.set(l.key, listingOf(read));\n            latest.set(l.key, read);`, `            if (!latest.has(l.key)) { shapes.set(l.key, listingOf(read)); latest.set(l.key, read); }`),
    L('L52', 'the snapshot of the read after the create leaves the 乘方 table\'s 全店托管 view out', `const whole = snapshotOf(read.map((l) => shapes.get(l.key)));`, `const whole = snapshotOf(read.filter((l) => l.key !== 'overall:shop').map((l) => shapes.get(l.key)));`),
    L('L53', 'any row of the 乘方 table is taken for the plan (the patient read)', `const lists = (read) => wanted.every((id) => read.rows.some((r) => String(r.id) === id));`, `const lists = (read) => wanted.every(() => read.rows.length > 0);`),
    L('L54', 'the schedule is the shared three waits', `export const LISTING_LAG_WAITS_MS = Object.freeze([...READ_BACK_WAITS_MS, 10000, 15000, 20000, 30000]);`, `export const LISTING_LAG_WAITS_MS = Object.freeze([...READ_BACK_WAITS_MS]);`),
    L('L55', 'the schedule lacks its last wait', `10000, 15000, 20000, 30000]);`, `10000, 15000, 20000]);`),
    L('L56', 'a wait of the schedule is another', `10000, 15000, 20000, 30000]);`, `10000, 16000, 20000, 30000]);`),
    L('L57', 'a listing with more rows than its total is said as "N of T rows"', `if (rows > total) return`, `if (false) return`),
    L('L58', 'a total smaller than the rows is not the platform\'s lag in words', `const totalLags = (l) => l.total !== null && l.total !== undefined && l.rows > l.total;`, `const totalLags = (l) => l.total !== null && l.total !== undefined && l.rows !== l.total;`),
    L('L59', 'the baseline\'s lag is never named', `snapshot.listings.some((l) => !l.complete && totalLags(l))`, `false`),
    L('L60', 'the words of an open listing say nothing', `if (record === undefined || record === null || !Array.isArray(record.stillIncomplete) || record.stillIncomplete.length === 0) return null;`, `return null;`),
    L('L61', 'the words of an open listing leave the lag out', `const lag = stillLagging(record) ? `, `const lag = false ? `),
    L('L62', 'the advice never knows that a total lagged', `export const stillLagging = (record) => Array.isArray(record?.stillIncomplete) && record.stillIncomplete.some(totalLags);`, `export const stillLagging = (record) => Array.isArray(record?.stillIncomplete) && record.stillIncomplete.some(() => false);`),
    L('L63', 'a listing is declared complete in the snapshot whatever its rows and its total say', `total: read.total ?? null, rows: read.rows.length, complete: read.complete === true,`, `total: read.total ?? null, rows: read.rows.length, complete: true,`),
    L('L64', 'a listing is settled although its rows and its total disagree', `const settledRead = (read) => accepts(read) && (read.key !== planListing.key || lists(read));`, `const settledRead = (read) => (read.key !== planListing.key || lists(read));`),
    // ---- the closing pass of the patient read (readListingsPatiently): what the last round did not read is read again, at once
    L('L65', 'the closing pass is not made', `    if (stale.length > 0) {`, `    if (false) {`),
    L('L66', 'the closing pass re-reads the 乘方 table only', `LISTINGS.filter((l) => readIn.get(l.key) < rounds.length) : [];`, `LISTINGS.filter((l) => l.scene === 'overall' && readIn.get(l.key) < rounds.length) : [];`),
    L('L67', 'the closing pass is made after a single round too (it re-reads all six)', `const stale = rounds.length > 1 ? LISTINGS.filter((l) => readIn.get(l.key) < rounds.length) : [];`, `const stale = LISTINGS.filter((l) => rounds.length === 1 || readIn.get(l.key) < rounds.length);`),
    L('L68', 'the closing pass re-reads the listings of the final round too', `LISTINGS.filter((l) => readIn.get(l.key) < rounds.length) : [];`, `LISTINGS.filter((l) => readIn.get(l.key) <= rounds.length) : [];`),
    L('L69', 'the closing pass leaves out the listing read in the round before the final one', `LISTINGS.filter((l) => readIn.get(l.key) < rounds.length) : [];`, `LISTINGS.filter((l) => readIn.get(l.key) < rounds.length - 1) : [];`),
    L('L70', 'the closing reads are made and thrown away (the comparison rests on the reads before the closing pass)', `        for (const l of stale) await readAt(l, { round: null, closing: true });`, `        for (const l of stale) { const kept = [latest.get(l.key), shapes.get(l.key)]; await readAt(l, { round: null, closing: true }); latest.set(l.key, kept[0]); shapes.set(l.key, kept[1]); }`),
    L('L71', 'a closing re-read that is incomplete is counted complete', `        for (const l of stale) await readAt(l, { round: null, closing: true });`, `        for (const l of stale) { await readAt(l, { round: null, closing: true }); latest.set(l.key, { ...latest.get(l.key), complete: true }); shapes.set(l.key, { ...shapes.get(l.key), complete: true }); }`),
    L('L72', 'the closing record does not say which listings came back incomplete', `incomplete: stale.map((l) => latest.get(l.key)).filter((read) => read.complete !== true).map(openOf),`, `incomplete: [],`),
    L('L73', 'the closing record says the plan is listed whatever the table shows', `.map(openOf),\n            planListed: wanted.length === 0 ? null : lists(latest.get(planListing.key)),\n        };`, `.map(openOf),\n            planListed: wanted.length === 0 ? null : true,\n        };`),
    L('L74', 'the closing record names all six listings, not the ones read again', `            listings: stale.map((l) => l.label),`, `            listings: LISTINGS.map((l) => l.label),`),
    L('L75', 'the record leaves the closing pass out', `allSettled(), rounds, closing,`, `allSettled(), rounds, closing: null,`),
    // ---- a read that fails (readListingsPatiently keeps what it read; failedWords says where it stopped)
    L('L76', 'a read that fails is not recorded', `failed = { ...where, listing: l.label, code: codeOf(err) };`, `failed = null;`),
    L('L77', 'the record keeps the error\'s message, not its code', `code: codeOf(err) };`, `code: String(err?.message ?? err) };`),
    L('L78', 'a read that stopped counts the wait it did not wait', `failed !== null && failed.closing === false ? rounds.length :`, `failed !== null && failed.closing === false ? Math.max(0, rounds.length - 1) :`),
    L('L79', 'a read that stopped is called settled when its rounds had settled', `settled: failed === null && unread.length === 0 && allSettled(),`, `settled: unread.length === 0 && allSettled(),`),
    L('L80', 'a read that stopped does not say which listings were never read', `notRead: unread.map((l) => l.label), partialListings`, `notRead: [], partialListings`),
    L('L81', 'a read that stopped before any listing was read still has a snapshot', `snapshot: read.length === 0 ? null : unread.length === 0 ? whole : { ...whole, complete: false },`, `snapshot: unread.length === 0 ? whole : { ...whole, complete: false },`),
    L('L82', 'a snapshot of fewer than six listings counts as complete', `unread.length === 0 ? whole : { ...whole, complete: false },`, `whole,`),
    L('L83', 'the plans are fingerprinted when the snapshot is made, not when a listing is read', `            shapes.set(l.key, listingOf(read));`, `            shapes.set(l.key, { get plans() { return listingOf(read).plans; }, key: read.key, label: read.label, scene: read.scene, view: read.view, bid: read.bid, total: read.total ?? null, rows: read.rows.length, complete: read.complete === true });`),
    L('L84', 'a read that fails passes on another error', `            failed = { ...where, listing: l.label, code: codeOf(err) };\n            throw err;`, `            failed = { ...where, listing: l.label, code: codeOf(err) };\n            throw new Error('read failed');`),
    L('L85', 'the closing pass records its failure as a round', `for (const l of stale) await readAt(l, { round: null, closing: true });\n        closing = {`, `for (const l of stale) await readAt(l, { round: rounds.length, closing: false });\n        closing = {`),
    L('L86', 'a failed round is recorded with the number of the one before', `await readAt(l, { round: n, closing: false });`, `await readAt(l, { round: n - 1, closing: false });`),
    L('L87', 'the words of a stopped read say nothing', `    if (f === undefined || f === null) return null;\n    const done`, `    return null;\n    const done`),
    L('L88', 'the words of a stopped read leave the code out', `at \${f.listing} (\${f.code}), \${done}`, `at \${f.listing}, \${done}`),
    L('L89', 'the words of a stopped read call the closing pass a read', `\${f.closing ? 'the closing pass' : `, `\${f.closing ? 'read 0' : `),
    L('L90', 'the words of a stopped read count the rounds one too many', `after \${record.reads} complete`, `after \${record.reads + 1} complete`),
    L('L91', 'the words of a stopped read leave the listings never read out', `, \${done}\${unread}`, `, \${done}`),
    // ---- the words of the reads so far (readCountsWords, causeWords, stillOpenWords)
    L('L92', 'the cause names the platform\'s lag for a list that stopped short', `if (open.some(totalLags)) causes.push(`, `if (open.length > 0) causes.push(`),
    L('L93', 'the cause leaves out a list that stopped short', `if (open.some((l) => l.total !== null && l.total !== undefined && l.rows < l.total)) causes.push(`, `if (false) causes.push(`),
    L('L94', 'the cause leaves out a listing with no total', `if (open.some((l) => l.total === null || l.total === undefined)) causes.push(`, `if (false) causes.push(`),
    L('L95', 'the counts say every listing was read as often as the first one', `if (ordered.length === 1) return`, `if (true) return`),
    L('L96', 'the counts leave the closing read out', `...(record?.closing ? [record.closing] : [])`, `...[]`),
    L('L97', 'the words of an open listing say the listings were read as many times as there were rounds', `were read (\${readCountsWords(record)}) over`, `were read \${record.reads} times over`),
    L('L98', 'the counts name the listing read least often first', `.sort((a, b) => b[0] - a[0])`, `.sort((a, b) => a[0] - b[0])`),
    // ---- every one of the six listings is waited for, judged and recorded (the review's N26, N29, N31, N33, N34, N35, N36)
    L('L99', 'a later read that is incomplete does not replace an earlier one', `            shapes.set(l.key, listingOf(read));\n            latest.set(l.key, read);`, `            if (!latest.has(l.key) || read.complete === true) { shapes.set(l.key, listingOf(read)); latest.set(l.key, read); }`),
    L('L100', 'only the two listings the old fake could lag are read again', `const todo = LISTINGS.filter((l) => !latest.has(l.key) || !settledRead(latest.get(l.key)));`, `const todo = LISTINGS.filter((l) => !latest.has(l.key) || (!settledRead(latest.get(l.key)) && (l.key === 'overall:product' || l.key === 'uni:product:custom')));`),
    L('L101', 'the record names an open 乘方 listing only', `stillIncomplete: read.map((l) => latest.get(l.key)).filter((r) => r.complete !== true).map(openOf),`, `stillIncomplete: read.map((l) => latest.get(l.key)).filter((r) => r.complete !== true && r.scene === 'overall').map(openOf),`),
    L('L102', 'a round names an open 乘方 listing only', `incomplete: todo.map((l) => latest.get(l.key)).filter((read) => read.complete !== true).map(openOf),`, `incomplete: todo.map((l) => latest.get(l.key)).filter((read) => read.complete !== true && read.scene === 'overall').map(openOf),`),
    L('L103', 'the lag of a total is named for the 乘方 listings only', `const totalLags = (l) => l.total !== null && l.total !== undefined && l.rows > l.total;`, `const totalLags = (l) => l.total !== null && l.total !== undefined && l.rows > l.total && l.scene === 'overall';`),
    // ---- SV1: what a stopped read really read (partialListings)
    L('L104', 'a stopped read leaves the round that failed out of the counts', `partialListings: [...inPass] }),`, `partialListings: [] }),`),
    L('L105', 'the closing pass does not start a pass of its own (it keeps the last round\'s listings)', `        inPass = [];\n        for (const l of stale) await readAt(l, { round: null, closing: true });`, `        for (const l of stale) await readAt(l, { round: null, closing: true });`),
    L('L106', 'a round does not start a pass of its own (it keeps the listings of the rounds before)', `    const round = async () => {\n        inPass = [];`, `    const round = async () => {`),
    L('L107', 'the counts leave the part of the round that failed out', `...(Array.isArray(record?.partialListings) && record.partialListings.length > 0 ? [{ listings: record.partialListings }] : [])`, `...[]`),
    // ---- SV4: one plan id in two tables of one snapshot
    L('L108', 'a plan listed in two tables after the create is compared at the first one only', `if (current.listing !== old.listing || twice !== undefined) fields.push('listing');`, `if (current.listing !== old.listing) fields.push('listing');`),
    L('L109', 'a plan listed in two tables after the create names one table only', `now: twice === undefined ? current.listing : twice.join(' and '),`, `now: current.listing,`),
    L('L110', 'a plan listed in two tables after the create does not say which', `...(twice === undefined ? {} : { listedIn: twice })`, `...{}`),
    L('L111', 'duplicatesIn finds a plan only when it is in the first two listings', `for (const l of snapshot.listings) for (const plan of l.plans) where.set(`, `for (const l of snapshot.listings.slice(0, 2)) for (const plan of l.plans) where.set(`),
    L('L112', 'duplicatesIn takes a plan in two listings for one that is not doubled', `.filter(([, labels]) => labels.length > 1)`, `.filter(([, labels]) => labels.length > 2)`),
    L('L113', 'the words of a doubled plan name the first plan only', `const named = doubled.slice(0, 10).map(`, `const named = doubled.slice(0, 1).map(`),
    // where the platform's lag was seen: both real creates (docs/VALIDATION.md sections 49 and 51)
    L('L114', 'the comment on a total smaller than its rows says it was seen on the first create alone', `seen on both real creates of 2026-10-10, docs/VALIDATION.md sections 49 and 51`, `seen on the first real create, 2026-10-10`),
    L('L115', 'the JSDoc of the waits leaves the second create out', ` The second real create (section 51) lagged the same way (73 rows against a total of 72 in the first six reads) and the total caught up between 37.5 s and 57.5 s of waiting after the first read,\n * in the seventh read (7 reads, 57.5 s of waiting), which these waits cover (87.5 s); a lag that outlasts them (the waits used up) has never been seen on the real platform.`, ``),
    L('L116', 'the JSDoc of the waits says a lag that outlasts them was seen', `a lag that outlasts them (the waits used up) has never been seen on the real platform`, `a lag that outlasts them (the waits used up) was seen on the real platform`),
    L('L118', 'the waiting does not ask whether the plan is listed in the 乘方 table at all (a complete read settles it, as before the plan was ever waited for)', `const settledRead = (read) => accepts(read) && (read.key !== planListing.key || lists(read));`, `const settledRead = (read) => accepts(read);`),
    L('L117', 'the JSDoc of the waits says the second total caught up within the shared waits', `the total caught up between 37.5 s and 57.5 s of waiting after the first read`, `the total caught up between 3.5 s and 6.5 s of waiting after the first read`),
    // ---- a listing settled by the count of its rows (the batch of 商品乘方 plans: lagOnlyOf, readPlanListings' and readListingsPatiently's `expected`, expectedRowsOf, rowsOfSnapshot) and the comparison made once for a batch (`exceptIds`, `planIds`)
    LS('L119', 'a listing that stopped short of its total is taken for a lag', `list.complete !== true && list.totalExceeded !== undefined && list.duplicateIds === undefined`, `list.complete !== true && list.duplicateIds === undefined`),
    LS('L120', 'a listing that holds one row twice is taken for a lag', `list.totalExceeded !== undefined && list.duplicateIds === undefined && endedShortOf(list)`, `list.totalExceeded !== undefined && endedShortOf(list)`),
    LS('L121', 'a read that ended at the page cap or at a page boundary is taken for ended by itself', `export const endedShortOf = (list) => list.rows.length < list.pages * PAGE_SIZE;`, `export const endedShortOf = (list) => true;`),
    LS('L122', 'the baseline takes any incomplete read that holds the rows it expects for complete', `if (read.complete !== true && read.lagOnly === true && exp !== undefined && read.rows.length === exp) read`, `if (read.complete !== true && exp !== undefined && read.rows.length === exp) read`),
    LS('L123', 'the baseline takes a listing with more rows than it expects for complete', `exp !== undefined && read.rows.length === exp) read`, `exp !== undefined && read.rows.length >= exp) read`),
    LS('L124', 'the baseline takes a listing with fewer rows than it expects for complete', `exp !== undefined && read.rows.length === exp) read`, `exp !== undefined && read.rows.length <= exp) read`),
    LS('L125', 'the baseline does not say that it took a listing for complete by the count', `read = { ...read, complete: true, settledByCount: true };`, `read = { ...read, complete: true };`),
    LS('L126', 'the patient read accepts fewer rows than expected when the total agrees, whatever its last page', `if (n < exp) return read.complete === true && read.endedShort === true;`, `if (n < exp) return read.complete === true;`),
    LS('L141', 'the patient read never accepts fewer rows than expected (a plan that is gone waits for the whole schedule)', `if (n < exp) return read.complete === true && read.endedShort === true;`, `if (n < exp) return false;`),
    LS('L142', 'the patient read accepts fewer rows than expected whenever the read ended short, complete or not', `if (n < exp) return read.complete === true && read.endedShort === true;`, `if (n < exp) return read.endedShort === true;`),
    LS('L127', 'the patient read accepts the expected rows only when the total agrees (the lag is waited for)', `if (n === exp) return read.complete === true || read.lagOnly === true;`, `if (n === exp) return read.complete === true;`),
    LS('L128', 'the patient read accepts more rows than expected whatever the total says', `        if (n === exp) return read.complete === true || read.lagOnly === true;\n        return read.complete === true;`, `        if (n === exp) return read.complete === true || read.lagOnly === true;\n        return true;`),
    LS('L129', 'the patient read accepts a listing it has no expectation for whatever its total says', `if (exp === undefined) return read.complete === true;`, `if (exp === undefined) return true;`),
    LS('L130', 'the patient read never takes a listing for complete by the count', `if (read.complete !== true && accepts(read)) {`, `if (false) {`),
    LS('L131', 'a listing taken for complete by the count is not in the record', `...(byCount.size === 0 ? {} : { settledByCount: [...byCount.values()] }),`, `...{},`),
    LS('L132', 'a listing the count settled stays in the record when a later read of it was complete', `byCount.delete(read.label);`, `/* kept */`),
    LS('L133', 'the rows to expect do not count the new plan', `[l.key, l.rows + (l.key === LISTINGS[0].key ? added : 0)]`, `[l.key, l.rows]`),
    LS('L134', 'the rows to expect count the new plan in every listing', `[l.key, l.rows + (l.key === LISTINGS[0].key ? added : 0)]`, `[l.key, l.rows + added]`),
    LS('L135', 'the new plan is expected in the 乘方 table\'s 全店托管 view', `l.key === LISTINGS[0].key ? added : 0`, `l.key === LISTINGS[1].key ? added : 0`),
    LS('L136', 'the rows the next baseline expects are one more than the target before ended with', `snapshot.listings.map((l) => [l.key, l.rows]));`, `snapshot.listings.map((l) => [l.key, l.rows + 1]));`),
    LS('L137', 'the plans of a batch are reported as added by its one comparison', `const except = new Set(exceptIds);`, `const except = new Set();`),
    LS('L138', 'the new plan of one create is reported as added', `if (exceptId !== null) except.add(exceptId);`, ``),
    LS('L139', 'the final read of a batch waits until ONE of its plans is listed', `const lists = (read) => wanted.every((id) => read.rows.some((r) => String(r.id) === id));`, `const lists = (read) => wanted.some((id) => read.rows.some((r) => String(r.id) === id));`),
    LS('L140', 'the final read of a batch waits for its first plan only', `const wanted = planIds !== null ? planIds : planId === null ? [] : [planId];`, `const wanted = planIds !== null ? planIds.slice(0, 1) : planId === null ? [] : [planId];`),

    // ---- create-readback-overall.mjs: what the platform is held to
    B('B01', 'the multi marker is read from the detail\'s top level only', `const multiAweme = flagOf(info, 'isMultiAwemeUid', what) ?? flagOf(auto, 'isMultiAwemeUid', what);`, `const multiAweme = flagOf(info, 'isMultiAwemeUid', what);`),
    B('B02', 'the multi marker is read from autoManageCmd only', `const multiAweme = flagOf(info, 'isMultiAwemeUid', what) ?? flagOf(auto, 'isMultiAwemeUid', what);`, `const multiAweme = flagOf(auto, 'isMultiAwemeUid', what);`),
    B('B03', 'the cost items are not sorted', `costItems = [...list].sort((a, b) => a - b);`, `costItems = [...list];`),
    B('B04', 'a cost item that is not a whole number is taken', `if (!Number.isSafeInteger(n)) throw mismatch(what,`, `if (false) throw mismatch(what,`),
    B('B05', 'cost items that are not a list are taken', `if (!Array.isArray(list)) throw mismatch(what,`, `if (false) throw mismatch(what,`,
        'second layer: planFacts reads the detail through planDetail (campaign-detail.mjs optionalList), which refuses an overallRoiCostItems that is not a list with the same words before this code runs; the check here only holds for a caller that did not go through it'),
    B('B06', 'the pairs are not sorted', `pairs = [...named].sort();`, `pairs = [...named];`),
    B('B07', 'a creative that names no 抖音号 still names a pair', `if (productId === null || awemeUid === null) pairsNamed = false;`, `if (productId === null || awemeUid === null) pairsNamed = pairsNamed;`),
    B('B08', 'an empty creatives list is a list of pairs', `if (creatives !== undefined && creatives !== null && creatives.length > 0) {`, `if (creatives !== undefined && creatives !== null) {`),
    B('B09', 'a creative that is not an object is taken', `if (!isObject(c)) throw mismatch(what,`, `if (false) throw mismatch(what,`),
    B('B10', 'an id above 2^53 is taken', `if (Number.isSafeInteger(v) && v >= 0) return String(v);`, `return String(v);`),
    B('B11', 'an adOptType that is not an integer is taken', `if (!Number.isSafeInteger(opt)) throw mismatch(what,`, `if (false) throw mismatch(what,`),
    B('B12', 'a deleted plan is not seen as deleted', `deleted: info.adDeliveryType === DELIVERY_DELETED,`, `deleted: false,`),
    B('B15', 'only the 商品自选 views of the 全域 table are read', `for (const listing of uni) {`, `for (const listing of uni.slice(0, 2)) {`),
    B('B16', 'only the first 全域 view is read', `for (const listing of uni) {`, `for (const listing of uni.slice(0, 1)) {`),
    B('B17', 'a 全域 view that was not read to its end counts as complete', `if (read === undefined || !read.complete) uniComplete = false;`, ``),
    B('B18', 'a plan listed in a 全域 view is not noticed', `if (read !== undefined && read.rows.some((r) => String(r.id) === id)) inUni.push(read.label);`, ``),
    B('B19', 'any row of the 乘方 table is taken for the plan', `inOverall: shown !== null && shown.rows.some((r) => String(r.id) === id), overallComplete`, `inOverall: shown !== null && shown.rows.length > 0, overallComplete`),
    B('B20', 'a plan found by name is looked for in the 乘方 table only', `const uni = await findPlansByName(t, account, name, 'custom', { day });`, `const uni = [];`),
    B('B21', 'a plan found by name is looked for by part of the name', `const overall = table.rows.filter((r) => r.name === name).map((r) => String(r.id));`, `const overall = table.rows.filter((r) => String(r.name).includes(name)).map((r) => String(r.id));`),
    B('B22', 'a plan is looked for in the 全域 view before the 乘方 table', `        if (overall.length > 0) return { ids: overall, where: 'overall' };\n        const uni`, `        const uni`),
    B('B23', 'marGoal is not held', `{ field: 'marGoal', desired: 1, matches: (r) => same(r.marGoal, 1),`, `{ field: 'marGoal', desired: 1, matches: () => true,`),
    B('B24', 'the scene is not held', `matches: (r) => same(r.adlabScene, ADLAB_SCENE_OVERALL),`, `matches: () => true,`),
    B('B25', 'the budget is not held', `matches: (r) => same(r.budget, req.budget.units),`, `matches: () => true,`),
    B('B26', 'the budget mode is not held', `matches: (r) => same(r.budgetMode, 0),`, `matches: () => true,`),
    B('B27', 'the bid type is not held', `matches: (r) => same(r.smartBidType, SMART_BID_TYPES.custom),`, `matches: () => true,`),
    B('B28', 'the ROI goal is not held', `matches: (r) => same(r.ecpRoi2Goal, req.roi),`, `matches: () => true,`),
    B('B29', 'the deep conversion goal is not held', `matches: (r) => same(r.deepExternalAction, EXTERNAL_ACTION_PURE_PAY_ROI),`, `matches: () => true,`),
    B('B30', 'the schedule type is not held', `matches: (r) => same(r.scheduleType, req.schedule.scheduleType),`, `matches: () => true,`),
    B('B31', 'the start is not held', `matches: (r) => same(r.startTime, String(req.schedule.startDate)),`, `matches: () => true,`),
    B('B32', 'the end is not held', `matches: (r) => same(r.endTime, String(req.schedule.endDate)),`, `matches: () => true,`),
    B('B33', 'the coupon mode is not held', `matches: (r) => same(r.qcpxMode, QCPX_MODES[req.qcpx]),`, `matches: () => true,`),
    B('B34', 'the cost items are not held', `matches: (r) => sameList(r.costItems, costWanted),`, `matches: () => true,`),
    B('B35', 'the multi marker is not held', `matches: (r) => same(r.multiAweme, true),`, `matches: () => true,`),
    B('B36', 'a plan marked 商城-only is taken', `matches: (r) => r.noAweme !== true,`, `matches: () => true,`),
    B('B37', 'the auto-pull switch is never held', `...(sent.autoAweme ? [{ field: 'autoAwemeMaterial'`, `...(false ? [{ field: 'autoAwemeMaterial'`),
    B('B38', 'the auto-pull switch is held to nothing', `matches: (r) => r.autoAwemeMaterial !== true,`, `matches: () => true,`),
    B('B39', 'the products are not held', `matches: (r) => r.productIds !== null && sameList(r.productIds, productsWanted),`, `matches: () => true,`),
    B('B40', 'the 抖音号 are not held', `matches: (r) => r.awemeUserIds !== null && sameList([...new Set(r.awemeUserIds)].sort(), awemesWanted),`, `matches: () => true,`),
    B('B41', 'the 抖音号 are compared with repeats', `sameList([...new Set(r.awemeUserIds)].sort(), awemesWanted)`, `sameList(r.awemeUserIds, awemesWanted)`),
    B('B42', 'the pairs are not held', `matches: (r) => r.pairs !== null && r.pairsNamed === true && sameList(r.pairs, pairsWanted),`, `matches: () => true,`),
    B('B43', 'pairs of creatives that name no 抖音号 are held', `r.pairs !== null && r.pairsNamed === true && sameList(r.pairs, pairsWanted)`, `r.pairs !== null && sameList(r.pairs, pairsWanted)`),
    B('B44', 'the AIGC value that was sent is not held', `if (sent.aigc !== null) list.push({ field: 'enableAigcCreative', desired: sent.aigc, matches: (r) => same(r.enableAigcCreative, sent.aigc),`, `if (sent.aigc !== null) list.push({ field: 'enableAigcCreative', desired: sent.aigc, matches: () => true,`),
    B('B45', 'AIGC asked off but not sendable is not held to off', `else if (req.aigc === 'off') list.push({ field: 'enableAigcCreative', desired: false, matches: (r) => r.enableAigcCreative !== true,`, `else if (req.aigc === 'off') list.push({ field: 'enableAigcCreative', desired: false, matches: () => true,`),
    B('B46', 'the placement is not held', `r.placement !== undefined && r.placement !== null && r.placement.inOverall === true && r.placement.inUni.length === 0 && r.placement.uniComplete === true,`, `true,`),
    B('B47', 'a plan that is not in the 乘方 table is taken', `r.placement.inOverall === true && r.placement.inUni.length === 0`, `r.placement.inUni.length === 0`),
    B('B48', 'a plan that is also in a 全域 view is taken', `r.placement.inOverall === true && r.placement.inUni.length === 0 && r.placement.uniComplete === true`, `r.placement.inOverall === true && r.placement.uniComplete === true`),
    B('B49', 'a plan whose 全域 views were not all read is taken', `r.placement.inUni.length === 0 && r.placement.uniComplete === true,`, `r.placement.inUni.length === 0,`),
    B('B50', 'the advice does not say when the scene is unknown', `if (row.adlabScene === null || row.adlabScene === undefined) {`, `if (false) {`),
    B('B51', 'the advice does not say when the scene is wrong', `} else if (row.adlabScene !== ADLAB_SCENE_OVERALL) {`, `} else if (false) {`),
    B('B52', 'the advice does not say when the 乘方 table does not list the plan', `if (!p.inOverall) {`, `if (false) {`),
    B('B53', 'the advice does not say when a 全域 view lists the plan', `if (p.inUni.length > 0) {`, `if (false) {`),
    B('B54', 'the advice does not say when the 全域 views were not read to the end', `} else if (!p.uniComplete) {`, `} else if (false) {`),
    B('B55', 'the advice does not say when the plan is not multi-抖音号', `if (row.multiAweme === false) {`, `if (false) {`),
    B('B56', 'the advice does not say when the multi marker is missing', `} else if (row.multiAweme === null || row.multiAweme === undefined) {`, `} else if (false) {`),
    B('B57', 'the advice does not say when the detail lists no creatives', `if (row.pairs === null || row.pairs === undefined) {`, `if (false) {`),
    B('B58', 'the advice does not say when a creative names no pair', `} else if (!row.pairsNamed) {`, `} else if (false) {`),
    B('B59', 'the advice does not say which pairs are missing or extra', `} else if (wanted !== null && !sameList(row.pairs, wanted)) {`, `} else if (false) {`),
    B('B60', 'the advice does not say when the platform opened 自动拉取抖音号', `if (row.autoAwemeMaterial === true) {`, `if (false) {`),
    B('B62', 'the placement read keeps no snapshot', `snapshot: patient.snapshot, listingReads: patient.record,`, `snapshot: null, listingReads: patient.record,`),
    B('B63', 'the other plans are not held to anything', `    list.push({\n        field: 'otherPlans',`, `    if (false) list.push({\n        field: 'otherPlans',`),
    B('B64', 'a plan that went missing is no deviation', `r.otherPlans.complete === true && r.otherPlans.missing.length === 0 && r.otherPlans.changed.length === 0,`, `r.otherPlans.complete === true && r.otherPlans.changed.length === 0,`),
    B('B65', 'a plan that changed is no deviation', `r.otherPlans.complete === true && r.otherPlans.missing.length === 0 && r.otherPlans.changed.length === 0,`, `r.otherPlans.complete === true && r.otherPlans.missing.length === 0,`),
    B('B66', 'listings that stopped short are no deviation', `r.otherPlans.complete === true && r.otherPlans.missing.length === 0 && r.otherPlans.changed.length === 0,`, `r.otherPlans.missing.length === 0 && r.otherPlans.changed.length === 0,`),
    B('B67', 'a comparison that was not made is no deviation', `r.otherPlans.compared === true && r.otherPlans.complete === true`, `r.otherPlans.complete === true`),
    B('B68', 'a plan read as deleted is no deviation', `matches: (r) => r.deleted !== true,`, `matches: () => true,`),
    B('B69', 'the advice does not say when a plan went missing', `        if (o.missing.length > 0) {\n            advice.push(`, `        if (false) {\n            advice.push(`),
    B('B70', 'the advice does not say when a plan changed', `        if (o.changed.length > 0) {\n            const named`, `        if (false) {\n            const named`),
    B('B71', 'the advice does not say when the listings stopped short', `        if (!o.complete) {\n            const record = row.placement?.listingReads;`, `        if (false) {\n            const record = row.placement?.listingReads;`),
    B('B72', 'the advice does not say when nothing was compared', `    if (o === undefined || o === null || o.compared !== true) {\n        advice.push(`, `    if (false) {\n        advice.push(`),
    B('B73', 'the advice does not say when the plan was read as deleted', `    if (row.deleted === true) {`, `    if (false) {`),
    B('B74', 'a plan gone or changed raises no alarm', `if (o === undefined || o === null || o.compared !== true || (o.missing.length === 0 && o.changed.length === 0)) return null;`, `return null;`),
    B('B75', 'the lookup by name is not patient', `(found) => refused() || found.ids.length > 0,`, `() => true,`),
    B('B76', 'the lookup by name waits for a create that was refused', `(found) => refused() || found.ids.length > 0,`, `(found) => found.ids.length > 0,`),
    B('B77', 'the lookup by name waits while several plans carry the name', `(found) => refused() || found.ids.length > 0,`, `(found) => refused() || found.ids.length === 1,`),
    B('B78', 'the lookup by name does not wait with the run\'s pause', `found.ids.length > 0, pause === undefined ? {} : { pause });`, `found.ids.length > 0, {});`),
    B('B79', 'the advice does not say when the plan the answer named has another name', `    if (name !== null && typeof row.name === 'string' && row.name !== name) {`, `    if (false) {`),
    B('B80', 'the advice compares names when none was asked for', `    if (name !== null && typeof row.name === 'string' && row.name !== name) {`, `    if (typeof row.name === 'string' && row.name !== name) {`),

    // ---- create-readback-overall.mjs: the placement on top of the patient read, the words of what stayed open, the announcement of the long wait
    B('B81', 'the 乘方 listing counts as complete whatever its last read says', `overallComplete: shown !== null && shown.complete === true,`, `overallComplete: true,`),
    B('B82', 'the reads of the 乘方 listing are counted as one', `overallReads: readsOf(patient.record).filter((read) => read.listings.includes(overallProduct.label)).length,`, `overallReads: 1,`),
    B('B83', 'the placement does not hand the record of the reads on', `snapshot: patient.snapshot, listingReads: patient.record,`, `snapshot: patient.snapshot,`),
    B('B84', 'the plan is not given to the patient read', `{ day, pause, planId: id,`, `{ day, pause, planId: null,`),
    B('B85', 'the schedule that was given is not used', `, ...(waits === undefined ? {} : { waits }) });`, ` });`),
    B('B86', 'the unmet field of the other plans leaves the open listings out', `if (open !== null) parts.push(open);`, ``),
    B('B87', 'the advice leaves the open listings out', `\${open === null ? '' : \`; \${open}\`}`, `\${''}`),
    B('B88', 'the advice does not say to read again in a minute when a total lagged', `\${stillLagging(record) ? ' again in a minute' : ''}`, `\${''}`),
    B('B89', 'the long wait is not announced', `export const listingsPause = (ctx, known) => announcingPause(ctx, () => listingsLongWaitNote(known()));`, `export const listingsPause = (ctx, known) => announcingPause({ sleep: ctx.sleep }, () => listingsLongWaitNote(known()));`),
    B('B90', 'the long wait note counts the reads wrongly', `after \${READ_BACK_WAITS_MS.length + 1} reads`, `after \${READ_BACK_WAITS_MS.length} reads`),
    B('B91', 'the long wait note counts the reads still to come wrongly', `at most \${LISTING_LAG_WAITS_MS.length - READ_BACK_WAITS_MS.length} more reads`, `at most \${LISTING_LAG_WAITS_MS.length} more reads`),
    B('B92', 'the long wait note names no plan to read', `: \`qianchuan campaign-detail --id \${id}\`;`, `: \`qianchuan campaign-detail\`;`),
    B('B93', 'the read-back header says no tool-made 乘方 plan was ever made', `SEEN TWICE: the detail of a plan this create made`, `NOT SEEN: the detail of a tool-made 乘方 plan (none was ever made)`),
    B('B94', 'the reads of the 乘方 listing leave the closing read out', `overallReads: readsOf(patient.record).filter(`, `overallReads: [...patient.record.rounds].filter(`),
    B('B95', 'a read that stopped has no placement', `return patient === null ? null : placementOf(patient, id);`, `return null;`),
    B('B96', 'a 全域 view that was never read is taken for complete', `if (read === undefined || !read.complete) uniComplete = false;`, `if (read !== undefined && !read.complete) uniComplete = false;`),
    B('B97', 'the 乘方 listing that was never read is taken for complete', `overallComplete: shown !== null && shown.complete === true,`, `overallComplete: shown === null || shown.complete === true,`),
    B('B98', 'the advice does not say where the read stopped', `    if (stopped !== null) {`, `    if (false) {`),
    B('B99', 'the advice for a comparison that could not be made after the create says the baseline was not read', `advice.push(o?.before\n            ?`, `advice.push(false\n            ?`),
    B('B100', 'the note calls an id found by name "answered"', `const plan = fromAnswer`, `const plan = true`),
    B('B101', 'the note sends the operator to read a stranger plan', `const toRead = otherName !== null ?`, `const toRead = false ?`),
    B('B102', 'the note does not say that the row of the pause tells whether it landed', `sent the pause before the read-back (its row in the result says whether it landed)`, `sent the pause before the read-back`),
    B('B103', 'the note says nothing of a stranger plan\'s state', `    if (otherName !== null) {\n        state =`, `    if (false) {\n        state =`),
    B('B104', 'the note leaves the baseline out', `const baseline = baselineCount === null || baselineCount === undefined ? ''`, `const baseline = true ? ''`),
    B('B105', 'the note says "1 plans were"', `\${baselineCount === 1 ? '1 plan was' : \``, `\${false ? '1 plan was' : \``),
    B('B106', 'the note leaves the counts of the reads out', `\${record === null || record === undefined ? '' : \` so far `, `\${true ? '' : \` so far `),
    B('B107', 'the note leaves the cause out', `\${cause === null ? '' : \` — \${cause}\`}`, `\${''}`),
    B('B108', 'the note forgets the closing read', `} then one closing read of every listing the last round did not read. `, `} `),
    B('B109', 'a 全域 shop view that was not read to its end counts as complete', `if (read === undefined || !read.complete) uniComplete = false;`, `if (read === undefined || (!read.complete && listing.view === 'product')) uniComplete = false;`),
    B('B110', 'a plan listed in the 全域 shop views is not noticed', `if (read !== undefined && read.rows.some((r) => String(r.id) === id)) inUni.push(read.label);`, `if (read !== undefined && listing.view === 'product' && read.rows.some((r) => String(r.id) === id)) inUni.push(read.label);`),
    B('B111', 'the advice for a stopped read sends the operator to the stranger plan', `const stranger = name !== null && typeof row.name === 'string' && row.name !== name;`, `const stranger = false;`),
    B('B112', 'the advice for a stopped read takes every plan for a stranger', `const stranger = name !== null && typeof row.name === 'string' && row.name !== name;`, `const stranger = true;`),
    // ---- SV2: what the advice of a stopped read claims
    B('B113', 'a stopped read says the lag was waited out', `'its last read, before the read stopped, was complete; the lag was not waited out'`, `'the listing was read to its end, after waiting out the platform\\'s lag'`),
    B('B114', 'a stopped read with every listing complete says the listings were not all read to their end', `if (stoppedRead && open === null && !unread) {`, `if (false) {`),
    B('B115', 'a stopped read with a listing open says only that the check was not finished', `if (stoppedRead && open === null && !unread) {`, `if (stoppedRead) {`),
    B('B116', 'a stopped read with listings never read says only that the check was not finished', `if (stoppedRead && open === null && !unread) {`, `if (stoppedRead && open === null) {`),
    B('B117', 'overallReads leaves the round that failed out', `overallReads: readsOf(patient.record).filter(`, `overallReads: [...patient.record.rounds, ...(patient.record.closing === null ? [] : [patient.record.closing])].filter(`),
    // ---- SV3: the long-wait note says what the run's own detail read showed of the plan, and what came back from the create
    B('B118', 'the note says an answer named no plan when none came back', `no plan id came back from it`, `nothing in its answer names the plan`),
    B('B119', 'the note says the plan is ON whatever the detail read showed', `const shows = planSwitch === 'on' ? `, `const shows = true ? `),
    B('B120', 'the note does not say a paused plan is OFF', `: planSwitch === 'off' ? \`shows plan \${id} OFF (paused)\` :`, `: false ? \`shows plan \${id} OFF (paused)\` :`),
    B('B121', 'the note does not say how to pause a plan that reads ON', `const todo = planSwitch === 'on' ? `, `const todo = false ? `),
    B('B122', 'the note tells the operator to read a plan that reads OFF instead of leaving it', `planSwitch === 'off' ? '' : `, `false ? '' : `),
    B('B123', 'the note says a pause was sent for a plan found by its name', `const pauseSent = fromAnswer && pauseOption;`, `const pauseSent = pauseOption;`),
    B('B124', 'the words of a change leave the tables of a doubled plan out', `\${c.fields.join(', ')}\${c.listedIn === undefined ? '' : \` (listed in two tables at once: \${c.listedIn.join(' and ')})\`}`, `\${c.fields.join(', ')}`),
    B('B125', 'the alarm leaves the tables of a doubled plan out', `\${c.id}: \${changeWords(c)}`, `\${c.id}: \${c.fields.join(', ')}`),
    // the statements of the second real create (docs/VALIDATION.md section 51) in the header of the read-back
    B('B126', 'the read-back header says the lag was seen on the first create alone', `both real creates (2026-10-10, docs/VALIDATION.md sections 49 and 51) had their 乘方 listing`, `the first real create (2026-10-10) had its 乘方 listing`),
    B('B127', 'the read-back header leaves out what the patient read has not met', ` NOT SEEN for real: the waits used up (a listing still not complete after 87.5 s: ACCEPTED_UNVERIFIED),\n// a listing read that fails after a real create, a closing pass that finds a change, a plan listed in two tables of one snapshot.`, ``),
    B('B128', 'the read-back header says the patient read never ran for real', `The patient read ran for real once (the second real create, section 51)`, `The patient read never ran for real (the second real create, section 51)`),
    B('B129', 'the read-back header says the detail was seen once', `SEEN TWICE: the detail of a plan this create made (2026-10-10, one pair each time, docs/VALIDATION.md sections 49 and 51:`, `SEEN ONCE: the detail of a plan this create made (2026-10-10, one pair, docs/VALIDATION.md section 49:`),
    B('B130', 'the comment of readPlacement says the lag was seen on the first create alone', `as the 商品乘方 table's did\n * on both real creates, rows N+1 against a total N`, `as the 商品乘方 table's did\n * on the first real create, rows N+1 against a total N`),
    B('B131', 'the read-back header says the patient read of the second create ended ACCEPTED_UNVERIFIED', `the comparison was complete and the verdict VERIFIED_SUCCESS`, `the comparison was complete and the verdict ACCEPTED_UNVERIFIED`),
    B('B132', 'the read-back header says the total caught up in the fifth read', `the total caught up in the seventh read\n// (7 reads, 57.5 s of waiting)`, `the total caught up in the fifth read\n// (7 reads, 57.5 s of waiting)`),

    // ---- plan-create-overall-product.mjs: the request, the order of reads, the blocks, the pre-send checks, the one send, the read-back
    C('C01', 'a bid type other than custom is taken', `if (bid !== 'custom') {`, `if (false) {`),
    C('C02', 'a coupon mode other than on or off is taken', `if (qcpx !== 'on' && qcpx !== 'off') throw`, `if (false) throw`),
    C('C03', 'an --aigc that is not a choice is taken', `if (!AIGC_CHOICES.includes(aigc)) throw`, `if (false) throw`),
    C('C04', '--pair together with --product is taken', `if (havePairs && haveSingle) throw`, `if (false) throw`),
    C('C05', 'the same pair twice is taken', `if (new Set(pairs.map((p) => \`\${p.productId}:\${p.awemeUid}\`)).size !== pairs.length) throw`, `if (false) throw`),
    C('C06', 'more than 30 products are taken', `if (groups.length > MAX_PRODUCTS) throw`, `if (false) throw`),
    C('C07', 'more than 30 抖音号 under a product are taken', `if (crowded) throw`, `if (false) throw`),
    C('C08', 'a plan without an ROI goal is taken', `if (raw.roi === undefined || raw.roi === '') throw`, `if (false) throw`),
    C('C09', 'an id with a leading zero is an id', `const ID = /^[1-9]\\d{0,31}$/;`, `const ID = /^\\d{1,32}$/;`),
    C('C10', 'a plan file together with plan flags is taken', `if (clash.length) throw usageError(`, `if (false) throw usageError(`),
    C('C11', 'a list of products in --product is taken', `if (String(raw.product).includes(',')) throw`, `if (false) throw`),
    C('C12', '--product without --aweme is taken', `if (raw.product === undefined || raw.product === '' || raw.aweme === undefined || raw.aweme === '') {`, `if (false) {`),
    C('C13', 'the account\'s route does not block', `const blocked = [...routeProblems(flags)];`, `const blocked = [];`),
    C('C14', 'a refusing submit gate does not block', `if (gateRefusal) blocked.push(gateRefusal);`, ``),
    C('C15', 'a product the platform does not know does not block', `if (missing.length) blocked.push(`, `if (false) blocked.push(`),
    C('C16', 'a product that cannot be delivered does not block', `if (undeliverable.length) blocked.push(`, `if (false) blocked.push(`),
    C('C17', 'a 抖音号 the 全域 rule refuses does not block', `if (row.ineligible) blocked.push(`, `if (false) blocked.push(`),
    C('C18', 'a pair the page marks as not pickable does not block', `if (row.disabled || row.disableReasons.length > 0) {`, `if (false) {`),
    C('C19', 'a disable reason alone does not block', `if (row.disabled || row.disableReasons.length > 0) {`, `if (row.disabled) {`),
    C('C20', 'a delivery type the platform lists does not block', `if (d.flagged.length > 0) {`, `if (false) {`),
    C('C21', 'the picker\'s refusals do not block', `blocked.push(...picker.blocked);`, ``),
    C('C22', 'a taken name does not block', `if (nameTaken) blocked.push(`, `if (false) blocked.push(`),
    C('C23', 'a dangerous word does not block', `if (dangerWords.length) blocked.push(`, `if (false) blocked.push(`),
    C('C24', 'a goal above the cap does not block', `if (capProblem) blocked.push(`, `if (false) blocked.push(`),
    C('C25', 'an AIGC the page cannot send does not block', `if (aigc.blocked !== null) blocked.push(aigc.blocked);`, ``),
    C('C26', 'AIGC auto needs every 抖音号 to be 官方 or 自运营', `officialOrSelf: pairReads.some((r) => r.found && r.officialOrSelf) });\n        if (aigc.blocked`, `officialOrSelf: pairReads.every((r) => r.found && r.officialOrSelf) });\n        if (aigc.blocked`),
    C('C27', 'a body is built although a product or a row is missing', `const bodyReady = products.every((p) => p.found) && pairReads.every((r) => r.found);`, `const bodyReady = true;`),
    C('C28', 'the ROI suggestion is not read', `const roiRead = bodyReady ? await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: suggestionGraph, costItems: alliance.costItems }) : null;`, `const roiRead = null;`),
    C('C29', 'the ROI suggestion is asked without the account\'s graph flag', `const roiRead = bodyReady ? await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: suggestionGraph, costItems: alliance.costItems }) : null;`, `const roiRead = bodyReady ? await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: false, costItems: alliance.costItems }) : null;`),
    C('C30', 'the shipping switch is read on every account', `const shipping = flags.inSmartShippingInsuranceWhiteList ? await readShippingInsuranceSwitch(t, account) : null;`, `const shipping = await readShippingInsuranceSwitch(t, account);`),
    C('C31', 'the installment mode is sent on every account', `installmentMode: flags.inSmartInstallmentWhiteList ? installmentMode(flags) : null,`, `installmentMode: installmentMode(flags),`),
    C('C32', 'the auto-pull field is sent on every account', `autoAweme: flags.inAutoAwemeMaterial, deleteProductMaterials: materialsFlag(flags),`, `autoAweme: true, deleteProductMaterials: materialsFlag(flags),`),
    C('C33', 'deleteProductMaterials is sent on every account', `autoAweme: flags.inAutoAwemeMaterial, deleteProductMaterials: materialsFlag(flags),`, `autoAweme: flags.inAutoAwemeMaterial, deleteProductMaterials: true,`),
    C('C34', 'the pairs\' channels do not go into the body', `pairs: req.pairs.map((pair, i) => ({ ...pair, ...(pairReads[i].channel === undefined ? {} : { channelInfo: pairReads[i].channel }) })),`, `pairs: req.pairs.map((pair) => ({ ...pair })),`),
    C('C35', 'the products\' tags do not go into the body', `products: products.map((p) => ({ id: p.id, tags: p.tags })),`, `products: products.map((p) => ({ id: p.id })),`),
    C('C36', 'the budget goes into the body in yuan', `budgetUnits: req.budget.units, roi: req.roi, schedule: req.schedule,`, `budgetUnits: req.budget.yuan, roi: req.roi, schedule: req.schedule,`),
    C('C37', 'the coupon mode goes into the body as 1', `qcpx: QCPX_MODES[req.qcpx],`, `qcpx: 1,`),
    C('C38', 'the entry is always the Vue table\'s', `entryTag: entryTagOf(flags.table),`, `entryTag: entryTagOf('vue'),`),
    C('C39', 'the entry is always the React table\'s', `entryTag: entryTagOf(flags.table),`, `entryTag: entryTagOf('react'),`),
    C('C40', 'the assertion that a target without a body has a reason is gone', `if (body === null && blocked.length === 0) throw new Error(`, `if (false) throw new Error(`,
        'an assertion against a later change, not reachable from outside: a body is null only when a product or a pair row is missing, and each of those pushes a reason into `blocked` first, so the condition cannot hold today'),
    C('C41', 'what a reader needs before the send is not said', `if (opts.execute && body !== null && blocked.length === 0) {\n            ctx.note?.(`, `if (false) {\n            ctx.note?.(`),
    C('C42', 'the gates are not asked again before the send', `                if (reason) return { reason };\n                const again`, `                const again`),
    C('C43', 'the ROI cap is not checked again before the send', `                if (problem) return { reason: \`ROI目标校验失败：\${problem}\` };\n`, ``),
    C('C44', 'the picker is not read again before the send', `                const refused = await reconsultOverallPicker(t, account, picker);\n                if (refused !== null) return { reason: refused };\n`, ``),
    C('C45', 'the picker is read first before the send, not last', `            preSendCheck: async () => {\n                const reason = submitGateRefusal(`, `            preSendCheck: async () => {\n                const early = await reconsultOverallPicker(t, account, picker);\n                if (early !== null) return { reason: early };\n                const reason = submitGateRefusal(`),
    C('C46', 'the create is sent again when the first send throws', `watchRefusal(() => sendWrite(t, site, buildSignedPost(account, PATHS.create, body)));`, `watchRefusal(async () => { try { return await sendWrite(t, site, buildSignedPost(account, PATHS.create, body)); } catch { return sendWrite(t, site, buildSignedPost(account, PATHS.create, body)); } });`),
    C('C47', 'the previewed request has no account query', `query: accountQuery(account), body }),`, `query: {}, body }),`),
    C('C48', 'the plan is looked up by name although the answer named it', `            if (id === null) {\n                if (!watched.flag.refused) sayMayBeOn();`, `            if (true) {\n                if (!watched.flag.refused) sayMayBeOn();`),
    C('C49', 'a name that several plans carry is taken for the plan', `if (found.ids.length !== 1) return new Map();`, `if (found.ids.length === 0) return new Map();`),
    C('C50', 'a plan found by name is not remembered', `              created.adId = id;\n`, ``),
    C('C51', 'the placement is not read', `placement = await readPlacement(t, account, id, { day: day(), pause: listingsPause(ctx, known), hold, expected });`, `placement = { inOverall: true, overallComplete: true, overallReads: 0, inUni: [], uniComplete: true, uniTotals: [] };`),
    C('C52', 'the placement read does not wait with the run\'s pause', `{ day: day(), pause: listingsPause(ctx, known), hold, expected }`, `{ day: day(), hold, expected }`),
    C('C53', 'a create is restorable', `restorable: false, maxTargets: 1,`, `restorable: true, maxTargets: 1,`),
    C('C54', 'a run may create two plans', `restorable: false, maxTargets: 1,`, `restorable: false, maxTargets: 2,`,
        'second layer: this command builds exactly one entry in `plans`, so the write base\'s cap of one target is never reached; it holds only against a later change that adds targets (the base\'s own tests hold the cap itself)'),
    C('C55', 'the plan\'s current value is its id', `readValue: (row) => row.name,`, `readValue: (row) => row.id,`),
    C('C56', 'the id of the answer is read as an orderId', `idKind: 'adId', endpointName: 'ad/create',`, `idKind: 'orderId', endpointName: 'ad/create',`),
    C('C57', 'the pause is the 全域 product kind', `kind: 'overall', created,`, `kind: 'product', created,`),
    C('C58', 'the pause does not guard the send', `send: pause === null ? sendCreate : pause.guardSend(sendCreate),`, `send: sendCreate,`),
    C('C59', 'the pause does not come before the read-back', `verify: pause === null ? verifyCreate : pause.verifyAfterPause(verifyCreate),`, `verify: verifyCreate,`),
    C('C60', 'the pause is not announced', `if (pause !== null && body !== null && blocked.length === 0) pause.announce();`, ``),
    C('C61', 'the pause is never finished', `const paused = pause === null ? null : await pause.finish(outcome);`, `const paused = null;`),
    C('C62', 'the advice is not added to the notes', `if (advice.length) run.notes = [...(run.notes ?? []), ...advice];`, ``),
    C('C63', 'the advice does not know the pairs asked for', `readBackAdvice(lastRow, created.adId, [...new Set(req.pairs.map((p) => \`\${p.productId}:\${p.awemeUid}\`))].sort(), req.name)`, `readBackAdvice(lastRow, created.adId, [...new Set(req.pairs.map((p) => \`\${p.productId}:\${p.awemeUid}\`))].sort())`),
    C('C64', 'the way back pauses with --to on', `pause: \`qianchuan plan-switch --id \${id} --to off\`,`, `pause: \`qianchuan plan-switch --id \${id} --to on\`,`),
    C('C65', 'the way back deletes without the name guard', `delete: \`qianchuan plan-delete --id \${id} --from \${shellWord(req.name)} (a delete: it cannot be undone)\`,`, `delete: \`qianchuan plan-delete --id \${id} (a delete: it cannot be undone)\`,`),
    C('C66', 'the body preview shows the account', `const shown = body === null ? null : hideAccount(body, account.aavid);`, `const shown = body;`),
    C('C67', 'the identity advice is not given', `identityAdvice(opts, ctx, t);`, ``),
    C('C68', 'the transport is not closed', `        pause?.close();\n        t.close();`, `        pause?.close();`,
        'second layer: the dispatcher (cli.mjs, the finally of the run) closes every page connection a command left open, so the connection is closed either way and every test sees one close per transport; the command\'s own close only makes it earlier, before the result is printed'),
    C('C69', 'the pause option is ignored', `const pauses = pauseRequested(opts, 'overall');`, `const pauses = false;`),
    C('C70', 'the products are asked with a user id', `const products = await readProducts(t, account, req.productIds, undefined);`, `const products = await readProducts(t, account, req.productIds, '1');`),
    C('C71', 'a 抖音号 row is read for a product the platform does not know', `pairReads.push(productOf(pair.productId).found ? await readPairRow(t, account, pair) : {`, `pairReads.push(true ? await readPairRow(t, account, pair) : {`),
    C('C72', 'the delivery type is read for a product the platform does not know', `for (const p of products) if (p.found) deliveryTypes.push(`, `for (const p of products) if (true) deliveryTypes.push(`),
    C('C73', 'the picker is asked with no 抖音号 rows', `rows: pairReads, info: startUp.info, white: startUp.white });`, `rows: [], info: startUp.info, white: startUp.white });`),
    C('C74', 'the name is not checked for being taken', `const nameTaken = await readNameExists(t, account, req.name);`, `const nameTaken = false;`),
    C('C75', 'the name is not checked for dangerous words', `const dangerWords = await readDangerWords(t, account, req.name);`, `const dangerWords = [];`),
    C('C76', 'the submit gates are read for another page', `const gates = await readSubmitGates(t, account, { page: 'product', facts });`, `const gates = await readSubmitGates(t, account, { page: 'live', facts });`),
    C('C77', 'the pre-send gates are read for another page', `submitGateRefusal(await readSubmitGates(t, account, { page: 'product', facts }), facts);\n                if (reason)`, `submitGateRefusal(await readSubmitGates(t, account, { page: 'live', facts }), facts);\n                if (reason)`),
    C('C78', 'the pre-send ROI suggestion is asked without the graph flag', `const again = await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: suggestionGraph, costItems: alliance.costItems });`, `const again = await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: false, costItems: alliance.costItems });`),
    C('C79', 'the result does not say which table the entry follows', `hitCommissionFreeUpgrade: flags.hitCommissionFreeUpgrade, graph: flags.graph, materialsFlag: decided.deleteProductMaterials, aigcFeature: facts.aigcFeature, table: flags.table,`, `hitCommissionFreeUpgrade: flags.hitCommissionFreeUpgrade, graph: flags.graph, materialsFlag: decided.deleteProductMaterials, aigcFeature: facts.aigcFeature,`),
    C('C80', 'the result does not carry the picker\'s report', `picker: picker.report,`, ``),
    C('C81', 'the table is decided without user/info\'s A/B parameters', `const flags = overallFlagsOf(startUp.white, startUp.info);`, `const flags = overallFlagsOf(startUp.white, {});`),
    C('C82', 'the preview prints no way back', `(!opts.execute && blocked.length === 0 ? wayBackFor('<adId>') : null)`, `null`),
    C('C83', 'a blocked preview prints a way back although nothing would be created', `(!opts.execute && blocked.length === 0 ? wayBackFor('<adId>') : null)`, `(!opts.execute ? wayBackFor('<adId>') : null)`),
    C('C84', 'a real run that made no plan prints a placeholder way back', `(!opts.execute && blocked.length === 0 ? wayBackFor('<adId>') : null)`, `(blocked.length === 0 ? wayBackFor('<adId>') : null)`),
    C('C85', 'the plan listings are not read before the send', `beforeSend = await readPlanListings(t, account, { day: day(), expected: opts.settle?.baselineRows ?? null });`, `beforeSend = null;`),
    C('C86', 'the plan listings are read first before the send, not last', `            preSendCheck: async () => {\n                const reason = submitGateRefusal(`, `            preSendCheck: async () => {\n                beforeSend = await readPlanListings(t, account, { day: day() });\n                const reason = submitGateRefusal(`),
    C('C87', 'listings that stopped short do not stop the send', `if (open !== null) {\n                        const lag = lagWords(beforeSend);`, `if (false) {\n                        const lag = lagWords(beforeSend);`),
    C('C88', 'the plans after the create are not compared with the ones before the send', `const otherPlans = comparePlans(beforeSend, placement.snapshot, { exceptId: id });`, `const otherPlans = { compared: true, complete: true, missing: [], unconfirmed: [], changed: [], added: [], before: { planCount: 0, complete: true }, after: { planCount: 0, complete: true } };`),
    C('C89', 'the new plan is not excepted from the plans added', `const otherPlans = comparePlans(beforeSend, placement.snapshot, { exceptId: id });`, `const otherPlans = comparePlans(beforeSend, placement.snapshot, {});`),
    C('C90', 'the alarm is not said', `            const alarm = otherPlansAlarm(otherPlans);\n            if (alarm !== null) ctx.note?.(alarm);\n            return new Map`, `            const alarm = otherPlansAlarm(otherPlans);\n            return new Map`),
    C('C91', 'the result does not carry the listings read before the send', `planListings: { beforeSend: listingsReport(beforeSend), ...(deferred ? { readByBatch: true } : {}), productHolds },`, `planListings: { beforeSend: null, ...(deferred ? { readByBatch: true } : {}), productHolds },`),
    C('C92', 'the result does not carry the comparison', `otherPlans: lastRow.otherPlans,`, ``),
    C('C93', 'the lookup by name waits although the platform refused the create', `refused: () => watched.flag.refused })`, `refused: () => false })`),
    C('C94', 'a refusal of the create is not watched', `const watched = watchRefusal(() => sendWrite(t, site, buildSignedPost(account, PATHS.create, body)));`, `const watched = { flag: { refused: false }, send: () => sendWrite(t, site, buildSignedPost(account, PATHS.create, body)) };`),
    C('C95', 'the loud line is not said before the lookup by name', `                if (!watched.flag.refused) sayMayBeOn();\n                const found`, `                const found`),
    C('C96', 'the loud line is said for a create the platform refused', `                if (!watched.flag.refused) sayMayBeOn();\n                const found`, `                sayMayBeOn();\n                const found`),
    C('C97', 'the loud line is not said when a wall or a lost login ends the run', `        if (outcome.platformWrites > 0 && created.adId === null && !watched.flag.refused) sayMayBeOn();`, ``),
    C('C98', 'the loud line is said although the plan is known', `if (outcome.platformWrites > 0 && created.adId === null && !watched.flag.refused) sayMayBeOn();`, `if (outcome.platformWrites > 0 && !watched.flag.refused) sayMayBeOn();`),
    C('C99', 'the loud line is said beside the pause option\'s own lines', `if (saidMayBeOn || pause !== null) return;`, `if (saidMayBeOn) return;`),
    C('C100', 'the loud line is said twice', `if (saidMayBeOn || pause !== null) return;`, `if (pause !== null) return;`),
    C('C101', 'a run without the option opens no interrupt window', `            openWindow();\n            try {\n                return await watched.send();`, `            try {\n                return await watched.send();`),
    C('C102', 'the interrupt window stays open after the platform refused the create', `if (err?.kind === 'refused' || err?.sent === false) closeWindow();`, ``),
    C('C103', 'the interrupt window is never closed at the end of the run', `        closeWindow();\n        pause?.close();`, `        pause?.close();`),
    C('C104', 'the interrupt line never knows the plan', `createInterruptLine({ name: req.name, adId: created.adId })`, `createInterruptLine({ name: req.name, adId: null })`),
    C('C105', 'a run with the pause option opens this command\'s window too', `const sendCreate = pause !== null ? watched.send : async () => {`, `const sendCreate = async () => {`),
    C('C106', 'the way back is printed for a plan the answer named whose name is another', `wayBack: namedOther ? null : created.adId !== null`, `wayBack: created.adId !== null`),
    C('C107', 'the advice does not know the name asked for', `[...new Set(req.pairs.map((p) => \`\${p.productId}:\${p.awemeUid}\`))].sort(), req.name);`, `[...new Set(req.pairs.map((p) => \`\${p.productId}:\${p.awemeUid}\`))].sort());`),
    C('C108', 'a long-running plan raises no delivery caveat', `const long = schedule.scheduleType === SCHEDULE_TYPES.fromTime;`, `const long = false;`),
    C('C109', 'a start in the future raises the delivery caveat', `if (!long && schedule.startDate * 1000 > nowMs) return null;`, `if (false) return null;`),
    C('C110', 'the delivery caveat ignores the pause option', `    const ends = pauses\n`, `    const ends = false\n`),
    C('C111', 'the delivery caveat reads the machine\'s clock, not the run\'s', `nowMs: (typeof ctx.now === 'function' ? ctx.now : Date.now)(),`, `nowMs: Date.now(),`),
    C('C112', 'a ROI suggestion read that gave nothing before the send is not said', `if (again.available !== true) {\n                    ctx.note?.(`, `if (false) {\n                    ctx.note?.(`),
    C('C113', 'the ROI suggestion read before the send is not recorded', `roiBeforeSend = again.available === true ? { available: true, roi2UpperBound: again.roi2UpperBound ?? null } : { available: false, reason: again.reason };`, `roiBeforeSend = null;`),
    C('C114', 'the result does not carry the ROI cap of the read before the send', `                        ...(roiBeforeSend === null ? {} : { beforeSend: roiBeforeSend }),\n`, ``),
    C('C115', 'the plans that already list the products are not looked for', `productHolds = plansHolding(beforeSend, req.productIds);`, `productHolds = null;`),
    C('C116', 'the plans that already list a product are not said before the send', `                    if (holders.length === 0) continue;\n                    ctx.note?.(`, `                    if (true) continue;\n                    ctx.note?.(`),
    C('C117', 'the result does not carry the plans that already list the products', `planListings: { beforeSend: listingsReport(beforeSend), ...(deferred ? { readByBatch: true } : {}), productHolds },`, `planListings: { beforeSend: listingsReport(beforeSend), ...(deferred ? { readByBatch: true } : {}), productHolds: null },`),
    C('C118', 'a product that other plans list stops the send', `                    if (holders.length === 0) continue;\n                    ctx.note?.(`, `                    if (holders.length === 0) continue;\n                    return { reason: 'held' };\n                    ctx.note?.(`),
    C('C119', 'the way back always quotes the name with the double quotes of JSON', `    return plain ? JSON.stringify(text) : `, `    return true ? JSON.stringify(text) : `),
    C('C120', 'a name with a $ is taken for a plain one', "const plain = !/[\\u0000-\\u001f$`\\\\\"!]/.test(text);", "const plain = !/[\\u0000-\\u001f`\\\\\"!]/.test(text);"),
    C('C121', 'a single quote inside a single-quoted name is not written as \'\\\'\'', "text.replaceAll(\"'\", \"'\\\\''\")", "text.replaceAll(\"'\", \"'\")"),
    C('C122', 'the refusal before the send does not name the platform\'s lag', `\${lag === null ? '' : \` (\${lag})\`}`, `\${''}`),
    C('C123', 'the result does not carry the reads of the listings', `                    listingReads: lastRow.placement.deferred === true ? null : lastRow.placement.listingReads,\n`, ``),
    C('C124', 'the read-back waits with the run\'s sleep and says nothing of a long wait', `pause: listingsPause(ctx, known), hold, expected }`, `pause: ctx.sleep, hold, expected }`),
    C('C125', 'the evidence basis says no create was ever sent', `seenOnTheWire is false for that), and the platform ACCEPTED`, `seenOnTheWire is false for that), and no 乘方 create request has ever been captured or sent by this tool, so what the platform ACCEPTED`),
    C('C126', 'notKnown says the body was never seen on the wire', `What the platform accepts beyond the two real creates of 2026-10-10 is not known: `, `The body has never been seen on the wire: `),
    C('C127', 'notKnown says the first real create settles whether a new plan is ON', `so a new plan was never seen ON. A create without --pause-after-create settles it`, `so a new plan was never seen ON. The first real create settles it`),
    C('C128', 'notKnown says no 乘方 plan made by this tool was ever made', `The detail of a plan made by this create was read twice (2026-10-10, one pair each time:`, `The detail of a tool-made 乘方 plan (none was ever made) (2026-10-10, one pair each time:`),
    C('C129', 'the decisions say no create body was seen', `no native request of the page was captured: both true and false are requests the page can send; --aigc off ran twice for real`, `no 乘方 create body has been seen on the wire: both true and false are requests the page can send; --aigc off ran twice for real`),
    C('C130', 'the help says that no create was run for real', `Not run for real: whether a new plan is ON at the instant it is created`, `Not run for real: any create; whether a new plan is ON at the instant it is created`),
    C('C131', 'the help says the pause was never run on a 乘方 plan', `It ran for real TWICE on a 乘方 plan, as the pause after each of the two real creates of 2026-10-10`, `It has never been run on a 乘方 plan, as the pause after each of the two real creates of 2026-10-10`),
    C('C132', 'the header says offline regression only', `offline regression — a fake 千川 platform behind the real page transport and the real dispatcher — plus TWO real runs`, `offline regression only — a fake 千川 platform behind the real page transport and the real dispatcher — plus TWO real runs`),
    C('C133', 'the help drops the real runs from the Availability', `ran for real TWICE (2026-10-10, docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42)`, `(never run for real)`),
    C('C134', 'the help says a lag run costs at most 48 requests', `so a run with a lag costs at most 64 requests`, `so a run with a lag costs at most 48 requests`),
    C('C135', 'the help says the 乘方 listing alone costs 24', `28 when only the 乘方 listing lags`, `24 when only the 乘方 listing lags`),
    C('C136', 'the help says a listing that was complete is not read again', `The closing read: when the rounds were more than one, one closing read follows at once`, `The closing read: a listing that was complete is not read again, but when the rounds were more than one, one closing read follows at once`),
    C('C137', 'the help leaves the record of the closing read out', `, as readBack.listingReads.closing, what the closing read did`, `, and what the last read did`),
    C('C138', 'the alarm is not said when a read fails', `                const alarm = otherPlansAlarm(otherPlans);\n                if (alarm !== null) ctx.note?.(alarm);\n            } catch`, `                const alarm = otherPlansAlarm(otherPlans);\n            } catch`),
    C('C139', 'a read that fails keeps nothing', `                keepWhatWasRead(planFacts, hold, id);\n                throw err;`, `                throw err;`),
    C('C140', 'a read that fails passes on another error', `                keepWhatWasRead(planFacts, hold, id);\n                throw err;`, `                keepWhatWasRead(planFacts, hold, id);\n                throw new Error('verification failed');`),
    C('C141', 'what was kept says the check was finished', `{ ...comparePlans(beforeSend, placement.snapshot, { exceptId: id }), complete: false }`, `comparePlans(beforeSend, placement.snapshot, { exceptId: id })`),
    C('C142', 'what was kept is compared with nothing', `{ ...comparePlans(beforeSend, placement.snapshot, { exceptId: id }), complete: false }`, `{ ...comparePlans(null, placement.snapshot, { exceptId: id }), complete: false }`),
    C('C143', 'what was kept counts the plan this run made as added', `{ ...comparePlans(beforeSend, placement.snapshot, { exceptId: id }), complete: false }`, `{ ...comparePlans(beforeSend, placement.snapshot), complete: false }`),
    C('C144', 'what was kept leaves the plan\'s detail out', `                const otherPlans = { ...comparePlans(beforeSend, placement.snapshot, { exceptId: id }), complete: false };\n                lastRow = { ...planFacts, placement, otherPlans };`, `                const otherPlans = { ...comparePlans(beforeSend, placement.snapshot, { exceptId: id }), complete: false };\n                lastRow = { placement, otherPlans };`),
    C('C145', 'the help leaves a failing read out', `A listing read that FAILS after the create`, `A listing read that is slow after the create`),
    C('C146', 'the help says the code is not all the record keeps', `the error's code and nothing else;`, `the error's message;`),
    C('C147', 'the note does not know the id came from the lookup by name', `id, name: req.name, fromAnswer, otherName:`, `id, name: req.name, fromAnswer: true, otherName:`),
    C('C148', 'the note does not know the plan is another one', `otherName: typeof planFacts.name === 'string' && planFacts.name !== req.name ? planFacts.name : null,`, `otherName: null,`),
    C('C149', 'the note does not know the pause option was given', `pauseOption: pause !== null,`, `pauseOption: false,`),
    C('C150', 'the note does not know how many plans the baseline held', `baselineCount: beforeSend === null ? null : beforeSend.planCount,`, `baselineCount: null,`),
    C('C151', 'the note does not know the reads so far', `record: typeof hold.read === 'function' ? hold.read().record : null,`, `record: null,`),
    C('C152', 'the help leaves out when the alarm is said', `The [OTHER_PLANS_CHANGED] line is said once the patient read of the listings has ended`, `The [OTHER_PLANS_CHANGED] line is said`),
    C('C153', 'the help leaves out that the baseline is only in the process', `exists only in its process`, `exists`),
    C('C154', 'NOT_KNOWN says the graph flow\'s second POST was never sent', `WAS sent on the first real run of 2026-10-10`, `was never sent to the platform on the first real run of 2026-10-10`),
    C('C155', 'NOT_KNOWN leaves the caps out of what the real run showed', `and carried a cap), where the live read`, `), where the live read`),
    C('C156', 'NOT_KNOWN says the bytes of the requests were captured', `the bytes of those requests were not captured`, `the bytes of those requests were captured`),
    C('C157', 'NOT_KNOWN says the page\'s request was compared on the wire', `was never compared with them on the wire, so that the page sends the same inputs rests on its code alone`, `was compared with them on the wire, so that the page sends the same inputs is certain`),
    C('C158', 'the help gives the lag run\'s cost without its condition', `at most 64 requests for six listings of 100 rows or fewer whose totals are smaller than their rows (the lag that was\nseen)`, `at most 64 requests for six listings of 100 rows or fewer (the lag that was\nseen)`),
    C('C159', 'the help says the short list costs no more', `costs one request more per read`, `costs no request more per read`),
    C('C160', 'the help gives the wrong most for the short list', `at most 112 requests when all six are like that`, `at most 96 requests when all six are like that`),
    C('C161', 'the help leaves partialListings out', `partialListings: the listings read in the round, or the closing read, that failed, before it failed`, `partialListings: the listings`),
    C('C162', 'the note does not know what the detail read showed of the plan', `planSwitch: planFacts.switch,`, `planSwitch: undefined,`),
    C('C163', 'a baseline with a plan in two tables does not stop the send', `if (doubled.length > 0) {\n                        return { reason: \`the plan listings just before the send hold a plan in two tables at once`, `if (false) {\n                        return { reason: \`the plan listings just before the send hold a plan in two tables at once`),
    C('C164', 'the help leaves the plan listed in two tables out', `A plan listed in two tables at once in one snapshot (a move between two reads) is a finding of its own`, `A plan listed in two tables at once in one snapshot is nothing`),
    // the statements of the two real runs (docs/VALIDATION.md sections 49 and 51): what each says, and what it must not say more than the second run showed
    C('C165', 'the evidence basis says the platform accepted the body once', `ACCEPTED this tool\\'s body twice`, `ACCEPTED this tool\\'s body once`),
    C('C166', 'the help says the platform accepted the body once', `ACCEPTED this tool's body twice, 2026-10-10 (docs/VALIDATION.md sections 49 and 51: one pair`, `ACCEPTED this tool's body once, 2026-10-10 (docs/VALIDATION.md section 49: one pair`),
    C('C167', 'the help says the command ran for real once', `ran for real TWICE (2026-10-10, docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42): each time one pair`, `ran for real ONCE (2026-10-10 07:43-07:47, docs/VALIDATION.md section 49): one pair`),
    C('C168', 'the help says the create was ACCEPTED_UNVERIFIED on both runs', `the create's own verdict was ACCEPTED_UNVERIFIED the first time, for the lagging total alone, and VERIFIED_SUCCESS the second time`, `the create's own verdict was ACCEPTED_UNVERIFIED, for the lagging total alone`),
    C('C169', 'the help leaves the first run of the patient read out of the Availability', ` — the first run of the patient read of the listings (7 reads, 57.5 seconds of waiting, then the closing read of the other five listings, all complete)`, ``),
    C('C170', 'the help leaves what the patient read has not met out of the Availability', `; of the patient read, the waits used up (ACCEPTED_UNVERIFIED after 87.5 seconds), a listing read that fails after a real create, a closing read that finds a change, a plan listed in two tables of one snapshot; an account whose 乘方 table is the Vue page; the variable-only path of the table decision`, ``),
    C('C171', 'the help says the lag was seen on the first real create only', `both real creates read the 商品乘方 table with the new plan among its rows`, `the first real create read the 商品乘方 table with the new plan among its rows`),
    C('C172', 'the help leaves out when the total caught up on the second create', ` — and on the second the total caught up between 37.5 and 57.5 seconds of waiting after the first read`, ``),
    C('C173', 'the help says the pause ran for real once', `It ran for real TWICE on a 乘方 plan, as the pause after each of the two real creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51):\nhanded to the transport 4 ms and 3 ms after the create's answer, VERIFIED_SUCCESS both times`, `It ran for real ONCE on a 乘方 plan, as the pause after the one real create of 2026-10-10 (docs/VALIDATION.md section 49):\nhanded to the transport 4 ms after the create's answer, VERIFIED_SUCCESS`),
    C('C174', 'the help says the shape of the answer was seen once', `The shape of this create's answer was seen twice (the first answer's data held adId and orderId; the second answer named the plan's adId too, the pause was sent for it)`, `The shape of this create's answer was seen once (the data held adId and orderId)`),
    C('C175', 'the help claims the second answer held an orderId too', `the second answer named the plan's adId too, the pause was sent for it`, `the second answer's data held adId and orderId too`),
    C('C176', 'notKnown says the body of one pair was accepted without saying both times', `it accepted the body of one pair both times (控成本`, `it accepted the body of one pair (控成本`),
    C('C177', 'notKnown says --aigc off ran once for real', `--aigc off ran twice for real (2026-10-10, accepted both times) and --aigc on`, `--aigc off ran once for real (2026-10-10, accepted) and --aigc on`),
    C('C178', 'notKnown says only one real create took no other plan', `The two real creates, each on a pair no plan held, took and changed no other plan`, `The one real create, on a pair no plan held, took and changed no other plan`),
    C('C179', 'notKnown leaves what the patient read has not met out', `; what it did not meet on the real platform: the waits used up with a listing still not complete (ACCEPTED_UNVERIFIED after 87.5 seconds), a listing read that fails after a real create, a closing read that finds a change, a plan listed in two tables of one snapshot.'`, `.'`),
    C('C180', 'notKnown says the patient read was never run for real', `The patient read of the listings after a create ran for real once (docs/VALIDATION.md section 51, the second real create:`, `The patient read of the listings after a create was never run for real (docs/VALIDATION.md section 51, the second real create:`),
    C('C181', 'notKnown says the ROI-suggestion POST was sent on both real runs', `WAS sent on the first real run of 2026-10-10 (docs/VALIDATION.md section 49;`, `WAS sent on both real runs of 2026-10-10 (docs/VALIDATION.md sections 49 and 51;`),
    C('C182', 'notKnown says the detail of the plan was read once', `was read twice (2026-10-10, one pair each time:`, `was read once (2026-10-10, one pair:`),
    C('C183', 'the header says one real run', `plus TWO real runs\n// of 2026-10-10 (docs/VALIDATION.md sections 49 and 51, page transport), both on the same shape`, `plus ONE real run\n// (docs/VALIDATION.md section 49, 2026-10-10 07:43-07:47, main da27c70, page transport), on the same shape`),
    C('C184', 'the header says the second create was ACCEPTED_UNVERIFIED', `the long-wait note was said once; the create's own verdict was VERIFIED_SUCCESS.`, `the long-wait note was said once; the create's own verdict was ACCEPTED_UNVERIFIED.`),
    C('C185', 'the header says the total did not catch up in round 7', `73 against 73 in round 7 (7 reads, 57.5 s of waiting)`, `73 against 72 in round 7 (7 reads, 57.5 s of waiting)`),
    C('C186', 'the header gives the second pause the first one\'s timing', `handed to the transport 3 ms after the create's answer and was VERIFIED_SUCCESS`, `handed to the transport 4 ms after the create's answer and was VERIFIED_SUCCESS`),
    C('C187', 'the header leaves the waits used up out of what was not run', `a lag longer than the waits (the ACCEPTED_UNVERIFIED end of the patient read), `, ``),
    C('C188', 'the header says the plan was seen ON on the second run', `whether the plan is ON at the instant it is created (the pause landed before any read, both times)`, `whether the plan is ON at the instant it is created (the pause landed before any read)`),
    C('C189', 'the decisions say --aigc off ran once for real', `--aigc off ran twice for real (2026-10-10, accepted both times), true / auto / omit never`, `--aigc off ran once for real (2026-10-10, accepted), true / auto / omit never`),

    // ---- read-back.mjs: the announcement of a wait past the shared ones
    W('W01', 'the long wait is announced one wait early', `if (begun === READ_BACK_WAITS_MS.length + 1) {`, `if (begun === READ_BACK_WAITS_MS.length) {`),
    W('W02', 'the long wait is announced one wait late', `if (begun === READ_BACK_WAITS_MS.length + 1) {`, `if (begun === READ_BACK_WAITS_MS.length + 2) {`),
    W('W03', 'the long wait is announced with every wait past the shared ones', `if (begun === READ_BACK_WAITS_MS.length + 1) {`, `if (begun > READ_BACK_WAITS_MS.length) {`),
    W('W04', 'the long wait does not use the run\'s sleep', `return (ctx.sleep ?? sleep)(ms);`, `return sleep(ms);`),
    W('W05', 'a note function that throws stops the read', `            } catch {\n                text = 'the read-back`, `            } catch (err) {\n                throw err;\n                text = 'the read-back`),
    W('W06', 'a note given as a function is not called', `text = typeof note === 'function' ? note() : note;`, `text = typeof note === 'function' ? 'a function' : note;`),
    W('W07', 'the header of read-back.mjs says the total outlasted the shared waits on the first create alone', `on both real creates, 2026-10-10: docs/VALIDATION.md sections 49 and 51)`, `on the first real create, 2026-10-10)`),

    // ---- pause-after-create.mjs: the plan kind this work added
    P('P01', 'the 乘方 kind is not frozen', `export const EXTRA_PAUSE_KINDS = Object.freeze({`, `export const EXTRA_PAUSE_KINDS = ({`),
    P('P02', 'the 乘方 kind is a live plan', `label: '商品乘方 · 商品自选', marGoal: 1, readsByName: true,`, `label: '商品乘方 · 商品自选', marGoal: 2, readsByName: true,`),
    P('P03', 'the 乘方 kind cannot be found by name', `label: '商品乘方 · 商品自选', marGoal: 1, readsByName: true,`, `label: '商品乘方 · 商品自选', marGoal: 1, readsByName: false,`),
    P('P04', 'the 乘方 kind\'s lookup names the 全域 views', `lookup: 'qianchuan uni-campaigns --scene overall --view product (the 商品乘方 table: a 乘方 plan is in none of the four 全域 views)',`, `lookup: 'qianchuan uni-campaigns --view product',`),
    P('P05', 'the 乘方 kind\'s evidence does not say what plan-switch ran for real', `the command plan-switch itself ran for real on a 乘方 plan on 2026-10-11 (section 57: --to on and --to off on a test plan whose start lay two weeks ahead, both VERIFIED_SUCCESS; before that its request had gone out only as the pause after a create, sections 49 and 51); `, ``),
    P('P06', 'an unknown kind falls back to the 商品 kind', `Object.hasOwn(EXTRA_PAUSE_KINDS, kind) ? EXTRA_PAUSE_KINDS[kind] : undefined);`, `Object.hasOwn(EXTRA_PAUSE_KINDS, kind) ? EXTRA_PAUSE_KINDS[kind] : PAUSE_KINDS.product);`),
    P('P07', 'the option is refused for the 乘方 kind', `if (supportOf(kind) === undefined) {`, `if (!Object.hasOwn(PAUSE_KINDS, kind)) {`),
    P('P08', 'the pause cannot be made for the 乘方 kind', `const support = supportOf(kind);`, `const support = PAUSE_KINDS[kind];`),
    P('P09', 'a kind of PAUSE_KINDS that is also named in the extra ones is taken from the extra ones', `const supportOf = (kind) => (Object.hasOwn(PAUSE_KINDS, kind) ? PAUSE_KINDS[kind] : Object.hasOwn(EXTRA_PAUSE_KINDS, kind) ? EXTRA_PAUSE_KINDS[kind] : undefined);`, `const supportOf = (kind) => (Object.hasOwn(EXTRA_PAUSE_KINDS, kind) ? EXTRA_PAUSE_KINDS[kind] : Object.hasOwn(PAUSE_KINDS, kind) ? PAUSE_KINDS[kind] : undefined);`,
        'no kind is named in both tables, so the order of the two lookups cannot be seen: the swap is an equivalent change today (the pause-kind test holds that the two key sets do not overlap, which is what keeps it so)'),

    P('P10', 'the 乘方 kind does not check the name of the plan the pause went to', `        checksName: true,`, `        checksName: false,`),
    P('P11', 'the name of the paused plan is not read', `observed = { switch: state.switch, adOptType: state.adOptType, name: state.name };`, `observed = { switch: state.switch, adOptType: state.adOptType, name: undefined };`),
    P('P12', 'a plan with another name raises nothing', `const namedOther = () => support.checksName === true && typeof observed?.name === 'string' && observed.name !== name;`, `const namedOther = () => false;`),
    P('P13', 'the plan with the name asked for is the one called another', `typeof observed?.name === 'string' && observed.name !== name;`, `typeof observed?.name === 'string' && observed.name === name;`),
    P('P14', 'the first three kinds compare names too', `const namedOther = () => support.checksName === true && typeof observed?.name`, `const namedOther = () => typeof observed?.name`),
    P('P15', 'a pause that went to another plan counts as a success', `ok: both && assessed.status !== 'paused-other', planId: id,`, `ok: both, planId: id,`,
        'second layer: the create row of such a run is never VERIFIED (the plan the answer named carries another name, so the write base\'s name check fails it), so `both` is false before this clause is asked; the clause only holds against a later change of the create\'s verdict'),
    P('P16', 'the paused plan\'s own pause commands are offered as the way back', `: assessed.planState === 'off' ? {} : { ifOn: { read: readPlan(id), pause: switchOff(id) } }),`, `: { ifOn: { read: readPlan(id), pause: switchOff(id) } }),`),
    P('P17', 'the interrupt window stays open after the pause went to another plan', `if (assessed.planState === 'off' || assessed.status === 'paused-other') closeWindow();`, `if (assessed.planState === 'off') closeWindow();`,
        'not visible from outside: the window is closed again when the run ends (closeWindow in the command\'s finally), and the run ends right after this step with nothing that waits for a signal in between'),
    P('P18', 'the 乘方 kind\'s evidence says the pause was never sent for a 乘方 plan', `it was sent for a 乘方 plan TWICE, each time as the pause after a real run of plan-create-overall-product`, `it has never been sent for a 乘方 plan, and plan-create-overall-product has never been run: the pause after a real run of plan-create-overall-product`),
    P('P19', 'the 乘方 kind\'s evidence says a start was never sent for a 乘方 plan', `section 57: --to on and --to off on a test plan`, `section 57: --to off on a test plan`),
    P('P20', 'the 乘方 kind\'s evidence leaves the measured timings of the first real pause out', `handed to the transport 4 ms after the create\\'s answer, answered at +338 ms (VERIFIED_SUCCESS), the plan read OFF at +1560 ms; `, ``),
    // the second real pause (docs/VALIDATION.md section 51)
    P('P21', 'the 乘方 kind\'s evidence says the pause was sent once', `it was sent for a 乘方 plan TWICE, each time as the pause after a real run of plan-create-overall-product (2026-10-10, docs/VALIDATION.md sections 49 and 51): `, `it was sent for a 乘方 plan ONCE, as the pause after the one real run of plan-create-overall-product (2026-10-10 07:43-07:47, docs/VALIDATION.md section 49): `),
    P('P22', 'the 乘方 kind\'s evidence leaves the timings of the second pause out', `; the second (15:38-15:42) 3 ms after the answer, answered at +467 ms (VERIFIED_SUCCESS), the plan read OFF at +1699 ms`, ``),
    P('P23', 'the 乘方 kind\'s evidence gives the second pause the first one\'s timings', `the second (15:38-15:42) 3 ms after the answer, answered at +467 ms`, `the second (15:38-15:42) 4 ms after the answer, answered at +338 ms`),
    P('P24', 'the 乘方 kind\'s evidence says the command plan-switch ran in the two real creates', `before that its request had gone out only as the pause after a create, sections 49 and 51); `, `before that the command had been run in the two real creates, sections 49 and 51); `),
    P('P25', 'the comment of the 乘方 kind says the shape of the answer was seen once', `The shape of this create's answer was seen TWICE (the real runs of 2026-10-10, docs/VALIDATION.md sections 49 and 51: the first answer's data held adId and orderId, the second named the plan's adId too)`, `The shape of this create's answer was seen ONCE (the real run of 2026-10-10, docs/VALIDATION.md section 49: adId and orderId in data)`),
    P('P26', 'the comment of the 乘方 kind says the second answer held an orderId too', `the second named the plan's adId too)`, `the second held adId and orderId too)`),

    // ---- create-body.mjs (NOT changed by this work): the differential test must see a change of the 全域 body
    D('D01', 'the 全域 create loses orderChannel', `campaignType: CAMPAIGN_TYPE_FEED, orderChannel: ORDER_CHANNEL_PC,\n            extra:`, `campaignType: CAMPAIGN_TYPE_FEED,\n            extra:`),
    D('D02', 'the 全域 create\'s merge replaces arrays instead of merging them by index', `if (Array.isArray(src)) next = Array.isArray(obj) ? obj : [];`, `if (Array.isArray(src)) next = [];`),
    D('D03', 'the 全域 create\'s UTM keys come in another order', `UTMParams: { Campaign: '', Medium: '', Source: '', Term: '', Content: '', Id: '' } } };`, `UTMParams: { Medium: '', Campaign: '', Source: '', Term: '', Content: '', Id: '' } } };`),
    // ---- plan-create-batch.mjs: a wall or a lost login stops EVERYTHING (the batch's own final read of the listings included), the interrupt knows the final read, a read that fails refuses with a result
    T('T01', 'the final read of the listings is made after a wall or a lost login that a target RETURNED as its stop', `if (baseline !== null && urgent === null && stop === null) {`, `if (baseline !== null && urgent === null) {`),
    T('T02', 'the final read of the listings is made after another login than expected (79), which has no stop', `if (baseline !== null && urgent === null && stop === null) {`, `if (baseline !== null && stop === null) {`),
    T('T03', 'the interrupt hook does not know the final read of the listings (it says "being read: nothing had been sent")', `const idle = state.phase === 'between' || state.phase === 'listings';`, `const idle = state.phase === 'between';`),
    T('T04', 'a wall met by the final read gives the exit code but not the stop (no standard line)', `if (got.urgentExit !== null) urgentFrom(got.urgentError, false);`, `if (got.urgentExit !== null) urgent = got.urgentExit;`),
    T('T05', 'a wall met by the final read is followed by "batch done"', `    else if (urgent === null) ctx.note?.(\`note: batch done:`, `    else ctx.note?.(\`note: batch done:`),
    T('T06', 'a baseline read that fails for good escapes as a crash with no result', `            failure = err;`, `            throw err;`),
    T('T07', 'a wall met by the baseline read becomes a refusal (exit 1) instead of 76', `            if (!(err instanceof DyError) || URGENT_EXITS.includes(err.exitCode) || err.exitCode === EXIT.USAGE) throw err;\n            failure = err;`, `            failure = err;`),
    T('T08', 'the stop of a wall met by the final read says a write may have left', `if (got.urgentExit !== null) urgentFrom(got.urgentError, false);`, `if (got.urgentExit !== null) urgentFrom(got.urgentError, true);`),
    T('T09', 'a wall met by a target stops the batch but the batch\'s stop forgets the kind', `stop = { kind: err.exitCode === EXIT.RISK ? 'wall' : 'login', requestSent, message:`, `stop = { kind: 'wall', requestSent, message:`),
    // ---- src/read-retry.mjs: what is asked again, and what never is
    Y('Y01', 'the name check\'s -1 is not asked again', `Object.freeze(['-1', '1604', '2001'])`, `Object.freeze(['1604', '2001'])`),
    Y('Y02', 'every business error of the platform is asked again', `return TRANSIENT_PLATFORM_CODES.includes(String(err.platformCode)) && !LIMIT_WORDS.test(String(err.platformMessage ?? ''));`, `return true;`),
    Y('Y03', 'a business error worded as a limit or a risk is asked again when its code is one of the hiccups', ` && !LIMIT_WORDS.test(String(err.platformMessage ?? ''));`, `;`),
    Y('Y04', 'any HTTP status is asked again, a 404 and a 429 too', `return Number.isInteger(err.httpStatus) && err.httpStatus >= 500;`, `return true;`),
    Y('Y05', 'an empty body is not asked again', `return err.emptyBody === true;`, `return false;`),
    Y('Y06', 'a wall is asked again', `if (err.exitCode === EXIT.RISK || err.exitCode === EXIT.AUTH || err.exitCode === EXIT.IDENTITY || err.exitCode === EXIT.USAGE) return false;`, `if (err.exitCode === EXIT.AUTH || err.exitCode === EXIT.IDENTITY || err.exitCode === EXIT.USAGE) return false;`),
    Y('Y07', 'a lost login is asked again', `if (err.exitCode === EXIT.RISK || err.exitCode === EXIT.AUTH || err.exitCode === EXIT.IDENTITY || err.exitCode === EXIT.USAGE) return false;`, `if (err.exitCode === EXIT.RISK || err.exitCode === EXIT.IDENTITY || err.exitCode === EXIT.USAGE) return false;`),
    Y('Y08', 'a read is asked one time more than the policy allows', `if (n >= policy.retries) {`, `if (n > policy.retries) {`),
    Y('Y09', 'a read that gave up is not counted', `policy.stats.gaveUp += 1;`, ``),
];

// ---- the runner (tools/qc-overall-upgrade-mutants.mjs, tools/qc-overall-scene-mutants.mjs, tools/w0-tools-mutants.mjs)

function parse(argv) {
    const opts = { jobs: 3, timeout: 240000, only: null, scratch: null, list: false, check: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--jobs') opts.jobs = Number(argv[++i]);
        else if (a === '--timeout') opts.timeout = Number(argv[++i]);
        else if (a === '--only') opts.only = String(argv[++i]).split(',');
        else if (a === '--scratch') opts.scratch = argv[++i];
        else if (a === '--list') opts.list = true;
        else if (a === '--check') opts.check = true;
        else throw new Error(`unknown argument ${a}`);
    }
    if (!(Number.isInteger(opts.jobs) && opts.jobs >= 1 && opts.jobs <= 6)) throw new Error('--jobs is 1 to 6');
    return opts;
}

/** The environment a test run gets: nothing of it reaches the debugging port of Chrome, a session file or the home directory. */
const safeEnv = (home) => {
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (name.startsWith('DY_')) delete env[name];
    // (the runner of tests sets this in every test process; a `node --test` that finds it takes itself for one of those and runs its files without a runner: every mutant would "survive")
    delete env.NODE_TEST_CONTEXT;
    return { ...env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'no-session.json'), HOME: home, USERPROFILE: home };
};

/** The process groups of the test runs under way: a mutant that makes a test hang is killed with everything the run started, and so are they all when this runner is stopped. */
const running = new Set();
const killGroup = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } };
const stopAll = () => { for (const pid of running) killGroup(pid); process.exit(130); };

function runTests(cwd, tests, timeout, home) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, ['--import', './test/hermetic.mjs', '--test', ...tests], { cwd, env: safeEnv(home), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
        running.add(child.pid);
        let out = '';
        child.stdout.on('data', (b) => { out += b; });
        child.stderr.on('data', (b) => { out += b; });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; killGroup(child.pid); }, timeout);
        child.on('close', (code) => {
            clearTimeout(timer);
            killGroup(child.pid);
            running.delete(child.pid);
            const failed = /^ℹ fail (\d+)$/m.exec(out);
            const first = /^✖ (.+?) \(\d/m.exec(out);
            resolve({ code, timedOut, fails: failed ? Number(failed[1]) : null, firstFailure: first ? first[1].slice(0, 110) : null });
        });
    });
}

/** The real path of `p`, also when it does not exist yet (the real path of the nearest directory that does, plus the rest). */
function realish(p) {
    const rest = [];
    for (let at = path.resolve(p); ;) {
        try { return path.join(fs.realpathSync(at), ...rest); } catch { /* not there yet */ }
        const up = path.dirname(at);
        if (up === at) return path.resolve(p);
        rest.unshift(path.basename(at));
        at = up;
    }
}
/** Is `dir` the directory `root` or somewhere below it (the real paths, so a link into it counts)? */
export function isInside(dir, root) {
    const at = realish(dir);
    const top = realish(root);
    return at === top || at.startsWith(`${top}${path.sep}`);
}

const occurrences = (text, piece) => { let n = 0; for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) n += 1; return n; };

/**
 * @param {string[]} argv
 * @param {{ mutants?: object[] }} [deps] another table (tests); the command line passes none
 * @returns {Promise<number>} 0 when every mutant was killed or is an explained survivor, else 1
 */
export async function main(argv, deps = {}) {
    const table = deps.mutants ?? MUTANTS;
    const opts = parse(argv);
    const chosen = table.filter((m) => opts.only === null || opts.only.includes(m.id));
    if (opts.only !== null && chosen.length !== opts.only.length) throw new Error('--only names a mutant that is not in the table');
    if (new Set(table.map((m) => m.id)).size !== table.length) throw new Error('two mutants have one id');
    if (opts.list) {
        for (const m of table) console.log(`${m.id}  ${m.file.replace(Q, '')}  ${m.what}${m.explained ? '  [explained survivor]' : ''}`);
        return 0;
    }
    if (opts.check) {
        let bad = 0;
        for (const m of chosen) {
            const n = occurrences(fs.readFileSync(path.join(ROOT, m.file), 'utf8'), m.find);
            if (n !== 1) { bad += 1; console.log(`${m.id} BAD: the piece to change occurs ${n} times`); }
            else if (m.find === m.replace) { bad += 1; console.log(`${m.id} BAD: the change changes nothing`); }
        }
        console.log(`${chosen.length} mutants checked, ${bad} bad`);
        return bad === 0 ? 0 : 1;
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stopAll);
    try { return await runAll(opts, chosen, table); } finally { for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stopAll); }
}

async function runAll(opts, chosen, table) {
    const scratch = opts.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dy-overall-create-mutants-'));
    if (isInside(scratch, ROOT)) throw new Error('the scratch directory is inside the working tree');
    fs.mkdirSync(scratch, { recursive: true });
    const slots = [];
    for (let k = 0; k < Math.min(opts.jobs, chosen.length); k += 1) {
        const slot = path.join(scratch, `slot-${k}`);
        fs.rmSync(slot, { recursive: true, force: true });
        fs.cpSync(ROOT, slot, { recursive: true, filter: (src) => !/(^|\/)(\.git|node_modules|\.claude)(\/|$)/.test(src) });
        fs.mkdirSync(path.join(slot, 'home'), { recursive: true });
        slots.push(slot);
    }
    // The baseline first: the test files of the chosen mutants must pass on the unchanged copy, else every "kill" below would be the baseline failing, not the mutant.
    const baseline = await runTests(slots[0], [...new Set(chosen.flatMap((m) => m.tests))], opts.timeout * 2, path.join(slots[0], 'home'));
    if (baseline.timedOut || baseline.code !== 0 || (baseline.fails ?? 0) > 0) {
        throw new Error(`the test files are not green on the unchanged copy (${baseline.timedOut ? 'timed out' : `exit ${baseline.code}, ${baseline.fails ?? '?'} failing`}${baseline.firstFailure ? `; first: ${baseline.firstFailure}` : ''}): no mutant was run`);
    }
    console.log(`baseline: the ${new Set(chosen.flatMap((m) => m.tests)).size} test files are green on the unchanged copy`);
    const results = [];
    const queue = [...chosen];
    const started = Date.now();
    await Promise.all(slots.map(async (slot) => {
        for (let m = queue.shift(); m !== undefined; m = queue.shift()) {
            const file = path.join(slot, m.file);
            const pristine = fs.readFileSync(file, 'utf8');
            const count = occurrences(pristine, m.find);
            let result;
            if (count !== 1) {
                result = { id: m.id, status: 'BAD', note: `the piece to change occurs ${count} times, not once` };
            } else {
                fs.writeFileSync(file, pristine.replace(m.find, () => m.replace));
                try {
                    const r = await runTests(slot, m.tests, opts.timeout, path.join(slot, 'home'));
                    const killed = r.timedOut || r.code !== 0 || (r.fails ?? 0) > 0;
                    result = { id: m.id, status: killed ? 'KILLED' : 'SURVIVED', by: r.timedOut ? 'timeout' : r.firstFailure, fails: r.fails, explained: m.explained };
                } finally { fs.writeFileSync(file, pristine); }
            }
            results.push(result);
            const tag = result.status === 'SURVIVED' ? (m.explained ? 'SURVIVED (explained)' : 'SURVIVED (UNEXPLAINED)') : result.status;
            console.log(`${m.id.padEnd(4)} ${tag.padEnd(24)} ${result.by ?? result.note ?? ''}`);
        }
    }));
    results.sort((a, b) => a.id.localeCompare(b.id));
    const count = (s) => results.filter((r) => r.status === s).length;
    const unexplained = results.filter((r) => r.status === 'SURVIVED' && !r.explained);
    const stale = results.filter((r) => r.status === 'KILLED' && table.find((m) => m.id === r.id).explained);
    const bad = results.filter((r) => r.status === 'BAD');
    console.log(`\n${results.length} mutants: ${count('KILLED')} killed, ${count('SURVIVED')} survived (${count('SURVIVED') - unexplained.length} explained, ${unexplained.length} not), ${bad.length} could not be applied; ${Math.round((Date.now() - started) / 1000)} s`);
    if (unexplained.length) console.log(`UNEXPLAINED survivors: ${unexplained.map((r) => r.id).join(', ')}`);
    if (stale.length) console.log(`explained mutants that were killed (the explanation is stale): ${stale.map((r) => r.id).join(', ')}`);
    if (bad.length) console.log(`BAD: ${bad.map((r) => r.id).join(', ')}`);
    fs.writeFileSync(path.join(scratch, 'results.json'), JSON.stringify(results, null, 1));
    console.log(`results: ${path.join(scratch, 'results.json')}`);
    return unexplained.length || stale.length || bad.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}

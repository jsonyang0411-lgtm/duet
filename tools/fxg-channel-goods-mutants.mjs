#!/usr/bin/env node
// tools/fxg-channel-goods-mutants.mjs — hand-written mutants of the 渠道品 commands (src/commands/fxg/channel-goods-*.mjs): the body the page's builder makes, the values (fen, stock, period, title), the gates that stop the
// page, the price check, the conflict re-read, the answer and the read-back, the binding rules, the status and delete preconditions and the readers. Run with the runner of tools/qc-overall-upgrade-mutants.mjs (the one
// the 乘方 mutants use): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once in the file, else it is BAD and nothing is run) that weakens ONE rule; it is applied to a scratch copy of
// this working tree — never to the working tree — and the test files named for it are run with the hermetic loader: a failing run (or a timeout) means the mutant was KILLED, and the first failing test is the one
// that killed it. A mutant that SURVIVES must carry `explained` (why no test can see the change: an equivalent change, or a second layer that holds); an unexplained survivor, or an explained mutant that gets killed
// (the explanation is stale), ends the run with exit 1.
//
//   node tools/fxg-channel-goods-mutants.mjs                       run every mutant (3 at a time)
//   node tools/fxg-channel-goods-mutants.mjs --only B01,K02        some of them
//   node tools/fxg-channel-goods-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/fxg-channel-goods-mutants.mjs --list                the table, nothing is run
//   node tools/fxg-channel-goods-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// Run it under `nice -n 15`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runner } from './qc-overall-upgrade-mutants.mjs';

const F = 'src/commands/fxg/';
const COMMON = 'test/fxg-channel-goods-common.test.mjs';
const CREATE = 'test/fxg-channel-goods-create.test.mjs';
const BIND = 'test/fxg-channel-goods-bind.test.mjs';
const STATUS = 'test/fxg-channel-goods-status.test.mjs';
const LIST = 'test/fxg-channel-goods-list.test.mjs';
export const TESTS = Object.freeze([COMMON, CREATE, BIND, STATUS, LIST]);

/** [file, tests] → (id, what the change does, find, replace, explained?) */
const M = (file, tests) => (id, what, find, replace, explained) => ({ id, file: `${F}${file}`, tests, what, find, replace, explained });
const C = M('channel-goods-common.mjs', [COMMON, CREATE]);
const CB = M('channel-goods-common.mjs', [COMMON, BIND]);
const CS = M('channel-goods-common.mjs', [COMMON, STATUS]);
const CR = M('channel-goods-common.mjs', [COMMON, CREATE, STATUS, LIST]);
const K = M('channel-goods-create.mjs', [CREATE]);
const L = M('channel-goods-bind.mjs', [BIND]);
const S = M('channel-goods-status.mjs', [STATUS]);
const D = M('channel-goods-delete.mjs', [STATUS]);
const LS = M('channel-goods-list.mjs', [LIST]);

export const MUTANTS = [
    // ---- the body of add_channel_product: what the page's builder makes
    C('B01', 'incremental_stock_mode is false (the page always sends true)', '        incremental_stock_mode: true,', '        incremental_stock_mode: false,'),
    C('B02', 'the config\'s spec_img_not_follow_main is ignored (the page sends it as its loader holds it)', '        spec_img_not_follow_main: config.specImgNotFollowMain,', '        spec_img_not_follow_main: false,'),
    C('B03', 'the increment is never sent (the page sends the number)', '                incremental_stock_num: increment ? Number(increment) : 0,', '                incremental_stock_num: 0,'),
    C('B04', 'a long-term period is null, not ""', "        end_time: period === null ? '' : period.end,", '        end_time: period === null ? null : period.end,'),
    C('B05', 'two keys of the body swap places (price_follow_main and share_main_stock)', '        price_follow_main: priceFollowMain,\n        share_main_stock: shareMainStock,', '        share_main_stock: shareMainStock,\n        price_follow_main: priceFollowMain,'),
    C('B06', 'pass_through_extra is left out', '        pass_through_extra: { main_product_id: config.productIdText, from_page: FROM_PAGE },\n', '        pass_through_extra: undefined,\n'),
    C('B07', 'following the main price sends no price at all (the page keeps the loaded channel price)', '            const price = priceFollowMain ? sku.channelPriceFen : priceFen;', '            const price = priceFollowMain ? null : priceFen;'),
    C('B08', 'the spec detail goes out as the config has it (the image text is not collapsed: a value without one has no img_url key)', '        spec_values: (item.spec_values ?? []).map((value) => ({ ...value, img_url: value.img_url ? value.img_url : null })),', '        spec_values: item.spec_values ?? [],'),
    CB('B09', 'the bind body sends the channel id as a number (the page sends String(channelId))', '        channelID: String(channelId),\n        channelType: KOL_CHANNEL_TYPE,\n        authorIDs: authorIds,\n        isSpecial: !!exclusive,', '        channelID: Number(channelId),\n        channelType: KOL_CHANNEL_TYPE,\n        authorIDs: authorIds,\n        isSpecial: !!exclusive,'),
    CS('B10', 'the status body sends the channel id as text (the page sends Number(channel_id))', 'main_product_id: productId, channel_id: channelNumber, channel_type: channelType, status: to === \'offline\' ? 0 : 2,', 'main_product_id: productId, channel_id: String(channelNumber), channel_type: channelType, status: to === \'offline\' ? 0 : 2,'),
    CS('B11', 'a channel id above 2^53 is let through to Number()', '    return Number.isSafeInteger(n) && n > 0 && String(n) === channelId ? n : null;', '    return n;'),

    // ---- the values
    C('V01', 'the price is read as a float: 19.99 becomes 1998 fen', '    const fen = Number(m[1]) * 100 + Number((m[2] ?? \'\').padEnd(2, \'0\'));', '    const fen = Math.floor(Number(text) * 100);'),
    C('V02', 'a Han character counts one in the title', "text.replace(/\\p{sc=Han}/gu, 'xx').length", "text.replace(/\\p{sc=Han}/gu, 'x').length"),
    K('V03', 'the platform\'s fixed prefix is not counted in the title', 'const counted = titleLength(config.platformPrefix) + titleLength(config.name);', 'const counted = titleLength(config.name);'),
    C('V04', 'a start before now is accepted', 'if (start.sec < nowSec) throw usageError', 'if (false) throw usageError'),
    K('V05', 'the exclusive card shares the main product\'s stock when no stock is given', "if (SALE_CHANNELS[sale].exclusive && stockMode === 'share') { stockMode = 'set'; stock = 0; stockDefaulted = true; }", "if (false) { stockMode = 'set'; stock = 0; stockDefaulted = true; }"),
    K('V06', 'the default SKU choice takes every SKU, not the ones with status 0', 'chosen = config.skus.filter((s) => !s.status);', 'chosen = config.skus;'),
    K('V07', 'the conflict check compares image addresses with their signatures (an unchanged product conflicts with itself)', ".replace(/[?#].*$/, '') : url);", ' : url);'),
    K('V08', 'the conflict check compares image addresses with their host (the same image from another CDN host conflicts)', ".replace(/^[a-z][a-z0-9+.-]*:\\/\\/[^/]*/i, '')", ''),

    // ---- the gates that stop the page
    K('G01', 'a stock above a SKU\'s assignable stock is let through', 'else if (increment > sku.remainAssignable) problems.push', 'else if (false) problems.push'),
    K('G02', 'the shop flag is not checked', 'if (flags.get(SALE_CHANNEL_FLAG) !== true) {', 'if (false) {'),
    K('G03', 'a disabled sale_channel operation does not stop the run', "else if (gate.status === 'disable') problems.push", 'else if (false) problems.push'),
    K('G04', 'can_create_kol_channel false does not stop the run', 'if (!config.canCreateKol) problems.push', 'if (false) problems.push'),
    K('G05', 'a price verdict of block does not stop the run', "if (kind === 'block') return {", "if (kind === 'never') return {"),
    K('G06', 'a price verdict of warn is let through without --accept-price-warning', 'return acceptWarning\n            ? {', 'return true\n            ? {'),
    K('G07', 'the price check is never made', 'const state = await readState(t, site, req, { checkPrice: true });', 'const state = await readState(t, site, req, { checkPrice: false });'),
    K('G08', 'the price check is made inside the write\'s send() (a POST there is a possible write)', "send: () => sendWrite(t, site, createRequest(site, body), { timeoutMs: CREATE_TIMEOUT_MS }),", "send: async () => { await readJson(t, site, verifyPriceRequest(site, verifyBody({ config, sale: req.sale, entries, priceFollowMain: req.priceMode === 'follow' })), { what: 'again' }); return sendWrite(t, site, createRequest(site, body), { timeoutMs: CREATE_TIMEOUT_MS }); },"),
    K('G10', 'a freight template the page requires (show_freight_template) and the main product has none of does not stop the run', "if (config.showFreightTemplate && (config.freightId === undefined || config.freightId === null || config.freightId === '')) {", 'if (false) {'),
    K('G11', 'a custom title prefix the config makes required (name_prefix_required) does not stop a run without one', 'if (config.namePrefixRequired && !prefix) return [', 'if (false) return ['),
    K('G17', 'a custom title prefix above its own limit (name_prefix_max_length) does not stop the run', 'if (counted > config.namePrefixMax) return [', 'if (false) return ['),
    K('G18', 'a required custom title prefix stops the run even when one is given', 'if (config.namePrefixRequired && !prefix) return [', 'if (config.namePrefixRequired) return ['),
    K('V09', 'the custom title prefix that was given is not sent (the body gets an empty one)', "namePrefix: req.titlePrefix ?? '' });", "namePrefix: '' });"),
    K('R13', 'the read-back does not compare the custom title prefix', "    if (req.titlePrefix) list.push(expectation('name_prefix',", "    if (false) list.push(expectation('name_prefix',"),
    C('B12', 'the body leaves the custom title prefix empty whatever is given', '        name_prefix: namePrefix,\n', "        name_prefix: '',\n"),
    C('H13', 'a config without name_prefix_max_length allows a prefix of 60 instead of the page\'s 12', 'namePrefixMax: rule.prefixMax ?? NAME_PREFIX_MAX_DEFAULT,', 'namePrefixMax: rule.prefixMax ?? 60,'),
    K('G09', 'the re-read right before the send is not made', '            id: req.productId, current: NOTHING_YET, desired: CREATED, approvedCurrent: NOTHING_YET, idInRequest: true, conflictCheck,', '            id: req.productId, current: NOTHING_YET, desired: CREATED, approvedCurrent: NOTHING_YET, idInRequest: true,'),

    // ---- the answer and the read-back
    K('R01', 'an answer without a channel is not an anomaly (nothing is then acknowledged, and nothing is called untrusted)', "            anomalies.push('the platform answered success but named no channel product (data.channel is missing)');", '            // (nothing)'),
    K('R02', 'the read-back does not compare the channel price', 'if (priceFen !== null) list.push(', 'if (false) list.push('),
    K('R03', 'the read-back does not wait for a list that lags', "(r) => r !== null, { pause: ctx.sleep ?? sleep });\n                let listRow = found.result;", "() => true, { pause: ctx.sleep ?? sleep });\n                let listRow = found.result;"),
    K('R12', 'the read-back does not wait for the allocated stock of a channel product in review', "if (preview !== null && listRow !== null && listRow.checkStatus === 2 && stockShort(preview)) {", "if (false) {"),
    K('R05', 'the read-back does not compare which SKUs the channel product holds', "list.push(expectation('SKUs of the channel product',", "void (expectation('SKUs of the channel product',"),
    CR('R04', 'rows that are not the channel product asked for read as "not there" (a filter that was not honoured is then "gone")', "    if (mine.length === 0) throw schemaMismatch(what, `the answer lists ${rows.length} row(s) (total ${total}) but not the channel product asked for; the main_product_id / channel_id filter may not have been honoured`);", '    if (mine.length === 0) return null;'),

    // ---- the binding rules
    L('L01', 'an exclusive channel product takes several talents', 'if (toAdd.length > 1) for (const uid of toAdd) add(uid,', 'if (false) for (const uid of toAdd) add(uid,'),
    L('L02', 'the request carries only the talents added (the page sends everyone bound after the change)', 'const after = [...bound.filter((a) => !dels.includes(a.id)).map((a) => a.raw), ...adds.map(authorOf)];', 'const after = adds.map(authorOf);'),
    L('L03', 'a change of the bound list since it was read is not a conflict', 'if (!sameSet(again.map((a) => a.id), boundIds)) {', 'if (false) {'),
    L('L04', 'the platform\'s refusal of a UID (authors/byIds) does not block it', 'for (const uid of toAdd) if (authors.reasons.has(uid)) add(uid,', 'for (const uid of []) if (authors.reasons.has(uid)) add(uid,'),
    L('L06', '全部达人 is allowed on a product with an exclusive plan in 联盟 (the page\'s block w has no such choice)', 'if (detail.isSpecial) problems.push(', 'if (false) problems.push('),
    L('L07', 'a 全部达人 request does not re-read the bound list it names (authorIDs)', "if (!sameSet((await read.bound()).map((a) => a.id), boundIds)) return { value: 'changed', conflictDetail: STALE_LIST };", "if (false) return { value: 'changed', conflictDetail: STALE_LIST };"),
    L('L08', 'a refused replacement of the one talent of a 专属 channel product does not stop the paired removal', 'const replaceRefused = exclusive && toAdd.length === 1 && toRemove.length > 0 && blockers.has(toAdd[0]);', 'const replaceRefused = false;'),
    L('L09', 'the row\'s edit operation is not told when it is not enabled', "if (row.operations !== null && edit?.status !== 'enable') {", 'if (false) {'),
    L('L05', '全部达人 is not refused where the page refuses it (scope 2 with channels above 0)', 'else if (detail.scope === 2 && detail.channels > 0) problems.push', 'else if (false) problems.push'),

    // ---- status and delete
    S('S01', 'the platform\'s operation list does not stop a 下架 / 上架', 'if (refusal !== null) problems.push(refusal);', 'if (false) problems.push(refusal);'),
    S('S02', 'a channel product that must be edited before it goes on again is not stopped', 'if (row.mustEditBeforeOnline === true) problems.push', 'if (false) problems.push'),
    D('S03', 'a delete the operation list does not offer is sent', '...(refusal !== null ? { blocked: [refusal] } : {}),', '...{},'),

    // ---- the readers
    CR('H01', 'a SKU the platform has no id for is accepted by the config reader', 'const skuText = requireId(sku.sku_id, what, `${part}.sku_id`);', 'const skuText = String(sku.sku_id);'),
    CR('H03', 'the channel list request leaves the status out unless one is given (the page always sends -1)', '    query.status = String(filters.status ?? STATUS_FILTERS.all);', '    if (filters.status !== undefined) query.status = String(filters.status);'),
    C('H04', 'an answer of the price check without data is SCHEMA_MISMATCH again (the page reads data || {})', '    const data = raw ?? {};', "    if (raw === undefined || raw === null) throw schemaMismatch(what, '\"data\" is missing');\n    const data = raw;"),
    LS('H02', 'the list ceiling for a page is raised to 100', 'const MAX_PAGE_SIZE = 20;', 'const MAX_PAGE_SIZE = 100;'),
    // ---- the second review's survivors (each part of the create's read-back on its own, the main product's check_status, the delete's conflict, the 上架 restore, a half period) and the second fix round
    K('R06', 'the read-back does not compare share_main_stock', "        expectation('share_main_stock', req.stockMode === 'share', fromList((r) => r.shareMainStock)),\n", ''),
    K('R07', 'the read-back does not compare the start time', "        expectation('start_time', req.period === null ? '(长期有效)' : req.period.start, fromList((r) => r.startTime ?? '(长期有效)')),\n", ''),
    K('R08', 'the read-back does not compare the end time', "        expectation('end_time', req.period === null ? '(长期有效)' : req.period.end, fromList((r) => r.endTime ?? '(长期有效)')),\n", ''),
    K('R09', 'the read-back does not compare channel_type', "        expectation('channel_type', channelType, fromList((r) => r.channelType)),\n", ''),
    K('R10', 'the read-back does not compare price_follow_main', "        expectation('price_follow_main', req.priceMode === 'follow', fromList((r) => r.priceFollowMain)),\n", ''),
    K('R11', 'the read-back does not compare is_kol_exclusive', "        expectation('is_kol_exclusive', exclusive, fromList((r) => r.kolExclusive)),\n", ''),
    K('G12', 'the main product\'s check_status is not checked (the drawer lists on-sale products that are checked, check_status 3)', ' || (mainRow.checkStatus !== null && mainRow.checkStatus !== 3)', ''),
    K('G13', 'the create plan does not ask for its id in the request', 'approvedCurrent: NOTHING_YET, idInRequest: true, conflictCheck,', 'approvedCurrent: NOTHING_YET, conflictCheck,',
        'the write base only checks that the id is named in the request when the plan says so, and the create body always names the main product (main_product_id, pass_through_extra): no body this command can build lacks it, so no test can tell the plan with the flag from the plan without it; it stays as the second layer that would refuse a body that lost the id.'),
    K('G14', 'an unknown word of the price check is not shown as a warning', "const known = check.verdict === '' || check.verdict === 'pass';", 'const known = true;'),
    K('G16', 'the clean word "pass" of the price check is shown as an unknown word', "const known = check.verdict === '' || check.verdict === 'pass';", "const known = check.verdict === '';"),
    K('G15', 'a 0 above a remaining stock below 0 passes (only a positive 增 is compared)', 'else if (increment > sku.remainAssignable) problems.push', 'else if (increment > 0 && increment > sku.remainAssignable) problems.push'),
    D('S04', 'a delete whose operation was withdrawn in the meantime is sent', 'if (now !== null && refusal === null) return {', 'if (false) return {'),
    S('S05', 'the way back of a 上架 is another 上架', "const restoreTo = plan.current === ON_SALE ? 'online' : plan.current === OFFLINE ? 'offline' : null;", "const restoreTo = plan.current === ON_SALE ? 'online' : plan.current === OFFLINE ? 'online' : null;"),
    S('S06', 'a status plan does not ask for its id in the request', 'noChange: current === wanted, approvedCurrent: current, idInRequest: true,', 'noChange: current === wanted, approvedCurrent: current,',
        'the write base only checks that the id is named in the request when the plan says so, and the status body always names the channel product (channel_id, a number: an id a number cannot carry is a usage error before anything is read): no body this command can build lacks it, so no test can tell the plan with the flag from the plan without it; it stays as the second layer.'),
    CR('H05', 'a row with only one of start / end is long-term', 'longTerm: !startTime && !endTime', 'longTerm: !startTime || !endTime'),
    CB('H06', 'the data.total of the bound list is not compared with its rows', "[['data.total', data.total], ['total', json.total]]", "[['total', json.total]]"),
    CB('H07', 'the answer\'s own total of the bound list is not compared with its rows', "[['data.total', data.total], ['total', json.total]]", "[['data.total', data.total]]"),
    C('H08', 'a SKU the run chooses is read leniently', '!isObject(sku) || chosen(sku) === true', 'false'),
    C('H09', 'a SKU the run does not choose is read strictly', '!isObject(sku) || chosen(sku) === true', 'true'),
    C('H10', 'a remaining assignable stock below 0 is not a value', "'remain_assignable_stock', 'sku_main', { signed: true }", "'remain_assignable_stock', 'sku_main', { signed: false }"),
    C('H11', 'a text of digits is not the number the page makes of it', "if (typeof v === 'string' && (signed ?", "if (false && (signed ?"),
    L('L10', 'a list of UIDs on a channel product that reads 全部达人 does not need --leave-all-creators', 'const leaveBlock = leavesAll && !req.leaveAllCreators ? [', 'const leaveBlock = false ? ['),
    L('L11', 'a 专属 channel product counts as leaving 全部达人 too', 'const leavesAll = !special && !exclusive && ALL_SCOPES.includes(detail.scope);', 'const leavesAll = !special && ALL_SCOPES.includes(detail.scope);'),
    L('L12', 'the way back of a run that left 全部达人 is the swapped lists', 'if (leftAll && hasRestore) restoreAgreement = {', 'if (false) restoreAgreement = {'),
    L('L13', 'the read-back waits for a talent the answer named refused', 'asked.every((p) => named.has(p.id) || list.some(', 'asked.every((p) => list.some('),
    CB('H12', 'a total of the bound list given as a text of digits is not counted', "typeof v === 'string' && /^\\d{1,15}$/.test(v) ? Number(v) : null", 'null'),
    L('L14', 'a list of UIDs does not re-read the scope right before the send', 'if (!special && !exclusive) {\n            const now = await read.detail();', 'if (false) {\n            const now = await read.detail();'),
];

export async function main(argv, deps = {}) {
    return runner(argv, { mutants: deps.mutants ?? MUTANTS });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}

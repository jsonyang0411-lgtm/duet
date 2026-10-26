#!/usr/bin/env node
// tools/author-invite-mutants.mjs — hand-written mutants of `buyin author-invite` (src/commands/buyin/author-invite.mjs) and of its helper (src/commands/buyin/author-invite-common.mjs), and the
// runner that applies them one at a time to scratch copies.
//
//   node tools/author-invite-mutants.mjs                       run every mutant (3 at a time)
//   node tools/author-invite-mutants.mjs --only A01,C02        some of them
//   node tools/author-invite-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/author-invite-mutants.mjs --list                the table, nothing is run
//   node tools/author-invite-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// The runner is the one of tools/w0-tools-mutants.mjs (see its header): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and nothing is
// run); it is applied to a scratch copy of this working tree and the test file below is run against it with the hermetic loader; a failing run (or a timeout) means the mutant was KILLED. A mutant
// that SURVIVES must carry `explained`. Run it under `nice -n 15`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runMutants } from './w0-tools-mutants.mjs';

const DIR = 'src/commands/buyin/';
const CMD = `${DIR}author-invite.mjs`;
const COMMON = `${DIR}author-invite-common.mjs`;

export const TESTS = ['test/buyin-author-invite.test.mjs'];

/** [id, what the change does, find, replace, explained?] */
const m = (file) => (id, what, find, replace, explained) => ({ id, file, tests: TESTS, what, find, replace, explained });
const A = m(CMD);
const C = m(COMMON);

export const MUTANTS = [
    // the page's blocks
    A('A01', 'a gate that only shows an error is not a block', 'else if (!pw.opens) blocked.push(', 'else if (false) blocked.push('),
    A('A02', 'a gate type the code does not know is not a block', 'if (pw === undefined) blocked.push(', 'if (pw === undefined) pw = { opens: true }; if (false) blocked.push('),
    A('A03', 'a gate that would open the chat (connection_type not 1) is not a block', 'else if (g.connectionType !== SHOP_CONTACT_TYPE) blocked.push(', 'else if (false) blocked.push('),
    A('A04', 'the category template is not a block', 'if (g.needStrongTemplate) blocked.push(', 'if (false) blocked.push('),
    A('A05', 'a disabled button (status 99 / 101) is not a block', 'if (DISABLED.includes(state.status.status)) blocked.push(', 'if (false) blocked.push('),
    A('A06', 'a product 添加商品 does not list is not a block', 'if (state.products) for (const p of state.products) if (!p.ok) blocked.push(p.problem);', ''),
    A('A07', 'defaults that force 使用平台推荐商品 on are not a block', 'if (state.feed && !state.feed.shown && state.feed.open === true) blocked.push(', 'if (false) blocked.push('),
    // the creator, the products, the body
    A('A08', 'the first search row is taken, whatever its Douyin id', 'const exact = rows.filter((r) => r.awemeId === awemeId);', 'const exact = rows.slice(0, 1);'),
    A('A09', 'free and bought samples are swapped', 'hits[0].applyStyle === APPLY_STYLE_FREE ? SAMPLE_STATUS.NORMAL : SAMPLE_STATUS.BUY', 'hits[0].applyStyle === APPLY_STYLE_FREE ? SAMPLE_STATUS.BUY : SAMPLE_STATUS.NORMAL'),
    A('A10', 'a product listed twice is accepted', 'products.push(hits.length === 1', 'products.push(hits.length >= 1'),
    A('A11', 'the switch is sent as the defaults have it even when the page shows it', 'isOpenFeed: planned.feed.shown ? false : planned.feed.open,', 'isOpenFeed: planned.feed.open,'),
    A('A12', 'the drawer\'s reads are made although the gate stops', 'if (opens) {', 'if (true) {'),
    // the read-back and the pre-send re-read
    A('A13', 'a creator already in a conversation reads as verified after the send', 'planned?.status.status === NOT_INVITED && IN_CONVERSATION.includes(state.status.status)', 'IN_CONVERSATION.includes(state.status.status)'),
    A('A14', 'a gate that changed before the send does not stop it', 'if (gate.popwindowType !== was.popwindowType || gate.connectionType !== was.connectionType || gate.needStrongTemplate !== was.needStrongTemplate) {', 'if (false) {'),
    A('A15', 'a status that changed before the send does not stop it', 'if (now.status.status !== planned.status.status) return {', 'if (false) return {'),
    A('A16', 'the gate is not read again before the send (the plan\'s answer is reused)', "const gate = phase === 'recheck' ? await readGate(t, 'recheck') : null;", "const gate = phase === 'recheck' ? planned.gate : null;"),
    // the usage checks
    A('A17', 'a text over 150 characters is accepted', 'if (content.length > CONTENT_MAX) throw usageError(', 'if (false) throw usageError('),
    A('A18', 'no contact at all is accepted', 'if (phone === undefined && wechat === undefined) throw usageError(', 'if (false) throw usageError('),
    A('A19', 'a phone that is not the page\'s pattern is accepted', "if (phone !== undefined && !PHONE.test(phone)) throw usageError(", 'if (false) throw usageError('),
    A('A20', 'a control character in the text is accepted', 'if (CONTROL.test(content)) throw usageError(', 'if (false) throw usageError('),
    A('A21', 'a text of spaces is accepted', "if (content.trim() === '') throw usageError(", 'if (false) throw usageError('),
    // the preview's baseline and the page's leniency
    A('A22', 'the baseline a preview gave is not held to', "targets: [{ id: awemeId, to: 'invited', from: approved, note: null }]", "targets: [{ id: awemeId, to: 'invited', from: null, note: null }]"),
    A('A23', 'the gate is left out of the current value (a gate the preview did not show passes the baseline)', 'current: currentText(state.status.status, g.popwindowType)', 'current: currentText(state.status.status, -1)'),
    A('A24', 'every failure of the defaults read is swallowed, a wall too', 'if (!(err instanceof DyError) || !SWALLOWED.has(err.code)) throw err;', ''),
    A('A26', 'an error status on the defaults read is not swallowed', "const SWALLOWED = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);", "const SWALLOWED = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH']);"),
    A('A27', 'an answer that is not JSON on the defaults read is not swallowed', "const SWALLOWED = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);", "const SWALLOWED = new Set(['PLATFORM_ERROR', 'HTTP_STATUS']);"),
    A('A28', 'a login problem on the defaults read is swallowed', "const SWALLOWED = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);", "const SWALLOWED = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS', 'SESSION_EXPIRED']);"),
    C('C26', 'a flag of the defaults that is not true / false is sent as it is', "open: optionalFlag(feed.is_open_feed, what, '\"product_feed.is_open_feed\"'),", 'open: feed.is_open_feed,'),
    A('A25', 'one of --expect-status / --expect-popwindow alone is accepted', "if ((opts['expect-status'] === undefined) !== (opts['expect-popwindow'] === undefined)) throw usageError(", 'if (false) throw usageError('),
    // the helper: requests
    C('C01', 'the card goes with another account type', '        account_type: ACCOUNT_TYPE,', '        account_type: 24,'),
    C('C02', 'the entry point is UNKNOWN', 'export const ENTRY_POINT = 1;', 'export const ENTRY_POINT = 0;'),
    C('C03', 'product_setting\'s keys in another order', 'product_setting: products.map((p) => ({ product_id: p.productId, author_sample_status: p.sampleStatus })),', 'product_setting: products.map((p) => ({ author_sample_status: p.sampleStatus, product_id: p.productId })),'),
    C('C04', 'the rights in the order they were given', 'return RIGHTS.filter((r) => asked.has(r.value)).map((r) => r.value);', 'return [...asked];'),
    C('C05', '视频素材支持 sends another value', "Object.freeze({ value: 4, name: '视频素材支持', word: 'video-material' }),", "Object.freeze({ value: 5, name: '视频素材支持', word: 'video-material' }),"),
    C('C06', 'the device ids are left out of event_param', "event_param: { client_form: 'pc', web_did: '', seraph_did: '', x_pigeon_did: '' },", "event_param: { client_form: 'pc' },"),
    C('C07', 'an absent contact field is left out instead of sent empty', "contact_info: { phone: phone ?? '', wechat: wechat ?? '' },", 'contact_info: { phone, wechat },'),
    C('C08', 'is_open_feed is always sent', '...(isOpenFeed === undefined ? {} : { is_open_feed: isOpenFeed }),', 'is_open_feed: isOpenFeed ?? false,'),
    C('C09', 'the gate\'s query keys in another order', 'query: { account_id: uid, account_type: String(ACCOUNT_TYPE), account_app_id: String(ACCOUNT_APP_ID) }', 'query: { account_type: String(ACCOUNT_TYPE), account_id: uid, account_app_id: String(ACCOUNT_APP_ID) }'),
    C('C10', 'the AB switch does not change the product search', "query: ab ? { page_size: '20', query, cursor: '0', uid } : { page: '1', page_size: '5', query },", "query: { page: '1', page_size: '5', query },"),
    // the helper: the page's rules and the readers
    C('C11', '建联提醒 (2) blocks', "2: { name: 'PopFirstTime', opens: true, confirm: true },", "2: { name: 'PopFirstTime', opens: false, why: 'x' },"),
    C('C12', '无法查看联系方式 (5) goes on', "5: { name: 'PopNoViewContactInfo', opens: false, why:", "5: { name: 'PopNoViewContactInfo', opens: true, why:"),
    C('C13', 'a missing popwindow_type is not the page\'s -1', "optionalInt(data.popwindow_type, what, '\"popwindow_type\"', -1)", "optionalInt(data.popwindow_type, what, '\"popwindow_type\"', 1)"),
    C('C14', 'a missing connection_type counts as ShopContactType', "connectionType: optionalInt(data.connection_type, what, '\"connection_type\"', undefined),", "connectionType: optionalInt(data.connection_type, what, '\"connection_type\"', 1),"),
    C('C15', 'the AB switch reads a number', "return map.cos_ratio === '1';", 'return map.cos_ratio === 1;'),
    C('C16', 'the first of several status entries is taken', 'if (mine.length !== 1) throw mismatch(', 'if (mine.length < 1) throw mismatch('),
    C('C17', 'a status that is not a whole number is read as one', "status: wholeOf(mine[0].status, what, '\"status\"')", 'status: Number(mine[0].status)'),
    C('C18', '继续沟通 includes 在线沟通 (100)', 'export const IN_CONVERSATION = Object.freeze([2, 3, 4]);', 'export const IN_CONVERSATION = Object.freeze([2, 3, 4, 100]);'),
    C('C19', 'the platform\'s words about samples are dropped', "else if (typeof reason.reason === 'string' && reason.reason.trim() !== '') onReason(reason.reason);", ''),
    C('C20', 'a sample_failed_reason that is not { reason } is no anomaly', "if (!isObject(reason) || (reason.reason !== undefined && reason.reason !== null && typeof reason.reason !== 'string')) anomalies.push(", 'if (false) anomalies.push('),
    C('C22', 'a null popwindow_type is read as the default -1', "if (data.popwindow_type === null) throw mismatch(", 'if (false) throw mismatch('),
    C('C23', 'only 99 disables the button (101 does too in the row\'s wrapper)', 'export const DISABLED = Object.freeze([99, 101]);', 'export const DISABLED = Object.freeze([99]);'),
    C('C24', 'a promotion_list of null stops the run instead of being an empty list', 'if (data.promotion_list === undefined || data.promotion_list === null) return [];', ''),
    C('C25', 'an AB answer without data stops the run instead of reading false', "if (json?.data === undefined || json?.data === null) return false;", ''),
    C('C21', 'a product id is read loosely (any text)', "const productId = idOf(row.product_id, what, `row ${i} \"product_id\"`);", 'const productId = String(row.product_id);'),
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

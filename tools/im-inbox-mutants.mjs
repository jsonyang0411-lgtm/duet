#!/usr/bin/env node
// tools/im-inbox-mutants.mjs — hand-written mutants of `buyin im-inbox` (src/commands/buyin/im-inbox.mjs): the page function (P..), the messages (M..), the window and the cursor (W..),
// the contact cards (C..) and the command around them (R..).
//
//   node tools/im-inbox-mutants.mjs                       run every mutant (3 at a time)
//   node tools/im-inbox-mutants.mjs --only P01,C02        some of them
//   node tools/im-inbox-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/im-inbox-mutants.mjs --list                the table, nothing is run
//   node tools/im-inbox-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// The runner is the one of tools/w0-tools-mutants.mjs (see its header): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and nothing is
// run); it is applied to a scratch copy of this working tree and the test files below are run against it with the hermetic loader; a failing run (or a timeout) means the mutant was KILLED. A mutant
// that SURVIVES must carry `explained`. Run it under `nice -n 15`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runMutants } from './w0-tools-mutants.mjs';

const CMD = 'src/commands/buyin/im-inbox.mjs';

export const TESTS = ['test/buyin-im-inbox.test.mjs'];

/** [id, what the change does, find, replace, explained?] */
const X = (id, what, find, replace, explained) => ({ id, file: CMD, tests: TESTS, what, find, replace, explained });

export const MUTANTS = [
    // the page function
    X('P01', 'the known module is taken without looking that its source is the store\'s', 'let id = req.m[p.storeModule] && sourceOf(p.storeModule).includes(p.storeSource) ? p.storeModule : null;', 'let id = req.m[p.storeModule] ? p.storeModule : null;'),
    X('P02', 'another build: the modules are not searched for the store\'s source', 'if (id === null) id = Object.keys(req.m).find((k) => sourceOf(k).includes(p.storeSource)) ?? null;', ''),
    X('P03', 'the store\'s shape is not checked', "if (!contacts || !store.userInfoMap || typeof store.userInfoMap.get !== 'function' || !me) return { ok: false, why: 'store-shape', storeModule: id, ...base };", ''),
    X('P04', 'every message is the shop\'s', "side: m.isFromService === true ? 'shop'", "side: m.isFromService !== undefined ? 'shop'"),
    X('P05', 'anybody who is not the shop is the creator', "(peer !== '' && sender === peer ? 'creator' : 'other')", "'creator'"),
    X('P06', 'the creator\'s IM id leaves the page', 'return { conversationId: str(c.conversationId), buyinId: str(u.outerId),', 'return { conversationId: str(c.conversationId), peer, buyinId: str(u.outerId),'),
    X('P07', 'the websocket counts as open in any state', 'wsOpen: Boolean(ws && ws.readyState === WebSocket.OPEN)', 'wsOpen: Boolean(ws)'),
    // the messages
    X('M01', 'a notice shown to one side is a line', 'if (m.notice) return { drop: DROP.notice };', ''),
    X('M02', 'a recalled message is kept', 'if (m.recalled) return { drop: DROP.recalled };', ''),
    X('M03', 'a message hidden from this account is kept', 'if (m.hidden) return { drop: DROP.hidden };', ''),
    X('M04', 'a third party\'s message is kept', "if (m.side !== 'creator' && m.side !== 'shop') return { drop: DROP.other };", ''),
    X('M05', 'a message without a server id is kept', 'if (!SERVER_ID.test(m.serverId)) return { drop: DROP.noId };', ''),
    X('M06', 'the shop\'s own contact card is taken for the creator\'s', "return m.side === 'creator'\n                ? {", "return true\n                ? {"),
    X('M07', 'the text is not trimmed', "const content = clip(String(m.content ?? '').trim(), TEXT_MAX);", "const content = clip(String(m.content ?? ''), TEXT_MAX);"),
    X('M08', 'the messages go out newest first', 'messages.sort((a, b) => a.at - b.at ||', 'messages.sort((a, b) => b.at - a.at ||'),
    // the window and the cursor
    X('W01', 'no overlap after a run that was not cut', 'cursor.t - (cursor.cut ? 0 : OVERLAP_MS)', 'cursor.t'),
    X('W02', 'the overlap after a cut run too', 'cursor.t - (cursor.cut ? 0 : OVERLAP_MS)', 'cursor.t - OVERLAP_MS'),
    X('W03', 'the newest activity first', 'active.sort((a, b) => a.newest - b.newest ||', 'active.sort((a, b) => b.newest - a.newest ||'),
    X('W04', '--limit is not applied', 'const picked = active.slice(0, limit);', 'const picked = active;'),
    X('W05', 'the cursor can go back', 'const t = Math.max(cursor?.t ?? 0, ', 'const t = Math.max(0, '),
    X('W06', 'a cut run does not say so in its cursor', '...(cut ? { cut: true } : {})', '...{}'),
    X('W07', 'the first window is 48 hours', 'export const FIRST_WINDOW_MS = 24 * 3600 * 1000;', 'export const FIRST_WINDOW_MS = 48 * 3600 * 1000;'),
    X('W08', 'a cursor of another version is a usage error', 'if (v.v !== 1) {', 'if (false) {'),
    X('W09', '--limit 51 is taken', 'Number(raw) > MAX_LIMIT) throw usageError', 'Number(raw) > MAX_LIMIT + 1) throw usageError'),
    // the contact cards
    X('C01', 'cards of any age are read', 'now - m.at <= CONTACT_MAX_AGE_MS && ', ''),
    X('C02', 'a card is read as often as it appears', ' && !cards.includes(m.cardId)) cards.push(m.cardId);', ') cards.push(m.cardId);'),
    X('C03', '25 cards a request', 'export const CONTACT_BATCH = 20;', 'export const CONTACT_BATCH = 25;'),
    X('C04', 'the card type of the invite card', 'export const CONTACT_CARD_TYPE = 1;', 'export const CONTACT_CARD_TYPE = 0;'),
    X('C05', 'a failed card read fails the run', 'if (!(err instanceof DyError) || [EXIT.RISK, EXIT.AUTH, EXIT.IDENTITY, EXIT.INTERRUPTED].includes(err.exitCode)) throw err;', 'throw err;'),
    X('C06', 'a wall at the card read does not stop the run', '[EXIT.RISK, EXIT.AUTH, EXIT.IDENTITY, EXIT.INTERRUPTED]', '[EXIT.AUTH, EXIT.IDENTITY, EXIT.INTERRUPTED]'),
    X('C07', 'the phone is printed as the wechat', "const wechat = valueOf(info.wechat, what, 'wechat');", "const wechat = valueOf(info.phone, what, 'wechat');"),
    X('C08', 'a value that is not a text is taken as one', 'if (typeof v !== \'string\') throw schemaMismatch(what, `"${field}" is a ${typeof v}, not a text`);', "if (typeof v !== 'string') return String(v);"),
    X('C09', 'the card\'s own text is not shown', '...(cardText ? { text: `[联系方式卡片] ${cardText}` } : {})', '...{}'),
    X('C10', 'an unanswered card says it is older', "return cards.includes(m.cardId) ? { unavailable: true, why: 'not-answered' } : { unavailable: true, why: 'older' };", "return { unavailable: true, why: 'older' };"),
    // the command
    X('R01', 'the page\'s shop is not compared with the one expected', 'if (expectedShop !== undefined && snap.shopId !== String(expectedShop)) {', 'if (false) {'),
    X('R02', 'the websocket is not looked at', 'if (!snap.wsOpen) {', 'if (false) {'),
    X('R03', 'any 百应 tab is taken for the chat page', 'const chats = onSite.filter((p) => new URL(p.url).pathname.startsWith(CHAT_PATH));', 'const chats = onSite;'),
    X('R04', 'the last chat tab is read', 'return { tab: chats[0], chatTabs: chats.length };', 'return { tab: chats[chats.length - 1], chatTabs: chats.length };'),
    X('R05', 'the nicknames are printed without --names', '...(names && c.nickname ? {', '...(c.nickname ? {'),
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

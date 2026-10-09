// `buyin peer-favorite-set`: ADD a peer shop to the 同行参考 page's 我的收藏, or REMOVE it — the shop card's 收藏店铺 / 已收藏 button (WRITE: a preview unless --execute).
// Function BY-08.
//
// The page function: 同行参考 (/dashboard/servicehall/peer-reference), a shop card's button — 收藏店铺 on a shop that is not a favourite (a click adds it), 已收藏 on one
// that is (a click removes it; the page logs the two clicks as 收藏店铺 / 取消收藏); the platform function is ShopCollect (POST
// /square_pc_api/peer/shopCollect, a JSON body { action, sec_shop_id }: action 1 adds, 0 removes). What changes on the platform: the shop's own list of bookmarked peer
// shops (我的收藏) — it gains or loses that shop. It is a bookmark of the shop's own: nothing in the page's code says the peer shop is told, and it costs nothing; the page
// refuses an add once 1000 shops are bookmarked (the answer's data.has_limit). It is undone with this same command the other way (the result's restore says which;
// the way back names the same token, whose stability between answers is not established — see THE KEY below).
// The request, the list it reads and reads back, and the page's rules: see peer-favorites-common.mjs (evidence grade B, from the page's own code; NOTHING of this family
// has been captured — the list, the button and its answer included).
//
// THE KEY AND THE READ-BACK: the shop is named by its sec_shop_id (the token `buyin peer-shops` / `buyin peer-favorites` print). Whether the platform gives a shop the same
// token in every answer is NOT established, so the state is read from the 我的收藏 list itself — ALL of it (every category, page after page until has_more false; a read cut
// by --max-pages decides nothing) — and the command never claims more than the token shows:
//   --to favorited:   the token is in the list → NO_CHANGE_NEEDED; not in a complete list → the add is sent; the read-back must FIND the token in the list (VERIFIED_SUCCESS);
//                     a list without it after an acknowledged add is ACCEPTED_UNVERIFIED (the add may have worked under another token: read `buyin peer-favorites`).
//   --to unfavorited: the token must be IN the list before anything is sent (absence proves nothing when tokens may change: such a target is "not found" and nothing is
//                     sent — never NO_CHANGE_NEEDED); after the remove, VERIFIED_SUCCESS needs a complete list with NEITHER the token NOR any row of the name the
//                     token's row had before the write: a token that is gone does not show the shop is gone when the platform may have given it a new one since
//                     (namesakeDoubt). A row of that name leaves the remove ACCEPTED_UNVERIFIED, with a note to look for the shop by name.
// A read-back that leaves the shop unsettled says why in the result's notes. A list that changes while it is read (a page repeating an earlier page's first row) is
// SCHEMA_MISMATCH and stops the run before anything is sent.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job:
// see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only the shapes the page's code reads; real execution NOT
// authorized; never executed on a real account; the write was never captured and neither was any answer of the list.

import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import {
    OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, answerAnomalies, finishParse, isObject, kindOf, postJson, runCoopWrite,
} from './coop-common.mjs';
import { ACTION, COLLECT_PATH, FAVORITES_LIMIT, PAGE_SIZE, readFavorites } from './peer-favorites-common.mjs';

/** The two states, as this command says them: the shop is in 我的收藏, or it is not. */
export const STATE_WORDS = Object.freeze(['favorited', 'unfavorited']);
/** Pages of 我的收藏 a read may take: enough for the page's own limit, and at most this. */
export const DEFAULT_MAX_PAGES = FAVORITES_LIMIT / PAGE_SIZE;
export const MAX_PAGES_LIMIT = 100;
/** A token as the shop cards carry it: no spaces or control characters, at most 256 characters. */
const TOKEN = /^[\x21-\x7e]{1,256}$/;

export const options = {
    'sec-shop-id': { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, 'max-pages': { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin peer-favorite-set — ADD a peer shop to 同行参考 › 我的收藏, or REMOVE it: a shop card's 收藏店铺 / 已收藏 button (WRITE: a preview unless --execute)

  --sec-shop-id <t>    the shop: its secShopId token as "buyin peer-shops" or "buyin peer-favorites" prints it — ONE a run, like the card's button
  --to <state>         favorited (收藏店铺: add it) | unfavorited (remove it: the click on 已收藏 that the page logs as 取消收藏)
  --from <state>       the state you approved (favorited | unfavorited): a shop that no longer reads it is not written
  --max-pages <n>      pages of 我的收藏 (${PAGE_SIZE} a page) a read may take (default ${DEFAULT_MAX_PAGES}: the page's limit of ${FAVORITES_LIMIT} shops; at most ${MAX_PAGES_LIMIT});
                       a read cut short decides nothing and nothing is sent
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the button of a shop card on 同行参考 — it reads 收藏店铺 on a shop that is not a favourite and 已收藏 on one that is, and a click adds or removes
the shop (the page logs the two clicks as 收藏店铺 / 取消收藏); platform function ShopCollect, a JSON body { action, sec_shop_id } (1 adds, 0 removes).
What it changes: the shop's own bookmark list (我的收藏) gains or loses that shop; the page refuses an add at ${FAVORITES_LIMIT} bookmarks (data.has_limit: FAILED with
that reason). Undo it with this command the other way (the result's restore; it names the same token, and whether a token stays valid is not established:
after a remove, take a fresh token from "buyin peer-shops" if the re-add is refused). The state is read from the WHOLE 我的收藏 list (every category, until
has_more false), before the write and again after it: an add is VERIFIED only when the token is then in the list; a remove is sent only for a token that IS in the list,
and VERIFIED only when a complete list has neither the token nor a shop of the name its row had before the write (a shop of that name under another token may be
the same shop: ACCEPTED_UNVERIFIED). Whether the platform gives a shop the same token in every answer is not established: a token that is not in the list
cannot be removed by this command (nothing is sent), and an add that the list does not show afterwards is ACCEPTED_UNVERIFIED — look for the shop by name in
"buyin peer-favorites" before running anything again (the result's notes say why a read-back left the shop unsettled).
Not verified: ANY request of this family on the wire — the list's answer, the write and its answer; whether a peer shop learns of a bookmark (nothing in the
page's code says so).
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const stateWord = (raw, where) => {
    if (typeof raw !== 'string' || !STATE_WORDS.includes(raw)) throw usageError(`${where} must be one of ${STATE_WORDS.join(', ')}`);
    return raw;
};

/**
 * The answer of ShopCollect as the page reads it: success is the envelope's (st 0, through the shared helper's test), and data.has_limit set means the platform refused
 * the add — the bookmarks are full — which is this target's failure, in the page's own words. data must be an object or absent; has_limit true, false or absent. Anything
 * else is an anomaly (the target is then INDETERMINATE and the read-back decides).
 */
export function parseCollect(data, o) {
    const anomalies = answerAnomalies(o.envelope, data, ['has_limit']);
    // the base hands over `data` as an object (a list or a text inside the envelope becomes {}): the kind is read from the envelope itself
    const sentData = isObject(o.envelope) ? o.envelope.data : undefined;
    if (sentData !== undefined && sentData !== null && !isObject(sentData)) {
        anomalies.push(`the answer's data is ${kindOf(sentData)}, not an object`);
        return finishParse({}, o, anomalies);
    }
    const limit = data?.has_limit;
    if (limit !== undefined && limit !== null && typeof limit !== 'boolean') anomalies.push(`the answer's data.has_limit is ${kindOf(limit)}, not true or false`);
    if (limit === true) {
        return finishParse({
            errorCount: o.expectedIds.length,
            errorDetails: o.expectedIds.map((id) => ({ [o.idKind]: id, msg: `收藏数量已达上限 — the platform says the bookmarks are full (data.has_limit; the page's limit is ${FAVORITES_LIMIT}); nothing was added` })),
        }, o, anomalies);
    }
    return finishParse({}, o, anomalies);
}

/** A shop row as the preview names it: its name and counts (the projection's own words), never more. */
const describeShop = (row) => (row ? `peer shop "${typeof row.name === 'string' ? row.name : '(no name)'}"` : 'the shop');

/** Why a read of 我的收藏 that did not find the token is not a whole list (readHasMorePages' result): the reason, and what the caller can do about it. */
export function whyIncomplete(scan) {
    if (scan.duplicateIds?.length) return `the list repeated rows while it was read (${scan.duplicateIds.length} repeated): it changed meanwhile, so absence from it proves nothing — run again later`;
    if (scan.stopped) return `the list stopped answering rows although the platform said there is more (${scan.stopped}): it cannot be read whole now`;
    return `the token was not found in the first ${scan.pages} page(s) and the list goes on: raise --max-pages`;
}

/**
 * What keeps a complete read-back WITHOUT the token from proving a remove — null when nothing does. Whether the platform gives a shop the same token in every answer
 * is not established, so the shop may still be in 我的收藏 under a token given since the write: the read-back is searched for the row the token named BEFORE the
 * write (`before`), by its name. The name alone, not peer-shops' row key (name and two counts): the counts are 30-day figures that may move between two reads, and a
 * looser match can only make the command more careful — a shop of the same name (another shop, or this one) is never claimed gone. A row without a name text gives
 * nothing to look for, and the remove then cannot be verified this way at all.
 */
export function namesakeDoubt(before, rows) {
    const name = before?.name;
    if (typeof name !== 'string' || name === '') return 'the shop\'s row as read before the write has no name to look for, so the shop under another token cannot be ruled out';
    const same = rows.filter((r) => r.name === name).length;
    if (same === 0) return null;
    return `${same} row(s) named "${name}" are in it under another token: the shop may still be a favourite under a token the platform gave it since (not established), or another shop has that name`;
}

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const token = opts['sec-shop-id'];
    if (token === undefined) throw usageError('--sec-shop-id <token> is required (the secShopId "buyin peer-shops" or "buyin peer-favorites" prints)');
    if (typeof token !== 'string' || !TOKEN.test(token)) throw usageError('--sec-shop-id must be the token as printed: 1 to 256 visible characters, no spaces');
    if (opts.to === undefined) throw usageError(`--to <${STATE_WORDS.join(' | ')}> is required`);
    const to = stateWord(opts.to, '--to');
    const from = opts.from === undefined ? null : stateWord(opts.from, '--from');
    const maxPages = positiveInt(opts, 'max-pages', DEFAULT_MAX_PAGES);
    if (maxPages > MAX_PAGES_LIMIT) throw usageError(`--max-pages is at most ${MAX_PAGES_LIMIT}`);
    // The row the token named in the plan-time read (a remove is sent only for a token that read found): the read-back of a remove looks for its name.
    let planRow = null;
    // Why the read-back left the shop unsettled (null: it settled it, or there was none): said in the result's notes once the run is over.
    let readBackDoubt = null;
    return runCoopWrite({
        command: 'peer-favorite-set', endpointName: 'square_pc_api/peer/shopCollect', idKind: 'sec_shop_id', targets: [{ id: token, to, from, note: null }], maxTargets: 1,
        restorable: true, parse: parseCollect,
        async read(t, ids, { phase }) {
            const scan = await readFavorites(t, { mainCate: '', maxPages, what: `我的收藏 (${phase})` });
            const states = new Map();
            const why = new Map();
            const found = scan.rows.find((r) => r.sec_shop_id === ids[0]) ?? null;
            if (phase === 'plan') planRow = found;
            const where = `我的收藏 (every category: ${scan.pages} page(s), ${scan.returned} row(s))`;
            // the shop is left out of `states` (neither in the list nor proven absent), and the reason kept
            const unsettled = (reason) => {
                why.set(ids[0], reason);
                if (phase === 'verify') readBackDoubt = reason;
            };
            if (found) {
                states.set(ids[0], { word: 'favorited', row: found });
            } else if (!scan.complete) {
                unsettled(`我的收藏 was not read whole — ${whyIncomplete(scan)}; ${phase === 'verify' ? 'it neither shows the token nor rules it out' : 'nothing would be sent for it'}`);
            } else if (to === 'favorited') {
                states.set(ids[0], { word: 'unfavorited', row: null });
            } else if (phase === 'verify') {
                const doubt = namesakeDoubt(planRow, scan.rows);
                if (doubt === null) states.set(ids[0], { word: 'unfavorited', row: null });
                else unsettled(`the token is gone from ${where}, but ${doubt}`);
            } else {
                states.set(ids[0], null);
                why.set(ids[0], `the token is not in ${where}: either the shop is not a favourite, or the platform gives it another token in another answer (not established) — nothing would be sent for it; find the shop in "buyin peer-favorites" and use the token printed there`);
            }
            return { states, why, notes: [`${where}${scan.complete ? '' : ' — not complete'}`], scan };
        },
        evaluate(state, target) {
            const now = state.word === 'favorited' ? `${describeShop(state.row)} is in 我的收藏` : 'the token is not in 我的收藏 (the whole list was read)';
            const then = target.to === 'favorited' ? 'it would be ADDED (收藏店铺)' : 'it would be REMOVED (取消收藏)';
            return {
                current: state.word, desired: target.to, matches: (v) => v === target.to, noChange: state.word === target.to, blocked: [],
                previewDetail: `${now}; ${then}`,
            };
        },
        request: (accepted) => postJson(COLLECT_PATH, { action: accepted[0].target.to === 'favorited' ? ACTION.add : ACTION.cancel, sec_shop_id: accepted[0].target.id }),
        readValue: (state) => state.word,
        notesFor(run) {
            const item = run.items?.[0];
            const look = 'Look for the shop by name in "buyin peer-favorites" before sending anything again.';
            if (readBackDoubt !== null) return [`the read-back did not settle the shop: ${readBackDoubt}. ${look}`];
            if (to === 'favorited' && item?.outcome === 'ACCEPTED_UNVERIFIED') {
                return [`the add was acknowledged, but the token is not in 我的收藏 as read back: the platform may give the shop another token in another answer (not established). ${look}`];
            }
            return [];
        },
        extra: (first) => ({ favorites: { pages: first.scan.pages, rows: first.scan.returned, complete: first.scan.complete, mainCate: 'all' } }),
    }, opts, ctx);
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import * as listings from '../src/commands/qianchuan/create-listings-overall.mjs';
import * as readback from '../src/commands/qianchuan/create-readback-overall.mjs';
import { announcingPause } from '../src/commands/qianchuan/read-back.mjs';
import {
    EXISTING_OVERALL, OP_PATH, PLAN_ID, closedAll, createsOf, fresh, flags, item, makeGo, overallDetail,
} from './qianchuan-create-overall-helpers.mjs';

// THE LONG-WAIT NOTE SAYS ONLY WHAT THE RUN KNOWS. When the patient read of the listings after a create goes on past the shared waits (create-readback-overall.mjs listingsLongWaitNote) it says one line on
// stderr, once, before the fourth wait. It was built from the plan id alone and said things the run did not know (the independent review of f586adc, S3): "the create was answered (plan X)" when the answer was
// lost or named no plan and X came from the lookup by name; "read … --id X" when X is an existing plan the answer wrongly named (the [PAUSED_OTHER_PLAN] case); "the platform's totals lag behind its rows" when
// the listing is SHORT (rows fewer than its total); nothing about the plan being ON for the whole wait when --pause-after-create was not given; "the listings were read 8 times" when only the open listing was.
// Now it says where the plan id comes from, does not send the operator to a stranger plan, names the cause by what the open listings show (rows more than the total: the lag; rows fewer: stopped short), says
// the plan is ON until it is paused when nothing pauses it, which listing was read how often, and how many plans the baseline holds (E: the comparison is made when the read ends and the baseline exists only in
// the process). Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const NAME = '测试商品乘方A';
const STRANGER_NAME = '原有乘方计划甲';
const REAL = ['--execute'];
const PAUSE = '--pause-after-create';
const PRODUCT = listings.LISTINGS[0].label;
const noteOf = (r) => {
    const lines = r.err.split('\n').filter((l) => l.includes('its read-back is going on'));
    assert.equal(lines.length, 1, `said once: ${r.err}`);
    return lines[0];
};

/** A total that is one short of the rows for every read made while a plan of the run exists: the platform's lag. */
const lagFor = (reads, plans = 0) => {
    let n = 0;
    return (rows, state) => (Object.keys(state.plans).length > plans && (n += 1) <= reads ? Math.max(0, rows - 1) : rows);
};
/** A total that is two MORE than the rows once a plan of the run exists: a list that stopped short. */
const shortAfterCreate = (rows, state) => (Object.keys(state.plans).length > 0 ? rows + 2 : rows);
/** The answer names an existing 乘方 plan; the plan this run made is another. */
const stranger = (over = {}) => {
    const state = fresh({ write: 'stranger', summaryTotal: lagFor(99, 1), ...over });
    state.strangerId = EXISTING_OVERALL;
    state.plans[EXISTING_OVERALL] = overallDetail(EXISTING_OVERALL, { over: { name: STRANGER_NAME } });
    return state;
};

test('the plan id comes from the ANSWER and no pause was asked for: the note says so, says what the detail read at the start of the read-back showed of the plan (ON) and that nothing pauses it, which listing was read how often, how many plans the baseline holds — in these words', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }));
    assert.equal(r.code, 1);
    assert.equal(noteOf(r), `note: the create was answered (the answer names plan ${PLAN_ID}) and its read-back is going on: after 4 reads (12.5 seconds of waiting) the plan listings are still not all read to their end`
        + ' — the platform\'s totals lag behind its rows after a create. Reading on — reads only, the create is not sent again: at most 4 more reads and 75 seconds more of waiting, 87.5 seconds in all;'
        + ` so far ${PRODUCT} 4 times, the other 5 listings once; then one closing read of every listing the last round did not read.`
        + ` The detail read at the start of the read-back shows plan ${PLAN_ID} ON; this run sent no pause (--pause-after-create was not given) — qianchuan plan-switch --id ${PLAN_ID} --to off pauses it.`
        + ' 3 plans were listed just before the send; the comparison with the listings after the create is made when this read has ended (the alarm for a plan that went away or changed is said then), and only this process holds those plans.'
        + ` Stopped now (Ctrl-C), the run ends with no verdict: read qianchuan campaign-detail --id ${PLAN_ID} and qianchuan uni-campaigns --scene all before doing anything, and do NOT create again.`);
    assert.ok(!noteOf(r).includes('[OTHER_PLANS_CHANGED]'), 'the tag of the alarm is the alarm\'s alone: runs and tests count it');
    assert.equal(createsOf(r).length, 1);
    closedAll(r);
});

// ---- the note says WHAT the read is waiting for: a plan the 乘方 table does not list yet, a total that lags, or both (the third real create, 2026-10-12, docs/VALIDATION.md section 58: the row itself came late) ----

/** What the note says after "what is waited for", for a plan found by the answer, ON, with no pause asked for and 3 plans in the baseline: from "so far" on. */
const COUNTS_AND_TAIL = (counts) => ` so far ${counts}; then one closing read of every listing the last round did not read.`
    + ` The detail read at the start of the read-back shows plan ${PLAN_ID} ON; this run sent no pause (--pause-after-create was not given) — qianchuan plan-switch --id ${PLAN_ID} --to off pauses it.`
    + ' 3 plans were listed just before the send; the comparison with the listings after the create is made when this read has ended (the alarm for a plan that went away or changed is said then), and only this process holds those plans.'
    + ` Stopped now (Ctrl-C), the run ends with no verdict: read qianchuan campaign-detail --id ${PLAN_ID} and qianchuan uni-campaigns --scene all before doing anything, and do NOT create again.`;
const ANSWERED = `note: the create was answered (the answer names plan ${PLAN_ID}) and its read-back is going on: after 4 reads (12.5 seconds of waiting) `;
const READING_ON = ' Reading on — reads only, the create is not sent again: at most 4 more reads and 75 seconds more of waiting, 87.5 seconds in all;';

test('a plan the 乘方 table does not list yet while EVERY listing is complete is waited for past the shared waits - and the note says that, not "the plan listings are still not all read to their end"', async () => {
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 99 }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(noteOf(r), `${ANSWERED}the 商品乘方 table still does not list plan ${PLAN_ID}, although every plan listing was read to its end`
        + ` — the platform can list a new plan late after a create.${READING_ON}${COUNTS_AND_TAIL(`${PRODUCT} 4 times, the other 5 listings once`)}`);
    assert.ok(!noteOf(r).includes('not all read to their end') && !noteOf(r).includes('totals lag'), 'no listing is open: no total lags');
    assert.equal(createsOf(r).length, 1);
    closedAll(r);
});

test('a plan that is not listed yet AND a total that lags: the note names both, the plan first', async () => {
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 99, summaryTotal: lagFor(99) }));
    assert.equal(r.code, 1);
    assert.equal(noteOf(r), `${ANSWERED}the 商品乘方 table still does not list plan ${PLAN_ID} and the plan listings are still not all read to their end`
        + ` — the platform can list a new plan late after a create; the platform's totals lag behind its rows after a create.${READING_ON}${COUNTS_AND_TAIL(`${PRODUCT} 4 times, the other 5 listings once`)}`);
});

test('a plan that is listed from the start and a total that lags: the note is as it was - the listings are not all read to their end, nothing about the plan', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }));
    const note = noteOf(r);
    assert.ok(note.startsWith(`${ANSWERED}the plan listings are still not all read to their end — the platform's totals lag behind its rows after a create.${READING_ON}`), note);
    assert.ok(!note.includes('does not list plan'), note);
});

test('listingsLongWaitNote says what is waited for by the LAST round of the record: the plan not listed, the open listings, both, neither known (no record, or a round that did not look for a plan)', () => {
    const ALL = listings.LISTINGS.map((l) => l.label);
    const known = { id: PLAN_ID, name: NAME, fromAnswer: true, otherName: null, pauseOption: false, planSwitch: 'on', baselineCount: 3 };
    const round = (read, planListed, incomplete = []) => ({ read, listings: read === 1 ? ALL : [ALL[0]], incomplete, planListed });
    const rounds = (planListed) => [round(1, false), round(2, false), round(3, false), round(4, planListed)];
    const open = [{ listing: ALL[0], rows: 3, total: 2 }];
    const said = (record) => readback.listingsLongWaitNote({ ...known, record }).split(' Reading on')[0].split('(12.5 seconds of waiting) ')[1];
    // not listed, nothing open
    assert.equal(said({ rounds: rounds(false), closing: null, stillIncomplete: [] }),
        `the 商品乘方 table still does not list plan ${PLAN_ID}, although every plan listing was read to its end — the platform can list a new plan late after a create.`);
    // not listed and open
    assert.equal(said({ rounds: rounds(false), closing: null, stillIncomplete: open }),
        `the 商品乘方 table still does not list plan ${PLAN_ID} and the plan listings are still not all read to their end — the platform can list a new plan late after a create; the platform's totals lag behind its rows after a create.`);
    // listed (in the last round, though it was not before), open
    assert.equal(said({ rounds: rounds(true), closing: null, stillIncomplete: open }),
        'the plan listings are still not all read to their end — the platform\'s totals lag behind its rows after a create.');
    // listed in the last round and nothing open: nothing to wait for - what the older rounds said does not count
    assert.equal(said({ rounds: rounds(true), closing: null, stillIncomplete: [] }), 'the plan listings are not settled yet: a listing is not read to its end, or the 商品乘方 table does not list plan ' + `${PLAN_ID} yet.`);
    // the last round did not look for a plan (planListed null): only the open listings can be said
    assert.equal(said({ rounds: [round(1, null, open), round(2, null, open), round(3, null, open), round(4, null, open)], closing: null, stillIncomplete: open }),
        'the plan listings are still not all read to their end — the platform\'s totals lag behind its rows after a create.');
    // no record, or a record without rounds: both are said as possible
    for (const record of [null, undefined, { rounds: [], closing: null, stillIncomplete: [] }]) {
        assert.equal(said(record), `the plan listings are not settled yet: a listing is not read to its end, or the 商品乘方 table does not list plan ${PLAN_ID} yet.`, JSON.stringify(record));
    }
});

test('with --pause-after-create and the id from the answer: the note says what the detail read showed (OFF: the pause landed), that the pause was sent before the read-back and that its row tells whether it landed - not that the plan is ON', async () => {
    const r = await go([...flags(), ...REAL, PAUSE], fresh({ summaryTotal: lagFor(99) }));
    const note = noteOf(r);
    assert.ok(note.includes(`The detail read at the start of the read-back shows plan ${PLAN_ID} OFF (paused); --pause-after-create sent the pause before the read-back (its row in the result says whether it landed).`), note);
    assert.ok(!note.includes('is ON until it is paused') && !note.includes('plan-switch'), note);
    assert.equal(item(r, 1).outcome, 'VERIFIED_SUCCESS');
});

test('SV3: the note says what the run\'s OWN detail read showed of the plan - a plan the platform made paused is not called ON; one still ON after the pause was sent is, with the way to pause it; an unknown switch is said to be unknown', async () => {
    // the platform made the plan paused (the stored plan reads adOptType 1 after the create); no pause is asked for
    const paused = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99), afterCreate: (st) => { for (const d of Object.values(st.plans)) d.adDetailInfo.adOptType = 1; } }));
    assert.equal(paused.json().readBack.switch, 'off');
    const pausedNote = noteOf(paused);
    assert.ok(pausedNote.includes(`The detail read at the start of the read-back shows plan ${PLAN_ID} OFF (paused); this run sent no pause (--pause-after-create was not given).`), pausedNote);
    assert.ok(!pausedNote.includes('plan-switch'), 'nothing to pause');
    assert.ok(!pausedNote.includes('is ON until it is paused'), pausedNote);
    // the pause was sent but the platform refused it, so the plan still reads ON: the note says ON, that the pause was sent, and the way to pause it
    const on = await go([...flags(), ...REAL, PAUSE], fresh({ summaryTotal: lagFor(99) }), { override: (req) => (req.url.pathname === OP_PATH ? { status_code: 40001, message: '操作失败' } : undefined) });
    const onNote = noteOf(on);
    assert.ok(onNote.includes(`The detail read at the start of the read-back shows plan ${PLAN_ID} ON; --pause-after-create sent the pause before the read-back (its row in the result says whether it landed) — qianchuan plan-switch --id ${PLAN_ID} --to off pauses it.`), onNote);
    // a switch that is neither on nor off (a value the tool does not know)
    const known = { id: PLAN_ID, name: NAME, fromAnswer: true, otherName: null, pauseOption: false, baselineCount: 3, record: null };
    const unknown = readback.listingsLongWaitNote({ ...known, planSwitch: '(unknown: adOptType 9)' });
    assert.ok(unknown.includes(`The detail read at the start of the read-back did not tell whether plan ${PLAN_ID} is on; this run sent no pause (--pause-after-create was not given) — read qianchuan campaign-detail --id ${PLAN_ID}.`), unknown);
    const none = readback.listingsLongWaitNote(known);
    assert.ok(none.includes('did not tell whether plan'), 'no detail read given: unknown, not ON');
});

test('a LOST answer, an answer without an adId, an answer with only an orderId: the id comes from the lookup by the exact name — the note says no plan id came back (not that an answer named none, not "the create was answered"), and that a plan found only by its name is never paused by the option', async () => {
    for (const write of ['lost', 'noid', 'orderonly']) {
        for (const withPause of [false, true]) {
            const r = await go([...flags(), ...REAL, ...(withPause ? [PAUSE] : [])], fresh({ write, summaryTotal: lagFor(99) }));
            const note = noteOf(r);
            const what = `${write}${withPause ? ' with the option' : ''}`;
            assert.equal(r.json().created.adId, PLAN_ID, what);
            assert.ok(note.startsWith(`note: the create was sent and no plan id came back from it (plan ${PLAN_ID} was found by its exact name "${NAME}") and its read-back is going on:`), `${what}: ${note}`);
            assert.ok(!note.includes('the create was answered') && !note.includes('its answer names'), what);
            assert.ok(note.includes(`The detail read at the start of the read-back shows plan ${PLAN_ID} ON; this run sent no pause${withPause ? ': a plan found only by its name is never paused by --pause-after-create' : ' (--pause-after-create was not given)'} — qianchuan plan-switch --id ${PLAN_ID} --to off pauses it.`), `${what}: ${note}`);
            assert.equal(createsOf(r).length, 1, what);
        }
    }
});

test('the answer names an EXISTING plan (the stranger): the note does not send the operator to read it — it says the plan is another one, that the plan this run made may be ON and where to find it by its exact name', async () => {
    const r = await go([...flags(), ...REAL, PAUSE], stranger());
    const note = noteOf(r);
    assert.ok(note.startsWith(`note: the create was answered, and the plan it names (${EXISTING_OVERALL}) is called "${STRANGER_NAME}", not "${NAME}", the name this run sent: it is probably an existing plan, not the one this run made and its read-back is going on:`), note);
    assert.ok(note.includes(`The plan this run made may be ON: find it by its exact name "${NAME}" in qianchuan uni-campaigns --scene overall --view product; the pause after the create went to plan ${EXISTING_OVERALL}, an existing plan (see [PAUSED_OTHER_PLAN]).`), note);
    assert.ok(note.includes(`Stopped now (Ctrl-C), the run ends with no verdict: read qianchuan uni-campaigns --scene overall --view product for the plan "${NAME}" and qianchuan uni-campaigns --scene all before doing anything, and do NOT create again.`), note);
    assert.ok(!note.includes(`campaign-detail --id ${EXISTING_OVERALL}`), 'not to the stranger plan');
    assert.ok(!note.includes(`plan-switch --id ${EXISTING_OVERALL}`));
    assert.match(r.err, /\[PAUSED_OTHER_PLAN\]/, 'the loud line of the pause is on the same stderr');
    assert.equal(r.json().wayBack, null);
    // without the option the note does not claim a pause went anywhere
    const plain = await go([...flags(), ...REAL], stranger());
    const plainNote = noteOf(plain);
    assert.ok(plainNote.includes(`The plan this run made may be ON: find it by its exact name "${NAME}" in qianchuan uni-campaigns --scene overall --view product.`), plainNote);
    assert.ok(!plainNote.includes('the pause after the create went to'));
});

test('a SHORT listing (rows fewer than its total) is a list that stopped short, not the platform\'s lag: the note and the result name that, and no "totals lag" is said of it', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: shortAfterCreate }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const note = noteOf(r);
    assert.ok(note.includes('the plan listings are still not all read to their end — a listing whose rows are fewer than its total is a list that stopped short. Reading on'), note);
    assert.ok(!note.includes('lag behind'), note);
    const readBack = r.json().readBack;
    assert.deepEqual(readBack.listingReads.stillIncomplete, [{ listing: PRODUCT, rows: 3, total: 5 }]);
    const said = item(r).detail;
    assert.ok(said.includes(`after the create the plan listings were read (${PRODUCT} 8 times, the other 5 listings twice) over 87.5 seconds of waiting, and ${PRODUCT} (3 of 5 rows) was still not read to its end`), said);
    assert.ok(!said.includes('the platform\'s lag after a create'), 'a short list is not called the lag');
    assert.ok(readBack.advice.every((a) => !a.includes('again in a minute')), 'no "again in a minute" for a list that stopped short');
});

test('the counts of the reads are said by listing: the open listing 8 times, the others twice (the first round and the closing read) — never "the listings were read 8 times"', async () => {
    assert.equal(listings.readCountsWords({ rounds: [{ listings: listings.LISTINGS.map((l) => l.label) }], closing: null }), 'every listing once');
    const record = {
        rounds: [{ listings: listings.LISTINGS.map((l) => l.label) }, { listings: [PRODUCT] }, { listings: [PRODUCT] }],
        closing: { listings: listings.LISTINGS.slice(1).map((l) => l.label) },
    };
    assert.equal(listings.readCountsWords(record), `${PRODUCT} 3 times, the other 5 listings twice`);
    assert.equal(listings.readCountsWords({ rounds: [], closing: null }), 'every listing not at all');
    const open = listings.stillOpenWords({ reads: 3, waitedSeconds: 6.5, stillIncomplete: [{ listing: PRODUCT, rows: 3, total: 2 }], ...record });
    assert.ok(open.startsWith(`after the create the plan listings were read (${PRODUCT} 3 times, the other 5 listings twice) over 6.5 seconds of waiting, and ${PRODUCT} (3 rows read, more than its total of 2) was still not read to its end`), open);
});

test('the help says when [OTHER_PLANS_CHANGED] is said and that a stopped run holds the baseline only in its process', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of ['is said once the patient read of the listings has ended', 'not round by round', 'exists only in its process', 'the long-wait note says how many plans it held', 'and also says what is being waited for, where the plan id comes from']) {
        assert.ok(text.includes(must), `the help says: ${must}`);
    }
});

test('listingsLongWaitNote: one plan is "1 plan was"; no baseline and no record leave their sentences out; causes that differ are named together', () => {
    const known = { id: PLAN_ID, name: NAME, fromAnswer: true, otherName: null, pauseOption: false, planSwitch: 'on', baselineCount: 1, record: null };
    const one = readback.listingsLongWaitNote(known);
    assert.ok(one.includes(' 1 plan was listed just before the send; the comparison with the listings after the create is made when this read has ended'), one);
    assert.ok(!one.includes('so far'), 'no record: no counts');
    assert.ok(one.includes(`the plan listings are not settled yet: a listing is not read to its end, or the 商品乘方 table does not list plan ${PLAN_ID} yet. Reading on`), 'no record: neither is known, both are said as possible');
    const none = readback.listingsLongWaitNote({ ...known, baselineCount: null });
    assert.ok(!none.includes('listed just before the send'), 'no baseline: no sentence about it');
    const ALL = listings.LISTINGS.map((l) => l.label);
    const record = {
        rounds: [{ listings: ALL }], closing: null,
        stillIncomplete: [{ listing: ALL[0], rows: 3, total: 2 }, { listing: ALL[2], rows: 1, total: 5 }, { listing: ALL[3], rows: 0, total: null }],
    };
    const mixed = readback.listingsLongWaitNote({ ...known, record });
    assert.ok(mixed.includes('the plan listings are still not all read to their end — the platform\'s totals lag behind its rows after a create; a listing whose rows are fewer than its total is a list that stopped short; a listing the platform gave no total for cannot be told complete. Reading on'), mixed);
    assert.equal(listings.causeWords({ stillIncomplete: [] }), null);
    assert.equal(listings.causeWords(null), null);
});

test('announcingPause: a note given as a function is asked when it is SAID (the fourth wait), once; one that throws is replaced by the generic line and the wait still happens', async () => {
    const said = [];
    const slept = [];
    let asked = 0;
    const ctx = { note: (text) => said.push(text), sleep: async (ms) => { slept.push(ms); } };
    const pause = announcingPause(ctx, () => { asked += 1; return 'what the run knows by then'; });
    for (const ms of [1, 2, 3]) await pause(ms);
    assert.deepEqual([said, asked], [[], 0], 'nothing is asked or said before the fourth wait');
    await pause(4);
    await pause(5);
    assert.deepEqual(said, ['note: what the run knows by then'], 'said once');
    assert.equal(asked, 1);
    assert.deepEqual(slept, [1, 2, 3, 4, 5]);
    const broken = [];
    const throwing = announcingPause({ note: (text) => broken.push(text), sleep: async () => {} }, () => { throw new Error('a bug in the note'); });
    for (const ms of [1, 2, 3, 4]) await throwing(ms);
    assert.equal(broken.length, 1, 'the generic line is said, the wait went on');
    assert.match(broken[0], /^note: the read-back of the plan listings is going on past the shared waits: reads only, the create is not sent again;.*do NOT create again\.$/);
    // a plain text works as it always did
    const plain = [];
    const text = announcingPause({ note: (t) => plain.push(t), sleep: async () => {} }, 'a plain note');
    for (const ms of [1, 2, 3, 4, 5]) await text(ms);
    assert.deepEqual(plain, ['note: a plain note']);
});

test('the header of read-back.mjs says that the platform\'s total outlasted the shared waits on both real creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51), not on the first alone', () => {
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/read-back.mjs', import.meta.url), 'utf8').split('\n').slice(0, 10).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /\(create-listings-overall\.mjs LISTING_LAG_WAITS_MS: the platform's TOTAL lagged behind its rows for longer than these waits on both real creates, 2026-10-10: docs\/VALIDATION\.md sections 49 and 51\); announcingPause says so once when a run waits past the shared ones\./);
    assert.doesNotMatch(head, /on the first real create/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// What the 罗盘 command files say about the DAYTIME of 2026-10-10. Two whole-table sweeps of the 罗盘 read commands were made that day (page transport, the operator's Chrome, read only, default arguments; the six commands
// that need an id took it from the sweep's own outputs; docs/VALIDATION.md sections 49 and 50, the files of the sweeps are kept outside the repository), after the one of the night (05:22 - 05:25, section 48) in which
// the last day with data was still 2026-10-08 and every window got the one [WINDOW_NOT_YESTERDAY] note:
//   - 07:47 (section 49): 11 of the 79 commands that take their window from a page's date picker had a window that ENDS YESTERDAY (2026-10-09) and wrote no note; the pickers of the 67 others that were run still named
//     2026-10-08 (category-price-products was not run);
//   - 09:14 (section 50): 42 of the 79 (those 11 among them) had a window that ends yesterday and wrote no note; the pickers of the other 37 still named 2026-10-08, so their window ended 2026-10-08 and the note was written.
// Every run that was made exited 0. Of the 42, 38 sent a 近7天 window (2026-10-03 … 2026-10-09), three a 近30天 window (2026-09-10 … 2026-10-09: account-list, account-trade, account-trade-trend) and refund-realtime
// the one day 2026-10-09. category-price-products was run at 05:25 (window 2026-10-02 … 2026-10-08, the note) and at 09:15 (window 2026-10-03 … 2026-10-09, no note), 2 requests each, with the price band of the same
// sweep's category-price-bands answer; the 07:47 sweep did not run it (the script gave it no price band: a local usage error, nothing sent).
// So the texts of the 42 say what the daytime showed - and no longer that other HOURS were not seen - and keep that other DAYS were not; the texts of the 37 claim no daytime sighting; picker-window.mjs says which
// is which; category-price-products no longer says it was never run.

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
const sourceOf = (name) => readFileSync(new URL(`../src/commands/compass/${name}.mjs`, import.meta.url), 'utf8');
/** The comment at the top of a command file (everything before its first import), on one line. */
const headerOf = (name) => { const text = sourceOf(name); return flat(text.slice(0, text.indexOf('\nimport '))); };
const helpOf = async (name) => flat((await import(`../src/commands/compass/${name}.mjs`)).help);

// the 11 seen at 07:47 and again at 09:14
const ELEVEN = [
    'card-list', 'live-review', 'product-flow-conversion', 'product-flow-funnel', 'product-flow-loss', 'product-flow-loss-card', 'product-flow-overview', 'product-flow-sources', 'product-flow-trend', 'product-list',
    'rank-live',
];
// the 30 seen at 09:14 only (category-price-products, the 42nd besides these and the 11, is told on its own below)
const NINE_FOURTEEN_ONLY = [
    'account-list', 'account-trade', 'account-trade-trend', 'card-rank', 'card-traffic-core', 'card-traffic-sources', 'category-dig-cards', 'category-price-bands', 'promotion-data', 'rank-product', 'rank-talent',
    'refund', 'refund-breakdown', 'refund-carriers', 'refund-compose', 'refund-compose-chart', 'refund-direction', 'refund-products', 'refund-rank', 'refund-realtime', 'refund-trend', 'settlement',
    'settlement-breakdown', 'settlement-overview', 'settlement-trend', 'trade', 'trade-breakdown', 'trade-content', 'trade-terminals', 'trade-trend',
];
// the 37 whose pickers still named 2026-10-08 at 09:14
const THIRTY_SEVEN = [
    'ad-material-rank', 'aftersales-core', 'aftersales-handling', 'aftersales-operators', 'aftersales-products', 'aftersales-tips', 'competitor-mine', 'core-crowd', 'crowd-compare', 'customer-core',
    'customer-intent-detail', 'customer-intent', 'customer-staff', 'customer-tips', 'rank-shop-benchmark', 'rank-shop', 'rank-video', 'search-overview', 'search-terms', 'search-trend', 'settlement-ad-items',
    'settlement-ads', 'talent-audience', 'talent-list', 'talent-overview', 'talent-search', 'video-after-watch-counts', 'video-after-watch', 'video-authors', 'video-core', 'video-distribution', 'video-flow-source',
    'video-list', 'video-products', 'video-supply', 'video-top', 'video-trend',
];

const WEEK = 'the window 2026-10-03 … 2026-10-09';
const MONTH = 'the window 2026-09-10 … 2026-10-09';
const ONE_DAY = 'the one day 2026-10-09 (近1天)';
const windowOf = (name) => (name === 'refund-realtime' ? ONE_DAY : ['account-list', 'account-trade', 'account-trade-trend'].includes(name) ? MONTH : WEEK);
const AUTHOR_ID = ['account-trade', 'account-trade-trend', 'live-review'];
const CATEGORY_IDS = ['category-dig-cards', 'category-price-bands'];
const ENDS = 'which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.';

test('the table: 11 + 30 + category-price-products are the 42 commands that saw the daytime, and with the 37 that did not they are the 79 that take their window from a picker, each named once', () => {
    assert.equal(ELEVEN.length, 11);
    assert.equal(NINE_FOURTEEN_ONLY.length, 30);
    assert.equal(THIRTY_SEVEN.length, 37);
    const all = [...ELEVEN, ...NINE_FOURTEEN_ONLY, 'category-price-products', ...THIRTY_SEVEN];
    assert.equal(all.length, 79);
    assert.equal(new Set(all).size, 79);
});

test('exactly the 41 commands of the table carry the daytime sentence in their header - category-price-products tells its own two runs, and no other file of src/commands/compass/ has one', () => {
    const names = readdirSync(new URL('../src/commands/compass/', import.meta.url)).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -'.mjs'.length));
    const labelled = names.filter((n) => /SEEN LIVE again,? (twice )?in the daytime/.test(headerOf(n)));
    assert.deepEqual([...labelled].sort(), [...ELEVEN, ...NINE_FOURTEEN_ONLY].sort());
});

/** The daytime sentence of `text` (a header when `at` ends in "header", else a help): from its label to the end of the note, so every claim about the sighting must sit in that one sentence. */
function daytimeSentence(text, at) {
    const label = at.endsWith('header') ? /SEEN LIVE again,? (twice )?in the daytime/ : /Seen live again,? (twice )?in the daytime/;
    assert.match(text, label, `${at}: the daytime sighting is named`);
    const from = text.search(label);
    const end = text.indexOf('no [WINDOW_NOT_YESTERDAY] note.', from);
    assert.ok(end > from, `${at}: the sentence ends with the note`);
    return text.slice(from, end + 'no [WINDOW_NOT_YESTERDAY] note.'.length);
}

/** What the daytime sentence of `name` says in its header and in its help (the same facts, both places). */
function assertDaytime(text, at, name) {
    const twice = ELEVEN.includes(name);
    const sentence = daytimeSentence(text, at);
    assert.match(sentence, /page transport, read only/, `${at}: how it was run`);
    assert.match(sentence, /09:14 on 2026-10-10/, `${at}: the sweep of 09:14`);
    if (twice) {
        assert.match(sentence, /twice in the daytime/, `${at}: two daytime runs`);
        assert.match(sentence, /07:47 and at 09:14 on 2026-10-10/, `${at}: the sweeps of 07:47 and 09:14`);
        assert.match(sentence, /docs\/VALIDATION\.md sections 49 and 50/, `${at}: where they are recorded`);
        assert.match(sentence, /both times the configuration's last day with data was 2026-10-09/, `${at}: both times`);
    } else {
        assert.doesNotMatch(sentence, /twice|07:47|section 49/, `${at}: one daytime run, at 09:14 (the 07:47 sweep still had the night's window for this command)`);
        assert.match(sentence, /docs\/VALIDATION\.md section 50/, `${at}: where it is recorded`);
        assert.match(sentence, /the configuration's last day with data was 2026-10-09/, `${at}: the picker had yesterday's data`);
    }
    if (AUTHOR_ID.includes(name)) assert.match(sentence, /the author id taken from that sweep's own outputs/, `${at}: the id of the run`);
    else if (CATEGORY_IDS.includes(name)) assert.match(sentence, /the industry and category ids taken from that sweep's own outputs/, `${at}: the ids of the run`);
    else assert.match(sentence, /default arguments/, `${at}: the arguments of the run`);
    assert.match(sentence, /exit(ed)? 0/, `${at}: it answered`);
    assert.ok(sentence.includes(windowOf(name)), `${at}: the window it read (${windowOf(name)})`);
    assert.ok(sentence.endsWith(`, ${ENDS}`), `${at}: the window ends yesterday and no note was written`);
}

for (const name of [...ELEVEN, ...NINE_FOURTEEN_ONLY]) {
    test(`${name}: the header and the help say what the daytime of 2026-10-10 showed - the picker had yesterday's data, exit 0, a window that ends yesterday, no note - and keep that other days were not seen, not "other hours or days"`, async () => {
        const header = headerOf(name);
        const help = await helpOf(name);
        assertDaytime(header, `${name} header`, name);
        assertDaytime(help, `${name} help`, name);
        for (const [where, text] of [['header', header], ['help', help]]) {
            assert.doesNotMatch(text, /other hours/, `${name} ${where}: other hours were seen (the daytime)`);
            assert.doesNotMatch(text, /while the last day with data was still two days before the day/, `${name} ${where}: not every run was made while the last day with data was two days before the day`);
        }
        assert.match(header, /other days \(every run with the configuration read first was made on 2026-10-10\)|NOT SEEN: other days than those runs/, `${name} header: other days were not seen`);
        assert.match(help, /Not verified: [^]*other days than (those runs|that run)/, `${name} help: other days were not verified`);
    });
}

test('category-price-products: the texts say it was run - at 05:25 (the note) and at 09:15 (no note), 2 requests and exit 0 each time, the price band from the same sweep\'s category-price-bands answer - and no longer that it was never run', async () => {
    const name = 'category-price-products';
    for (const [where, text] of [['header', headerOf(name)], ['help', await helpOf(name)]]) {
        const at = `${name} ${where}`;
        assert.match(text, /05:25/, `${at}: the night run`);
        assert.match(text, /09:15/, `${at}: the daytime run`);
        assert.match(text, /docs\/VALIDATION\.md sections 48 and 50/, `${at}: where they are recorded`);
        assert.match(text, /page transport, read only/, `${at}: how it was run`);
        assert.match(text, /the price band from the category-price-bands answer of the same sweep/, `${at}: where the band came from`);
        assert.match(text, /2 requests and exit 0 each time/, `${at}: requests and exit`);
        assert.match(text, /At 05:25 the platform's last day with data was still 2026-10-08: the window 2026-10-02 … 2026-10-08 and the one \[WINDOW_NOT_YESTERDAY\] note\./, `${at}: the night window and its note`);
        assert.match(text, /At 09:15 the configuration's last day with data was 2026-10-09: the window 2026-10-03 … 2026-10-09, which ends yesterday, and no \[WINDOW_NOT_YESTERDAY\] note\./, `${at}: the daytime window, no note`);
        assert.match(text, /the platform accepted both windows on (this command's own|this) endpoint/i, `${at}: the platform accepted both windows on its own endpoint`);
        assert.match(text, /was not run at 02:38/, `${at}: and it was not run at the earlier hours`);
        assert.doesNotMatch(text, /this command against the platform at all/, `${at}: it was run against the platform`);
        assert.doesNotMatch(text, /Seen live: not this command/, `${at}: it was seen live`);
        assert.doesNotMatch(text, /the endpoint of this command accepts that window too is not seen/, `${at}: its own endpoint accepted the window`);
        assert.doesNotMatch(text, /other hours/, `${at}: other hours were seen`);
    }
    assert.match(headerOf(name), /other days \(every run with the configuration read first was made on 2026-10-10\)/, 'header: other days were not seen');
    assert.match(await helpOf(name), /Not verified: [^]*other days than those runs/, 'help: other days were not verified');
});

test('category-price-products: category-price-bands (same picker, same window) is still told as seen at 04:07 and the old command\'s own refusal still as not seen - the night and daytime runs are of the new command', async () => {
    const name = 'category-price-products';
    for (const [where, text] of [['header', headerOf(name)], ['help', await helpOf(name)]]) {
        assert.match(text, /category-price-bands[^]*04:07 on 2026-10-10/, `${name} ${where}: the sibling's run`);
    }
    assert.match(await helpOf(name), /the old command, which sent the 7 days ending yesterday \(2026-10-09\), was not run at night/, 'help: the old command was not run at night, so its own refusal is not seen');
});

for (const name of THIRTY_SEVEN) {
    test(`${name}: neither the header nor the help claims a daytime sighting - its picker still named 2026-10-08 at 09:14, so the daytime form is offline tests only`, async () => {
        for (const [where, text] of [['header', headerOf(name)], ['help', await helpOf(name)]]) {
            const at = `${name} ${where}`;
            assert.doesNotMatch(text, /09:14|09:15|07:47/, `${at}: no daytime time`);
            assert.doesNotMatch(text, /(SEEN LIVE|Seen live) again,? (twice )?in the daytime/, `${at}: no daytime sighting`);
            assert.doesNotMatch(text, /which ends yesterday, and no \[WINDOW_NOT_YESTERDAY\] note/, `${at}: no window that ended yesterday without a note (2026-10-03 … 2026-10-09 is in some of these files as the 02:38 window of the old command: it was refused or accepted then)`);
        }
    });
}

test('picker-window.mjs says what the two daytime sweeps showed - 42 of the 79 commands that read a picker had a window that ends yesterday and no note (11 of them already at 07:47), 37 not - and lists the 11 and the 37', () => {
    const text = headerOf('picker-window');
    assert.match(text, /SEEN LIVE in the daytime \(2026-10-10, read only, page transport, default arguments/, 'the daytime is seen live');
    assert.match(text, /docs\/VALIDATION\.md sections 49 and 50/, 'where it is recorded');
    assert.match(text, /two sweeps that began at 07:47 and at 09:14/, 'the two sweeps');
    assert.match(text, /category-price-products not in the first: the script gave it no price band, a local usage error, nothing sent/, 'the 07:47 sweep did not run category-price-products');
    assert.match(text, /every command that was run exited 0/, 'all answered');
    assert.match(text, /Of the 79 commands that take their window from a page's date picker, 11 had a window that ends yesterday \(2026-10-09\) and no note at 07:47/, 'the sweep of 07:47');
    assert.match(text, /42 had at 09:14 \(those 11 among them\)/, 'the sweep of 09:14');
    assert.match(text, /the other 37 still had a window ending 2026-10-08 \(the day before yesterday\) and the one note/, 'the 37');
    assert.match(text, /was seen for 42 of the 79 commands, for 11 of them twice; for the other 37 it is offline tests only/, 'the totals');
    assert.doesNotMatch(text, /the daytime run of any of them/, 'the daytime run of some of them was seen');
    assert.doesNotMatch(text, /other hours or days/, 'other hours were seen');
    assert.match(text, /NOT SEEN: the daytime form of those 37 commands, other days than 2026-10-10, pages after the first of a list/, 'what is still not seen');
    const eleven = text.match(/no note at 07:47: ([a-z0-9, -]+); 42 had at 09:14/)[1].split(', ');
    const thirtySeven = text.match(/and the one note: ([a-z0-9, -]+)\. So the daytime form/)[1].split(', ');
    assert.deepEqual([...eleven].sort(), [...ELEVEN].sort(), 'the 11 of 07:47');
    assert.deepEqual([...thirtySeven].sort(), [...THIRTY_SEVEN].sort(), 'the 37');
    for (const name of [...ELEVEN, ...NINE_FOURTEEN_ONLY, 'category-price-products']) assert.ok(!thirtySeven.includes(name), `${name} saw the daytime: it is not among the 37`);
});

// ---- promotion-data: its reading of a short series was seen live ------------------------------------------------------------------------------------------------------
// The outputs of the three sweeps (05:22 - section 48, 07:47 - section 49, 09:14 - section 50; key names, days and stderr tags only): `compass promotion-data` exited 0 each time and its trend.shortSeries held ONE entry,
// series key 0 (the shop's own series), on all 14 metrics of the trend, with one [TREND_SERIES_SHORT] on stderr - 2026-10-02 … 2026-10-07 (6 days) in the window 2026-10-02 … 2026-10-08 at 05:22 and at 07:47 (the window note
// was written), 2026-10-03 … 2026-10-08 (6 days) in the window 2026-10-03 … 2026-10-09 at 09:14 (it ends yesterday, no window note). Series 1, 2 and 3 were not short. So "this reading of a short series against the platform
// (offline tests only ...)" and "has not read one since" were false from 05:22 on.

test('promotion-data: the header and the help say that the reading of a short series was seen live three times on 2026-10-10 (05:22, 07:47, 09:14: exit 0, ONE short entry, series 0, 14 metrics, one [TREND_SERIES_SHORT]; the newest day of the window missing at 09:14 too), and no longer that it was offline only or that no short series was read since 03:52', async () => {
    const name = 'promotion-data';
    for (const [where, text] of [['header', headerOf(name)], ['help', await helpOf(name)]]) {
        const at = `${name} ${where}`;
        assert.match(text, /(SEEN LIVE|Seen live), the reading of a short series/, `${at}: the reading of a short series was seen live`);
        const from = text.search(/(SEEN LIVE|Seen live), the reading of a short series/);
        const sentence = text.slice(from, text.indexOf('Series 1, 2 and 3 were not short.', from) + 'Series 1, 2 and 3 were not short.'.length);
        assert.ok(sentence.endsWith('Series 1, 2 and 3 were not short.'), `${at}: the sentence is told to its end`);
        assert.match(sentence, /three times on 2026-10-10/, `${at}: three times`);
        assert.match(sentence, /began at 05:22, at 07:47 and at 09:14/, `${at}: the three sweeps`);
        assert.match(sentence, /page transport, read only, default arguments/, `${at}: how`);
        assert.match(sentence, /docs\/VALIDATION\.md sections 48, 49 and 50/, `${at}: where they are recorded`);
        assert.match(sentence, /exit 0 each time/, `${at}: every run answered`);
        assert.match(sentence, /trend\.shortSeries held ONE entry - series 0 \(the shop's own series\), on all 14 metrics of the trend/, `${at}: the one entry`);
        assert.match(sentence, /stderr carried one \[TREND_SERIES_SHORT\] note/, `${at}: the one note`);
        assert.match(sentence, /At 05:22 and at 07:47, in the window 2026-10-02 … 2026-10-08, it held 2026-10-02 … 2026-10-07 \(6 days\)/, `${at}: the night and 07:47 runs`);
        assert.match(sentence, /at 09:14, in the window 2026-10-03 … 2026-10-09 that ends yesterday, it held 2026-10-03 … 2026-10-08 \(6 days\)/, `${at}: the 09:14 run`);
        assert.match(sentence, /lacked the window's newest day even when the picker's last day with data was yesterday/, `${at}: the newest day was missing at 09:14 too`);
        assert.doesNotMatch(text, /this (reading of a short series|command's reading of a short series) against the platform \(offline tests only/, `${at}: it was not offline only`);
        assert.doesNotMatch(text, /has not read one since/, `${at}: it read one since`);
        assert.doesNotMatch(text, /this command did not accept it then\)/, `${at}: the NOT SEEN no longer rests on the 03:52 refusal`);
    }
    // the history stays: the trend of 03:52, refused then (as the command demanded every day), and again at 04:08
    const header = headerOf(name);
    assert.match(header, /refused that answer: at 03:52 with the words it had at 02:38, and again at 04:08 on its final code/, 'header: the refusals of 03:52 and 04:08');
    assert.match(header, /SIX in series 0 \(the shop's own\), 2026-10-02 … 2026-10-07/, 'header: the trend of 03:52');
    const help = await helpOf(name);
    assert.match(help, /the trend read at 03:52 held the seven days in series 1, 2 and 3 and six in series 0/, 'help: the trend of 03:52');
    assert.match(help, /the command refused it then, as it demanded every day/, 'help: and the command refused it then');
});

test('promotion-data: what is still not seen of the short series - one on another day, one short by more than one day or at its start, a short comparison series, the numbers against the page - is said in the header (NOT SEEN) and in the help (Not verified)', async () => {
    const name = 'promotion-data';
    const header = headerOf(name);
    assert.match(header, /NOT SEEN: other days \(every run with the configuration read first was made on 2026-10-10\); a short series on another day, a series short by more than one day or short at its start, a short comparison series \(series 1, 2 and 3 were not short in any of the three runs\); the numbers of the trend and of the summary against the rows of the page; the HTTP form of the configuration read\./, 'header: NOT SEEN');
    const help = await helpOf(name);
    assert.match(help, /Not verified: [^]*other days than those runs, the HTTP form; a short series on another day, a series short by more than one day or short at its start, a short comparison series \(series 1, 2 and 3 were not short in any of the three runs\), the numbers against the page\./, 'help: Not verified');
});

// ---- settlement-window.mjs: the sentence shared by six commands ------------------------------------------------------------------------------------------------------
// settlement, settlement-overview, settlement-trend and settlement-breakdown saw a window that ends yesterday at 09:14; settlement-ads and settlement-ad-items did not (their picker still ended the day before). A header that
// speaks for all six may say only what holds for all six - and sends the daytime to each command's own header.

test('settlement-window.mjs speaks for six commands, so it says what holds for all six - every run with the configuration read first was made on 2026-10-10, other days are not seen - and sends the daytime to each command\'s own header: the 09:14 picker of four had yesterday\'s data, that of settlement-ads and settlement-ad-items still ended the day before', () => {
    const text = headerOf('settlement-window');
    assert.doesNotMatch(text, /other hours/, 'not "other hours or days than those runs": four of the six saw the daytime');
    assert.match(text, /Every run of the six with the configuration read first was made on 2026-10-10\./, 'what holds for all six');
    assert.match(text, /The daytime sweeps of that day \(07:47 and 09:14, docs\/VALIDATION\.md sections 49 and 50\) did not show the six alike, so what they showed is told in each command's own header, not here:/, 'the daytime differs per command');
    const four = text.match(/at 09:14 the picker of ([a-z-]+(?:, [a-z-]+)* and [a-z-]+) had yesterday's data \(a window that ends yesterday, no note\)/);
    assert.ok(four, 'the four whose 09:14 window ended yesterday are named');
    assert.deepEqual(four[1].split(/, | and /), ['settlement', 'settlement-overview', 'settlement-trend', 'settlement-breakdown']);
    const two = text.match(/the picker of (settlement-ads and settlement-ad-items) still ended the day before/);
    assert.ok(two, 'the two whose picker still ended the day before are named');
    assert.deepEqual(two[1].split(' and '), ['settlement-ads', 'settlement-ad-items']);
    for (const name of four[1].split(/, | and /)) assert.ok(NINE_FOURTEEN_ONLY.includes(name), `${name} saw the daytime: it is in the table of the 42`);
    for (const name of two[1].split(' and ')) assert.ok(THIRTY_SEVEN.includes(name), `${name} did not: it is among the 37`);
    assert.match(text, /NOT SEEN: for settlement-ads and settlement-ad-items the daytime form \(a window that ends yesterday\); for all six, other days and the HTTP form of the configuration read\./, 'what is not seen');
    // what the older pins of this header keep: the configurations of 03:46 and the six runs of 04:06 (test/compass-window-live-statements.test.mjs)
    assert.match(text, /03:46 on 2026-10-10/);
    assert.match(text, /04:06/);
    assert.doesNotMatch(text, /offline tests only|at any hour/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// What the 罗盘 command files say about the DAYTIME of 2026-10-10. Three sweeps of the 罗盘 read commands were made that day (page transport, the operator's Chrome, read only, default arguments; the six commands that need an
// id took it from the sweep's own outputs; docs/VALIDATION.md sections 49, 50 and 51, the files of the sweeps are kept outside the repository), after the one of the night (05:22 - 05:25, section 48) in which the last day
// with data was still 2026-10-08 and every window got the one [WINDOW_NOT_YESTERDAY] note:
//   - 07:47 (section 49): 11 of the 79 commands that take their window from a page's date picker had a window that ENDS YESTERDAY (2026-10-09) and wrote no note; the pickers of the 67 others that were run still named
//     2026-10-08 (category-price-products was not run);
//   - 09:14 (section 50): 42 of the 79 (those 11 among them) had a window that ends yesterday and wrote no note; the pickers of the other 37 still named 2026-10-08, so their window ended 2026-10-08 and the note was written;
//   - 15:34 (section 51): those 37 were swept again and ALL had a window that ends yesterday and no note - 25 the 近7天 window 2026-10-03 … 2026-10-09, 10 (aftersales-*, customer-*) the 近30天 window 2026-09-10 … 2026-10-09,
//     core-crowd (its own data range: max_date 2026-10-09) and video-after-watch-counts (the page's date_info: the one day 2026-10-09). The pickers published yesterday's data at very different hours (picker-window.mjs).
// Every run that was made exited 0. Of the 42, 38 sent a 近7天 window (2026-10-03 … 2026-10-09), three a 近30天 window (2026-09-10 … 2026-10-09: account-list, account-trade, account-trade-trend) and refund-realtime the one
// day 2026-10-09. category-price-products was run at 05:25 (window 2026-10-02 … 2026-10-08, the note) and at 09:15 (window 2026-10-03 … 2026-10-09, no note), 2 requests each, with the price band of the same sweep's
// category-price-bands answer; the 07:47 sweep did not run it (the script gave it no price band: a local usage error, nothing sent).
// So the texts of all 79 say what the daytime showed - and no longer that other HOURS were not seen - and keep that other DAYS were not; each names its own sweeps and no other (promotion-data, video-core, video-after-watch
// and video-after-watch-counts also tell the earlier sweeps in sentences of their own: what their answers held); none says "(offline tests only)" any more; picker-window.mjs says which is which;
// category-price-products no longer says it was never run; no 罗盘 source file outside logistics-trend and follow-common (not among the 79) says that other hours were not seen.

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
// the 37 whose pickers still named 2026-10-08 at 09:14 and were seen at 15:34
const THIRTY_SEVEN = [
    'ad-material-rank', 'aftersales-core', 'aftersales-handling', 'aftersales-operators', 'aftersales-products', 'aftersales-tips', 'competitor-mine', 'core-crowd', 'crowd-compare', 'customer-core',
    'customer-intent-detail', 'customer-intent', 'customer-staff', 'customer-tips', 'rank-shop-benchmark', 'rank-shop', 'rank-video', 'search-overview', 'search-terms', 'search-trend', 'settlement-ad-items',
    'settlement-ads', 'talent-audience', 'talent-list', 'talent-overview', 'talent-search', 'video-after-watch-counts', 'video-after-watch', 'video-authors', 'video-core', 'video-distribution', 'video-flow-source',
    'video-list', 'video-products', 'video-supply', 'video-top', 'video-trend',
];
// the 78 that carry the standard daytime sentence (category-price-products tells its own two runs)
const ALL_SEEN = [...ELEVEN, ...NINE_FOURTEEN_ONLY, ...THIRTY_SEVEN];
/** The daytime sweeps of a command, by the hour they began: the 11 at 07:47 and 09:14, the other 31 of the 42 at 09:14, the 37 at 15:34. */
const SWEEPS_OF = (name) => (ELEVEN.includes(name) ? ['07:47', '09:14'] : THIRTY_SEVEN.includes(name) ? ['15:34'] : ['09:14']);
const SECTION_OF = { '07:47': 49, '09:14': 50, '15:34': 51 };

const WEEK = 'the window 2026-10-03 … 2026-10-09';
const MONTH = 'the window 2026-09-10 … 2026-10-09';
const ONE_DAY = 'the one day 2026-10-09 (近1天)';
const SERVICE = THIRTY_SEVEN.filter((n) => /^(aftersales|customer)-/.test(n)); // the ten 售后 / 客服 commands: 近30天
const windowOf = (name) => (name === 'refund-realtime' ? ONE_DAY : ['account-list', 'account-trade', 'account-trade-trend', ...SERVICE].includes(name) ? MONTH : WEEK);
const AUTHOR_ID = ['account-trade', 'account-trade-trend', 'live-review'];
const CATEGORY_IDS = ['category-dig-cards', 'category-price-bands'];
const ENDS = 'which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.';

test('the table: 11 + 30 + category-price-products are the 42 commands seen at 09:14, and with the 37 seen at 15:34 they are the 79 that take their window from a picker, each named once', () => {
    assert.equal(ELEVEN.length, 11);
    assert.equal(NINE_FOURTEEN_ONLY.length, 30);
    assert.equal(THIRTY_SEVEN.length, 37);
    assert.equal(SERVICE.length, 10);
    assert.equal(ALL_SEEN.length, 78);
    const all = [...ALL_SEEN, 'category-price-products'];
    assert.equal(all.length, 79);
    assert.equal(new Set(all).size, 79);
});

test('exactly the 78 commands of the table carry the daytime sentence in their header - category-price-products tells its own two runs - and so does promise-common.mjs, which speaks for ten of them; no other file of src/commands/compass/ has one', () => {
    const names = readdirSync(new URL('../src/commands/compass/', import.meta.url)).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -'.mjs'.length));
    const labelled = names.filter((n) => /SEEN LIVE again,? (twice )?in the daytime/.test(n === 'promise-common' ? flat(sourceOf(n)) : headerOf(n)));
    assert.deepEqual([...labelled].sort(), [...ALL_SEEN, 'promise-common'].sort());
});

test('no 罗盘 source file says that other hours were not seen - only logistics-trend.mjs and follow-common.mjs still do, and they are not among the 79 commands of the sweeps', () => {
    const names = readdirSync(new URL('../src/commands/compass/', import.meta.url)).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -'.mjs'.length));
    const saying = names.filter((n) => /other hours/i.test(flat(sourceOf(n))));
    assert.deepEqual([...saying].sort(), ['follow-common', 'logistics-trend']);
    for (const n of saying) assert.ok(![...ALL_SEEN, 'category-price-products'].includes(n), `${n} is one of the 79`);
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
    const sweeps = SWEEPS_OF(name);
    const twice = sweeps.length === 2;
    const sentence = daytimeSentence(text, at);
    assert.match(sentence, /page transport, read only/, `${at}: how it was run`);
    for (const t of ['07:47', '09:14', '15:34']) {
        if (sweeps.includes(t)) assert.ok(sentence.includes(t), `${at}: names the sweep of ${t}`);
        else assert.ok(!sentence.includes(t), `${at}: names no sweep of ${t} - the facts do not hold one for this command`);
    }
    assert.equal(/twice in the daytime/.test(sentence), twice, `${at}: ${twice ? 'two daytime runs' : 'one daytime run'}`);
    if (twice) {
        assert.match(sentence, /07:47 and at 09:14 on 2026-10-10/, `${at}: the sweeps of 07:47 and 09:14`);
        assert.ok(sentence.includes('docs/VALIDATION.md sections 49 and 50'), `${at}: where they are recorded`);
    } else {
        assert.ok(sentence.includes(`docs/VALIDATION.md section ${SECTION_OF[sweeps[0]]})`), `${at}: where it is recorded (section ${SECTION_OF[sweeps[0]]})`);
        assert.doesNotMatch(sentence, /sections/, `${at}: one section`);
    }
    if (AUTHOR_ID.includes(name)) assert.match(sentence, /the author id taken from that sweep's own outputs/, `${at}: the id of the run`);
    else if (CATEGORY_IDS.includes(name)) assert.match(sentence, /the industry and category ids taken from that sweep's own outputs/, `${at}: the ids of the run`);
    else assert.match(sentence, /default arguments/, `${at}: the arguments of the run`);
    if (name === 'core-crowd') {
        // its own data range, not a picker: the day it sends as begin_date is the data range's last day with data
        assert.match(sentence, /the data range's last day with data \(max_date\) was 2026-10-09 - the day the command sends as begin_date - (and the command exited 0 )?with endsYesterday true and no \[WINDOW_NOT_YESTERDAY\] note\.$|the data range's last day with data \(max_date\) was 2026-10-09 - the day the command sends as begin_date -; exit 0 with endsYesterday true and no \[WINDOW_NOT_YESTERDAY\] note\.$/, `${at}: the data range's last day with data, exit 0, endsYesterday true, no note`);
    } else if (name === 'video-after-watch-counts') {
        // no picker: the permission answer's date_info
        assert.match(sentence, /the permission answer's date_info gave the one day 2026-10-09 … 2026-10-09, which ends yesterday(, and the command exited 0 with no|; exit 0 and no) \[WINDOW_NOT_YESTERDAY\] note\.$/, `${at}: date_info gave the one day 2026-10-09, exit 0, no note`);
        assert.ok(text.includes('The sweeps of 05:22, 07:47 and 09:14 had date_info at the one day 2026-10-08 … 2026-10-08, with the note.'), `${at}: the earlier sweeps had the day before`);
    } else {
        assert.match(sentence, twice ? /both times the configuration's last day with data was 2026-10-09/ : /the configuration's last day with data was 2026-10-09/, `${at}: the picker had yesterday's data`);
        assert.match(sentence, /exit(ed)? 0/, `${at}: it answered`);
        assert.ok(sentence.includes(windowOf(name)), `${at}: the window it read (${windowOf(name)})`);
        assert.ok(sentence.endsWith(`, ${ENDS}`), `${at}: the window ends yesterday and no note was written`);
    }
}

/** What the NOT SEEN part of a header and the Not verified part of a help say of days: other days, not other hours. */
function assertOtherDays(header, help, name) {
    for (const [where, text] of [['header', header], ['help', help]]) {
        assert.doesNotMatch(text, /other hours/, `${name} ${where}: other hours were seen (the daytime)`);
        assert.doesNotMatch(text, /while the last day with data was still two days before the day/, `${name} ${where}: not every run was made while the last day with data was two days before the day`);
        assert.doesNotMatch(text, /at 03:49 the platform's last day with data was still 2026-10-08, two days before the day/, `${name} ${where}: nor the 03:49 explanation of "other hours"`);
        assert.doesNotMatch(text, /offline tests only/, `${name} ${where}: every one of the 79 was run live; the clauses "(offline tests only)" of promotion-data, video-core and video-after-watch were false once their shape was read in the sweeps`);
    }
    assert.match(header, /other days \(every run with the (configuration|data range) read first was made on 2026-10-10\)|NOT SEEN: [^]*other days than those runs|what date_info says on other days than 2026-10-10 \(every run with the permission answer read first was made on 2026-10-10\)/, `${name} header: other days were not seen`);
    assert.match(help, /Not verified: [^]*(other days than (those runs|that run)|what date_info says on other days than 2026-10-10)/, `${name} help: other days were not verified`);
}

for (const name of ALL_SEEN) {
    const when = SWEEPS_OF(name).join(' and ');
    test(`${name}: the header and the help say what the daytime of 2026-10-10 showed (${when}) - the picker had yesterday's data, exit 0, a window that ends yesterday, no note - name no sweep the facts do not hold for it, and keep that other days were not seen, not "other hours or days"`, async () => {
        const header = headerOf(name);
        const help = await helpOf(name);
        assertDaytime(header, `${name} header`, name);
        assertDaytime(help, `${name} help`, name);
        assertOtherDays(header, help, name);
        if (!['promotion-data', 'video-after-watch-counts', 'video-core', 'video-after-watch'].includes(name)) { // these four tell the earlier sweeps in a sentence of their own
            for (const [where, text] of [['header', header], ['help', help]]) {
                for (const t of ['07:47', '09:14', '15:34']) {
                    if (!SWEEPS_OF(name).includes(t)) assert.ok(!text.includes(t), `${name} ${where}: names no sweep of ${t}: the facts do not hold one for this command`);
                }
            }
        }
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
        assert.doesNotMatch(text, /offline tests only/, `${at}: it was run live`);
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

test('picker-window.mjs says what the three daytime sweeps showed - all 79 commands that read a picker had a window that ends yesterday and no note on 2026-10-10: 11 at 07:47 and 09:14, 31 more at 09:14, the other 37 at 15:34 - lists the 11 and the 37, and says when the pickers published', () => {
    const text = headerOf('picker-window');
    assert.match(text, /SEEN LIVE in the daytime \(2026-10-10, read only, page transport, default arguments/, 'the daytime is seen live');
    assert.match(text, /docs\/VALIDATION\.md sections 49, 50 and 51/, 'where it is recorded');
    assert.match(text, /in three sweeps that began at 07:47, at 09:14 and at 15:34/, 'the three sweeps');
    assert.match(text, /category-price-products not in the first: the script gave it no price band, a local usage error, nothing sent/, 'the 07:47 sweep did not run category-price-products');
    assert.match(text, /the third ran the 37 commands whose picker had not published yesterday's data at 09:14/, 'the 15:34 sweep ran the 37');
    assert.match(text, /every command that was run exited 0/, 'all answered');
    assert.match(text, /The pickers published yesterday's data at very different hours: the 商品列表 picker's \(shop_product_list\) between 07:36 and 07:46, the 交易 pickers' between 08:21 and 09:02; the 售后 \(shop_promise_after_sale_analysis\) and 搜索 \(compass_search_core_data\) pickers still named 2026-10-08 when read every 15 minutes from 09:18 until 11:03:53, and named 2026-10-09 at 15:34 \(they were not read between those two\)/, 'when the pickers published');
    assert.match(text, /Of the 79 commands that take their window from a page's date picker, 11 had a window that ends yesterday \(2026-10-09\) and no note at 07:47/, 'the sweep of 07:47');
    assert.match(text, /42 had at 09:14 \(those 11 among them\)/, 'the sweep of 09:14');
    assert.match(text, /the other 37 still had a window ending 2026-10-08 \(the day before yesterday\) and the one note at 07:47 and at 09:14, and a window that ends yesterday and no note at 15:34/, 'the 37');
    assert.match(text, /was seen for all 79 commands on 2026-10-10: for 11 at 07:47 and again at 09:14, for the other 31 of the 42 at 09:14, for the other 37 at 15:34/, 'the totals');
    assert.equal(ELEVEN.length + 31, 42, 'the 11 and the other 31 are the 42 of 09:14');
    assert.equal(NINE_FOURTEEN_ONLY.length + 1, 31, 'the 30 and category-price-products are the other 31');
    assert.doesNotMatch(text, /the daytime run of any of them|offline tests only|other hours or days|the daytime form of those 37/, 'nothing says any of them was not seen in the daytime');
    assert.match(text, /NOT SEEN: other days than 2026-10-10, pages after the first of a list, what the answers held against the page's display, and the HTTP form of any other picker's read/, 'what is still not seen');
    const eleven = text.match(/no note at 07:47: ([a-z0-9, -]+); 42 had at 09:14/)[1].split(', ');
    const thirtySeven = text.match(/no note at 15:34: ([a-z0-9, -]+)\. So the daytime form/)[1].split(', ');
    assert.deepEqual([...eleven].sort(), [...ELEVEN].sort(), 'the 11 of 07:47');
    assert.deepEqual([...thirtySeven].sort(), [...THIRTY_SEVEN].sort(), 'the 37 of 15:34');
    for (const name of [...ELEVEN, ...NINE_FOURTEEN_ONLY, 'category-price-products']) assert.ok(!thirtySeven.includes(name), `${name} was seen at 09:14: it is not among the 37 of 15:34`);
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

// ---- shared headers: promise-common.mjs (ten commands) and settlement-window.mjs (six) ------------------------------------------------------------------------------------------------------
// A header that speaks for several commands may say only what holds for all of them. All ten 售后 / 客服 commands were seen at 15:34 (the pickers' last day with data was 2026-10-09); of the six 结算 commands four were seen
// at 09:14 and settlement-ads and settlement-ad-items, whose picker still ended the day before then, at 15:34.

test('promise-common.mjs, the header the ten 售后 and 客服 commands share, tells their 15:34 run - exit 0, two requests, 近30天 2026-09-10 … 2026-10-09, no note - and no longer says that other hours were not seen', () => {
    const text = flat(sourceOf('promise-common'));
    assert.ok(text.includes('SEEN LIVE again, in the daytime: all ten commands in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): each exit 0, two requests, 近30天 2026-09-10 … 2026-10-09 (the pickers\' last day with data was 2026-10-09) and no [WINDOW_NOT_YESTERDAY] note.'), 'the 15:34 run of the ten');
    assert.match(text, /NOT SEEN: other days \(every run with the configuration read first was made on 2026-10-10\); a page after the first of the four lists/, 'what is not seen');
    assert.doesNotMatch(text, /other hours/, 'other hours were seen');
    assert.match(text, /SEEN LIVE: all ten commands of the two pages[^]*03:48 on 2026-10-10/, 'the night run is still told');
    assert.equal(SERVICE.length, 10);
});

test('settlement-window.mjs speaks for six commands, so it says what holds for all six - every run with the configuration read first was made on 2026-10-10, other days are not seen - and sends the daytime to each command\'s own header: the 09:14 picker of four had yesterday\'s data, that of settlement-ads and settlement-ad-items still ended the day before and had yesterday\'s data at 15:34', () => {
    const text = headerOf('settlement-window');
    assert.doesNotMatch(text, /other hours/, 'not "other hours or days than those runs": all six saw the daytime');
    assert.match(text, /Every run of the six with the configuration read first was made on 2026-10-10\./, 'what holds for all six');
    assert.match(text, /The daytime sweeps of that day \(07:47, 09:14 and 15:34, docs\/VALIDATION\.md sections 49, 50 and 51\) showed the six at different hours, so what each showed is told in each command's own header, not here:/, 'the daytime differs per command');
    const four = text.match(/at 09:14 the picker of ([a-z-]+(?:, [a-z-]+)* and [a-z-]+) had yesterday's data \(a window that ends yesterday, no note\)/);
    assert.ok(four, 'the four whose 09:14 window ended yesterday are named');
    assert.deepEqual(four[1].split(/, | and /), ['settlement', 'settlement-overview', 'settlement-trend', 'settlement-breakdown']);
    const two = text.match(/the picker of (settlement-ads and settlement-ad-items) still ended the day before, and had yesterday's data at 15:34\./);
    assert.ok(two, 'the two whose picker still ended the day before at 09:14 are named, with their 15:34');
    assert.deepEqual(two[1].split(' and '), ['settlement-ads', 'settlement-ad-items']);
    for (const name of four[1].split(/, | and /)) assert.deepEqual(SWEEPS_OF(name), ['09:14'], `${name} was seen at 09:14`);
    for (const name of two[1].split(' and ')) assert.deepEqual(SWEEPS_OF(name), ['15:34'], `${name} was seen at 15:34`);
    assert.match(text, /NOT SEEN \(all six\): other days; the HTTP form of the configuration read\./, 'what is not seen');
    // what the older pins of this header keep: the configurations of 03:46 and the six runs of 04:06 (test/compass-window-live-statements.test.mjs)
    assert.match(text, /03:46 on 2026-10-10/);
    assert.match(text, /04:06/);
    assert.doesNotMatch(text, /offline tests only|at any hour/);
});

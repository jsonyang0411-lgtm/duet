import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as searchOverview from '../src/commands/compass/search-overview.mjs';
import * as searchTrend from '../src/commands/compass/search-trend.mjs';
import * as searchTerms from '../src/commands/compass/search-terms.mjs';
import * as rankShop from '../src/commands/compass/rank-shop.mjs';
import * as rankShopBenchmark from '../src/commands/compass/rank-shop-benchmark.mjs';
import * as rankLive from '../src/commands/compass/rank-live.mjs';
import * as rankTalent from '../src/commands/compass/rank-talent.mjs';
import * as adMaterialRank from '../src/commands/compass/ad-material-rank.mjs';
import * as crowdCompare from '../src/commands/compass/crowd-compare.mjs';
import * as coreCrowd from '../src/commands/compass/core-crowd.mjs';
import * as coreIndex from '../src/commands/compass/core-index.mjs';
import * as promotionData from '../src/commands/compass/promotion-data.mjs';

// What the search / market-rank / crowd / marketing family's commands say about what was seen live must match what the main window recorded on the night of 2026-10-10 (page transport, read only,
// default arguments; its records - the facts file compass-night-windows-facts.md and the live results of the family branches - are kept outside the repository):
//   02:38  every command once, with the clock's window (the lines each header quotes);
//   03:46  the configurations of the pages that ask another endpoint than data_range_v2, one GET each, st 0: date_range_v3 (both scene keys of the 结算 page), live_rank/data_range (content_rank,
//          /shop/chance/rank-video) and business_api/common/data_range (data_type 106, the 核心人群 page; another shape: { min_date, max_date });
//   03:52  rank-shop, rank-shop-benchmark, search-terms, rank-live, rank-talent, search-overview, search-trend and crowd-compare converted, each exit 0 with the window 近7天 2026-10-02 … 2026-10-08 and one note;
//          core-crowd and core-index still unchanged; ad-material-rank still st 100008 (not converted yet); promotion-data and search-effect refused (the shapes of their answers);
//   04:08  the final code of the conversions: 13 of the 15 commands exit 0 (ad-material-rank with the window of its date_range_v3 picker, rank-live, rank-shop, rank-shop-benchmark, rank-talent,
//          search-overview, search-trend, search-terms, crowd-compare, core-crowd, and core-index, rank-categories, search-diagnosis as they were); promotion-data and search-effect refused for the shapes.
// So a header or a help text may not say that these commands, or the configurations they read, were "offline only" / "never read"; and it may not claim more than that (no row was compared with the page's;
// the old window was not asked again; core-index's 近1天 path and every HTTP form of a configuration read were not run).

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
const sourceOf = (file) => readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8');
/** The comment at the top of a source file (everything before its first import), on one line. */
const headerOf = (file) => { const text = sourceOf(file); return flat(text.slice(0, text.indexOf('\nimport '))); };

// [file, module, how the 02:38 answer is told in the header: 'date' (st 100008, the platform's own stated cause), 'unknown' (another failure: the window is not known to have been the cause), 'accepted']
const SEEN_BY_THE_PICKER_WINDOW = [
    ['search-overview.mjs', searchOverview, 'unknown'], ['search-trend.mjs', searchTrend, 'unknown'], ['search-terms.mjs', searchTerms, 'date'], ['rank-shop.mjs', rankShop, 'date'],
    ['rank-shop-benchmark.mjs', rankShopBenchmark, 'date'], ['rank-live.mjs', rankLive, 'unknown'], ['rank-talent.mjs', rankTalent, 'unknown'], ['ad-material-rank.mjs', adMaterialRank, 'date'],
    ['crowd-compare.mjs', crowdCompare, 'accepted'],
];
const SEEN_ALL = [...SEEN_BY_THE_PICKER_WINDOW, ['core-crowd.mjs', coreCrowd, 'accepted'], ['promotion-data.mjs', promotionData, 'refused']];

test('no converted command says its configuration read, or the command itself, was offline only or never read - the main window ran them at 03:52 and 04:08 on 2026-10-10 and read the sibling configurations at 03:46', () => {
    // the sentences this family's headers and helps had before the live runs, one by one
    const forbidden = [
        'this command with the configuration read first, against the platform (offline tests only',
        'this command with the data range read first, against the platform (offline tests',
        'against the platform at all',
        'neither at night nor in the daytime',
        'was never read against the platform',
        'whether that changes the st 621100702 answer',
        'whether that changes the st 621000601 answer',
        'whether that changes the st 100003 answer',
        'on THIS endpoint (compass product-list was run that way',
        'the platform accepting the window the configuration gives on this endpoint was not',
        'whether the platform answers the picker\'s window as it answered the clock\'s',
        'THIS page\'s range was not read',
        'THIS page\'s scene was not read',
        'this page\'s data range at night',
        'this page\'s data range was not read',
        'this page\'s configuration was not read that night',
        'What this page\'s configuration said at that hour was not read',
        'the marketing service\'s answer to the picker\'s window was not',
        '(it should; not measured)',
        'is likely, not established',
    ];
    for (const [file, mod] of SEEN_ALL) {
        for (const [where, text] of [['header', headerOf(file)], ['help', flat(mod.help)]]) {
            for (const said of forbidden) assert.ok(!text.includes(said), `${file} ${where} still says: ${said}`);
        }
    }
});

test('every converted command\'s header and help name the live runs - the main window, read only, page transport, default arguments, 2026-10-10 03:52 and 04:08 - and what was NOT seen: the rows against the page\'s display and the HTTP form of the configuration read', () => {
    for (const [file, mod, how] of SEEN_ALL) {
        const header = headerOf(file);
        const help = flat(mod.help);
        assert.match(header, /SEEN LIVE/, `${file} header: has a SEEN LIVE sentence`);
        assert.match(header, /2026-10-10/, `${file} header`);
        assert.match(header, /the main window/, `${file} header: who saw it`);
        assert.match(header, /read only/, `${file} header`);
        assert.match(header, /page transport/, `${file} header`);
        assert.match(header, /03:52/, `${file} header: the 03:52 run`);
        assert.match(header, /04:08/, `${file} header: the final code was run at 04:08`);
        assert.match(header, /NOT SEEN/, `${file} header: what was not seen is still said`);
        assert.match(header, /HTTP form of the configuration read|HTTP form of the data range read|HTTP_UNSUPPORTED/, `${file} header: the HTTP form was not seen`);
        assert.match(help, /04:08|03:52/, `${file} help: the live run is named`);
        assert.match(help, /Not verified: /, `${file} help: what was not verified is still there`);
        if (how === 'date') {
            assert.match(header, /st 100008/, `${file} header: the clock's window was refused at 02:38`);
            assert.match(header, /accepts the window the picker gives on THIS endpoint/, `${file} header: and the picker's window is accepted`);
            assert.match(help, /accepts the window the picker gives on this endpoint/, `${file} help`);
        }
    }
});

test('the four commands whose 02:38 failure was not the date refusal say that the window and the later hour are not told apart - the old window was not asked again', () => {
    for (const [file, mod, how] of SEEN_BY_THE_PICKER_WINDOW.filter((c) => c[2] === 'unknown')) {
        for (const [where, text] of [['header', headerOf(file)], ['help', flat(mod.help)]]) {
            assert.match(text, /no run of the clock's window after 02:38 is recorded/, `${file} ${where}`);
            assert.match(text, /the window and the later hour are not told apart/, `${file} ${where}`);
            assert.match(text, /exit(ed)? 0/, `${file} ${where}: it answered with the picker's window`);
        }
        assert.equal(how, 'unknown');
    }
});

test('rank-live, ad-material-rank and core-crowd say what was read at 03:46 for their pages\' configurations - the other endpoint, its shape and last day - and keep that the old text\'s "never read" is gone', () => {
    const cases = [
        ['rank-live.mjs', rankLive, [/03:46/, /live_rank\/data_range/, /max_date 2026-10-08/, /data_type content_rank/]],
        ['ad-material-rank.mjs', adMaterialRank, [/03:46/, /date_range_v3/, /both scene keys/, /max_date 2026-10-08/]],
        ['core-crowd.mjs', coreCrowd, [/03:46/, /data_type 106/, /min_date, max_date/, /max_date 2026-10-08/]],
    ];
    for (const [file, mod, patterns] of cases) {
        for (const [where, text] of [['header', headerOf(file)], ['help', flat(mod.help)]]) {
            for (const pattern of patterns) assert.match(text, pattern, `${file} ${where}: ${pattern}`);
        }
    }
    assert.match(headerOf('ad-material-rank.mjs'), /whether (the page's|its) api switch is still on/, 'what 03:46 does not show: the page\'s switch');
    assert.match(headerOf('core-crowd.mjs'), /what date_type 23 does with that begin_date/, 'core-crowd: the begin_date question is still open');
    assert.match(headerOf('core-crowd.mjs'), /none of the three the foundation's date-windows\.mjs names[^]*reads it itself \(crowdRange and pageBegin below, with their own contract check\): nothing of it is in a shared file/, 'core-crowd: its range is read by its own reader, in no shared file');
});

test('core-index still says what it always had to: the 近1天 path (--date-type 20 alone) was not run live, the home page\'s configuration is not among those read, and the default call answered at 02:38 and 04:08', () => {
    for (const [where, text] of [['header', headerOf('core-index.mjs')], ['help', flat(coreIndex.help)]]) {
        assert.match(text, /offline tests only/, `${where}: the 近1天 path is still offline only`);
        assert.match(text, /HTTP form/, `${where}`);
    }
    const header = headerOf('core-index.mjs');
    assert.match(header, /04:08/, 'the default call was run again at 04:08');
    assert.match(header, /not among the configurations read at 02:44 or 03:46/, 'the home page\'s configuration (shop_transaction_overview_v3, /shop) was not read live');
    assert.match(header, /the 近1天 path \(--date-type 20 alone\) was not run at either time/, 'neither at 02:38 nor at 04:08');
});

test('the first paragraph of eight headers describes the capture, not the present: "the 7 days ending yesterday" / "YESTERDAY" are the capture day\'s - the window the command sends is the page\'s date picker\'s', () => {
    for (const file of ['search-terms.mjs', 'rank-shop.mjs', 'rank-live.mjs', 'rank-talent.mjs', 'rank-shop-benchmark.mjs', 'promotion-data.mjs', 'crowd-compare.mjs', 'core-crowd.mjs']) {
        const header = headerOf(file);
        const first = header.slice(0, header.indexOf('CHANGED 2026-10-10'));
        assert.ok(first.length > 200, `${file}: the first paragraph is there`);
        assert.doesNotMatch(first, /ending yesterday/, `${file}: "ending yesterday" describes the capture day`);
        assert.doesNotMatch(first, /of YESTERDAY/, `${file}: "YESTERDAY" describes the capture day`);
        assert.match(first, /capture day's yesterday/, `${file}: says whose yesterday it was`);
    }
});

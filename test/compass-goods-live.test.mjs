import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as cardRank from '../src/commands/compass/card-rank.mjs';
import * as rankProduct from '../src/commands/compass/rank-product.mjs';
import * as cardTrafficCore from '../src/commands/compass/card-traffic-core.mjs';
import * as cardTrafficSources from '../src/commands/compass/card-traffic-sources.mjs';
import * as flowConversion from '../src/commands/compass/product-flow-conversion.mjs';
import * as flowFunnel from '../src/commands/compass/product-flow-funnel.mjs';
import * as flowOverview from '../src/commands/compass/product-flow-overview.mjs';
import * as flowSources from '../src/commands/compass/product-flow-sources.mjs';
import * as flowTrend from '../src/commands/compass/product-flow-trend.mjs';
import * as flowLoss from '../src/commands/compass/product-flow-loss.mjs';
import * as flowLossCard from '../src/commands/compass/product-flow-loss-card.mjs';
import * as competitorMine from '../src/commands/compass/competitor-mine.mjs';
import * as digCards from '../src/commands/compass/category-dig-cards.mjs';
import * as priceBands from '../src/commands/compass/category-price-bands.mjs';
import * as priceProducts from '../src/commands/compass/category-price-products.mjs';
import * as followProduct from '../src/commands/compass/follow-product.mjs';
import * as unfollowProduct from '../src/commands/compass/unfollow-product.mjs';

// What the 商品 / 商品卡 / 商品流量 / 类目 / 竞品 commands of 罗盘 (and the two follow commands) SAY about having been run against the platform. The statements must match what the main window's runs of
// the night of 2026-10-10 recorded (kept outside the repository; page transport, read only; the platform's last day with data was still 2026-10-08, two days before the day):
//   - 03:52, the sweep of the head that had the first eleven of them converted: card-rank, rank-product, card-traffic-core, card-traffic-sources and the seven product-flow commands each exit 0, the window 2026-10-02 … 2026-10-08,
//     one [WINDOW_NOT_YESTERDAY] note; their source is the same in the final head;
//   - 04:07, the sweep of the final head: those eleven again, and competitor-mine, category-dig-cards and category-price-bands (the last two with ids taken from `compass rank-categories`) - all exit 0, the same window, the one note;
//   - not run at any of those hours: category-price-products (it needs a price band, which comes from category-price-bands; it was run later, at 05:25 and 09:15) and follow-product / unfollow-product (writes; only their read,
//     the list request that `compass product-list` also makes, was run, by product-list itself: 02:34, 03:52, 04:07).
// Before the conversion the platform had refused the clock's window of these commands at 02:38 (st 100008; rank-product: st 621000704, whose cause is not known; category-dig-cards and category-price-bands: at 03:18, with ids).
// The daytime of the same day (the sweeps of 07:47 and 09:14, and category-price-products at 05:25 and 09:15) is pinned in test/compass-daytime-statements.test.mjs: since then these texts keep "other days", not "other hours or days",
// as not seen - competitor-mine, whose picker still named 2026-10-08 at 09:14, still says "other hours or days".

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
/** The comment at the top of a source file of src/commands/compass/ (everything before its first import), on one line. */
const headerOf = (file) => { const text = readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8'); return flat(text.slice(0, text.indexOf('\nimport '))); };

const WINDOW = '2026-10-02 … 2026-10-08';
const FROM = 'data_range_map 21';

// the eleven commands seen at 03:52 and again at 04:07
const TWICE = [
    ['card-rank', cardRank], ['rank-product', rankProduct], ['card-traffic-core', cardTrafficCore], ['card-traffic-sources', cardTrafficSources],
    ['product-flow-conversion', flowConversion], ['product-flow-funnel', flowFunnel], ['product-flow-overview', flowOverview], ['product-flow-sources', flowSources],
    ['product-flow-trend', flowTrend], ['product-flow-loss', flowLoss], ['product-flow-loss-card', flowLossCard],
];
// the three seen at 04:07 only, with the hour at which the clock's window of the old command was refused
// (the last: whether the text still says "other hours or days" - only competitor-mine's does, its picker still named 2026-10-08 at 09:14)
const ONCE = [['competitor-mine', competitorMine, '02:38', true], ['category-dig-cards', digCards, '03:18', false], ['category-price-bands', priceBands, '03:18', false]];

/** What every text of a command seen live says, whichever run it names; `refusal` is the old command's answer the text names. */
function assertSeenLive(text, at, { refusal, window = WINDOW, from = FROM, hoursOrDays = false }) {
    assert.match(text, /page transport, read only/, `${at}: how it was run`);
    assert.match(text, /exit 0/, `${at}: the run answered`);
    assert.ok(text.includes(window), `${at}: the window it read`);
    assert.ok(text.includes(from), `${at}: where the window came from`);
    assert.match(text, /accepted/, `${at}: the platform accepted the window`);
    assert.match(text, refusal, `${at}: the refusal of the old command it replaces`);
    if (hoursOrDays) assert.match(text, /other hours (and|or) days/, `${at}: what was not seen`);
    else {
        assert.match(text, /other days/, `${at}: what was not seen`);
        assert.doesNotMatch(text, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
    }
    assert.doesNotMatch(text, /offline tests only/, `${at}: it was not offline only`);
    assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only one run that way`);
    assert.doesNotMatch(text, /was not\)/, `${at}: no "the platform accepting the window ... was not" any more`);
    assert.doesNotMatch(text, /unknown until the command is run/, `${at}: it has been run`);
}

for (const [name, mod] of TWICE) {
    test(`${name}: the header and the help say what was seen live - exit 0 at 03:52 and again at 04:07 on 2026-10-10 (page transport, read only), the window the configuration gave, accepted by the platform - and what was not`, () => {
        const refusal = name === 'rank-product' ? /st 621000704/ : /st 100008/;
        const header = headerOf(`${name}.mjs`);
        const help = flat(mod.help);
        assertSeenLive(header, `${name} header`, { refusal });
        assertSeenLive(help, `${name} help`, { refusal });
        assert.match(header, /SEEN LIVE, twice/, 'header: two runs');
        assert.match(header, /03:52 and again at 04:07 on 2026-10-10/, 'header: the two runs');
        assert.match(header, /NOT SEEN: [^]*other days/, 'header: what was not seen');
        assert.match(help, /Seen live twice/, 'help: two runs');
        assert.match(help, /03:52 and 04:07 on 2026-10-10/, 'help: the two runs');
        assert.match(help, /Not verified: .*other days than those runs/, 'help: what was not verified');
        if (name === 'card-rank') {
            assert.match(help, /HTTP_UNSUPPORTED/, 'card-rank has no HTTP form: the help says why');
        } else {
            assert.match(header, /NOT SEEN: [^]*the HTTP form \(the configuration read included\)/, 'header: the HTTP form was not seen');
            assert.match(help, /Not verified: .*the HTTP form \(the configuration read included\)/, 'help: the HTTP form was not seen');
        }
    });
}

for (const [name, mod, refusedAt, hoursOrDays] of ONCE) {
    test(`${name}: the header and the help say what was seen live - exit 0 at 04:07 on 2026-10-10 (page transport, read only), the window the configuration gave, accepted by the platform - and what was not`, () => {
        const header = headerOf(`${name}.mjs`);
        const help = flat(mod.help);
        for (const [where, text] of [['header', header], ['help', help]]) {
            const at = `${name} ${where}`;
            assertSeenLive(text, at, { refusal: /st 100008/, hoursOrDays });
            assert.match(text, /04:07 on 2026-10-10/, `${at}: the live run`);
            assert.doesNotMatch(text, /03:52/, `${at}: it was not converted at 03:52, it was not run then`);
            assert.ok(text.includes(refusedAt), `${at}: the hour at which the old command was refused`);
            if (name !== 'competitor-mine') assert.match(text, /rank-categories/, `${at}: the ids the run took`);
        }
        assert.match(header, /SEEN LIVE, once/, 'header: one run');
        assert.match(header, hoursOrDays ? /NOT SEEN: [^]*other hours or days/ : /NOT SEEN: [^]*other days/, 'header: what was not seen');
        assert.match(header, /NOT SEEN: [^]*the HTTP form \(the configuration read included\)/, 'header: the HTTP form was not seen');
        assert.match(help, /Seen live once/, 'help: one run');
        assert.match(help, hoursOrDays ? /Not verified: .*other hours and days/ : /Not verified: .*other days than that run/, 'help: what was not verified');
        assert.match(help, /Not verified: .*the HTTP form \(the configuration read included\)/, 'help: the HTTP form was not seen');
    });
}

test('rank-product: it answered with exit 0 with the configuration read first - and that is all that is said; the st 621000704 of 02:38 was not named the window\'s doing by the platform, and nothing says it was', () => {
    const header = headerOf('rank-product.mjs');
    const help = flat(rankProduct.help);
    for (const [where, text] of [['header', header], ['help', help]]) {
        assert.match(text, /st 621000704/, `${where}: the old answer`);
        assert.match(text, /not known/i, `${where}: whether the window caused it is not known`);
        assert.doesNotMatch(text, /unknown until/, `${where}: the command has been run that way`);
        assert.doesNotMatch(text, /(conversion|change of window|new window) (fixes|fixed|removes|removed|explains|explained)/i, `${where}: no claim about the cause`);
    }
});

test('category-price-products: it was not run at 02:38, 03:18, 03:52 or 04:07 (it needs a price band) but at 05:25 and at 09:15 - the texts say so, say that category-price-bands (the same picker and window) was seen at 04:07, and no longer say that it was never run or that only product-list was run that way', () => {
    const header = headerOf('category-price-products.mjs');
    const help = flat(priceProducts.help);
    for (const [where, text] of [['header', header], ['help', help]]) {
        const at = `category-price-products ${where}`;
        assert.match(text, /was not run at 02:38/, `${at}: it was not run at the early hours`);
        assert.match(text, /price band/, `${at}: why`);
        assert.match(text, /05:25[^]*09:15/, `${at}: it was run at 05:25 and at 09:15`);
        assert.match(text, /category-price-bands[^]*04:07 on 2026-10-10/, `${at}: the sibling's live run`);
        assert.ok(text.includes(WINDOW), `${at}: the window the sibling read`);
        assert.match(text, /accepted/, `${at}: the platform accepted the window on the sibling's endpoint`);
        assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only one run that way`);
        assert.doesNotMatch(text, /was not\)/, `${at}: the sentence about the acceptance is rewritten`);
        assert.doesNotMatch(text, /this command against the platform at all/, `${at}: it was run against the platform (the daytime is pinned in test/compass-daytime-statements.test.mjs)`);
    }
    assert.match(header, /NOT SEEN: [^]*other days/, 'header: what was not seen');
    assert.match(header, /NOT SEEN: [^]*the HTTP form \(the configuration read included\)/, 'header: the HTTP form was not seen');
    assert.match(help, /was\s+not\s+run\s+at\s+night/, 'help: the old command was not run at night (pinned by compass-category-market too)');
    assert.match(help, /Not verified: .*other days than those runs/, 'help: what was not verified');
    assert.match(help, /Not verified: .*the HTTP form \(the configuration read included\)/, 'help: the HTTP form was not seen');
});

test('follow-product and unfollow-product: neither was run - the texts say that the refusal of their read at 02:38 is inferred from compass product-list\'s, say that the list request they copy (without the key_word) was seen at 02:34, 03:52 and 04:07, and no longer say that only product-list was run that way or that the refusal happened', () => {
    const header = headerOf('follow-common.mjs');
    const helps = [['follow-product', flat(followProduct.help)], ['unfollow-product', flat(unfollowProduct.help)]];
    const texts = [['follow-common header', header], ...helps.map(([n, h]) => [`${n} help`, h])];
    for (const [at, text] of texts) {
        assert.match(text, /inferred/i, `${at}: the refusal of their own read is inferred`);
        assert.match(text, /02:34/, `${at}: product-list's first run`);
        assert.match(text, /03:52/, `${at}: product-list's run in the sweep`);
        assert.match(text, /04:07/, `${at}: product-list's run in the final sweep`);
        assert.match(text, /key_word/, `${at}: the one difference of the request`);
        assert.match(text, /accepted/, `${at}: the platform accepted the window on product-list's request`);
        assert.ok(text.includes(WINDOW), `${at}: the window it read`);
        assert.match(text, /(was|were) not run|not even|neither command/, `${at}: the follow commands were not run`);
        assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only one run that way`);
        assert.doesNotMatch(text, /was not seen\)/, `${at}: the sentence about the acceptance is rewritten`);
    }
    assert.doesNotMatch(header, /so at that hour the read before the write was refused and the write never went out/, 'header: the refusal of their read is not stated as a fact');
    assert.match(header, /NOT SEEN: [^]*either command/, 'header: what was not seen');
    for (const [n, h] of helps) assert.match(h, /Not verified: .*(other hours and days)/, `${n} help: what was not verified`);
});

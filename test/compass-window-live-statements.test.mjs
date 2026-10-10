import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as tradeTrend from '../src/commands/compass/trade-trend.mjs';
import * as tradeBreakdown from '../src/commands/compass/trade-breakdown.mjs';
import * as tradeTerminals from '../src/commands/compass/trade-terminals.mjs';
import * as tradeContent from '../src/commands/compass/trade-content.mjs';
import * as refund from '../src/commands/compass/refund.mjs';
import * as refundProducts from '../src/commands/compass/refund-products.mjs';
import * as refundCarriers from '../src/commands/compass/refund-carriers.mjs';
import * as refundBreakdown from '../src/commands/compass/refund-breakdown.mjs';
import * as refundRank from '../src/commands/compass/refund-rank.mjs';
import * as refundTrend from '../src/commands/compass/refund-trend.mjs';
import * as refundRealtime from '../src/commands/compass/refund-realtime.mjs';
import * as refundDirection from '../src/commands/compass/refund-direction.mjs';
import * as refundCompose from '../src/commands/compass/refund-compose.mjs';
import * as refundComposeChart from '../src/commands/compass/refund-compose-chart.mjs';
import * as settlement from '../src/commands/compass/settlement.mjs';
import * as settlementOverview from '../src/commands/compass/settlement-overview.mjs';
import * as settlementTrend from '../src/commands/compass/settlement-trend.mjs';
import * as settlementBreakdown from '../src/commands/compass/settlement-breakdown.mjs';
import * as settlementAds from '../src/commands/compass/settlement-ads.mjs';
import * as settlementAdItems from '../src/commands/compass/settlement-ad-items.mjs';

// What the headers and the helps of the 交易 / 结算 / 退款 commands say about what was seen live. The statements must match, and only match, what the main window recorded of the night of 2026-10-10:
//   - its facts file (compass-night-windows-facts.md, kept outside the repository), sections 2, 4 and 5: at 02:38 the 14 commands below answered with the clock's window (st 100008; `refund` st 101002;
//     `refund-realtime` was accepted); the two date_range_v3 configurations (both scene keys) were read at 03:46 (page transport, `dy api --execute`, read only, one GET each, Agw-Js-Conv: str): st 0, the
//     fields of a data_range_v2 answer, max_date 2026-10-08, data_range_map keys 2-8, 20, 21, 22, 23, 24, 29 (an entry of its own for 近1天), 21 = 2026-10-02 … 2026-10-08, 23 = 2026-09-09 … 2026-10-08;
//   - its live results (cpw-live-findings.md): the 14 commands (and `compass trade`) run once with no arguments at about 03:48, page transport, read only: exit 0, the window 近7天 2026-10-02 … 2026-10-08
//     (`refund-realtime`: 近1天 2026-10-08 … 2026-10-08), `refund` 4 requests; the six 结算 commands still answered st 100008 then (not converted yet);
//   - its report of the run on the final code at 04:06 (page transport, read only, no arguments): 21 of 21 exit 0 - the six 结算 commands with the window of their date_range_v3 picker, `trade` x5 and the
//     ten `refund` commands as at 03:48.
// What was NOT seen stays said: other days (other hours too for settlement-ads and settlement-ad-items, whose pickers still named 2026-10-08 at 09:14; the daytime of 2026-10-10, which all 14 commands and the other four
// 结算 commands saw, is pinned in test/compass-daytime-statements.test.mjs), the HTTP form of any configuration read, `refund --days 1` / `--days 30`.

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
const sourceOf = (file) => readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8');
/** The comment at the top of a source file of src/commands/compass/ (everything before its first import), on one line. */
const headerOf = (file) => { const text = sourceOf(file); return flat(text.slice(0, text.indexOf('\nimport '))); };

const WEEK = '2026-10-02 … 2026-10-08';
const WORDS_OF_THE_OLD_CLAIMS = [
    [/offline tests only/, 'it was not offline only'],
    [/this endpoint was not asked/, 'the endpoint was asked'],
    [/this endpoint was only seen accepting/, 'the endpoint was seen accepting the picker\'s window'],
    [/was not seen\)|on (this endpoint|these endpoints) was not\)/, 'the platform accepting the window on the endpoint was seen'],
];

// ---- the 14 commands of data_range_v2 pickers (trade x4, refund x10) ---------------------------------------------------------------------------------

const FOURTEEN = [
    ['trade-trend.mjs', tradeTrend, WEEK, /st 100008/],
    ['trade-breakdown.mjs', tradeBreakdown, WEEK, /st 100008/],
    ['trade-terminals.mjs', tradeTerminals, WEEK, /st 100008/],
    ['trade-content.mjs', tradeContent, WEEK, /st 100008/],
    ['refund.mjs', refund, WEEK, /st 101002/],
    ['refund-products.mjs', refundProducts, WEEK, /st 100008/],
    ['refund-carriers.mjs', refundCarriers, WEEK, /st 100008/],
    ['refund-breakdown.mjs', refundBreakdown, WEEK, /st 100008/],
    ['refund-rank.mjs', refundRank, WEEK, /st 100008/],
    ['refund-trend.mjs', refundTrend, WEEK, /st 100008/],
    ['refund-realtime.mjs', refundRealtime, 'the one day 2026-10-08', /accepted/],
    ['refund-direction.mjs', refundDirection, WEEK, /st 100008/],
    ['refund-compose.mjs', refundCompose, WEEK, /st 100008/],
    ['refund-compose-chart.mjs', refundComposeChart, WEEK, /st 100008/],
];

test('the 14 commands say what was seen live - their run with the configuration read first at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only: exit 0, the window the picker gave, accepted) - in the header and in the help, not "offline tests only"', () => {
    for (const [file, mod, window, refusal] of FOURTEEN) {
        for (const [where, text] of [['help', flat(mod.help)], ['header', headerOf(file)]]) {
            const at = `${file} ${where}`;
            assert.match(text, /03:48/, `${at}: the first live run`);
            assert.match(text, /04:06/, `${at}: the second live run`);
            assert.match(text, /on 2026-10-10/, `${at}: the day`);
            assert.match(text, /page transport, read only/, `${at}: how it was run`);
            assert.match(text, /exit 0/, `${at}: what it gave`);
            assert.ok(text.includes(window), `${at}: the window it read (${window})`);
            assert.match(text, refusal, `${at}: the answer of the old command at 02:38`);
            assert.match(text, /accepted/, `${at}: the platform accepted the window`);
            assert.match(text, /other days/, `${at}: what was not seen`);
            assert.doesNotMatch(text, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
            assert.match(text, /HTTP/, `${at}: the HTTP form is still said not to be seen`);
            for (const [re, because] of WORDS_OF_THE_OLD_CLAIMS) assert.doesNotMatch(text, re, `${at}: ${because}`);
        }
    }
});

test('refund says which of its forms were run - the default --days 7 with 4 requests - and that --days 1 and --days 30 with the configuration read first were not', () => {
    for (const [where, text] of [['help', flat(refund.help)], ['header', headerOf('refund.mjs')]]) {
        assert.match(text, /4 requests/, `${where}: the run made four requests`);
        assert.match(text, /--days 1 and --days 30/, `${where}: the forms not run`);
        assert.match(text, /--date with this code \(the old command's[^)]*03:14[^)]*\)/, `${where}: --date was run only by the old command, at 03:14`);
        assert.match(text, /no arguments \(the default --days 7\)/, `${where}: the form that was run`);
    }
});

// ---- the six 结算 commands and settlement-window.mjs (date_range_v3) -----------------------------------------------------------------------------------

const SIX = [
    ['settlement.mjs', settlement], ['settlement-overview.mjs', settlementOverview], ['settlement-trend.mjs', settlementTrend],
    ['settlement-breakdown.mjs', settlementBreakdown], ['settlement-ads.mjs', settlementAds], ['settlement-ad-items.mjs', settlementAdItems],
];
const NEVER_ASKED = [
    [/was not read live/, 'the endpoint was read live'],
    [/not asked at 02:44/, 'the endpoint was asked, at 03:46'],
    [/it was not asked/, 'the endpoint was asked'],
    [/request of this project at all/, 'the endpoint was asked by this project'],
    [/first look at date_range_v3/, 'it is not the first look any more'],
    [/first live check/, 'it is not the first live check any more'],
    [/at any hour/, 'the endpoint was asked at 03:46'],
    [/offline tests only/, 'the six commands were run live'],
];

test('settlement-window.mjs and the six 结算 commands say what was seen live - the two date_range_v3 configurations read at 03:46 and the six commands run at 04:06 on 2026-10-10 (page transport, read only) - and not that the endpoint was never asked', () => {
    for (const [file, mod] of [['settlement-window.mjs', null], ...SIX]) {
        for (const [where, text] of [['header', headerOf(file)], ...(mod ? [['help', flat(mod.help)]] : [])]) {
            const at = `${file} ${where}`;
            assert.match(text, /03:46 on 2026-10-10/, `${at}: the configurations were read`);
            assert.match(text, /page transport, read only/, `${at}: how`);
            assert.match(text, /st 0/, `${at}: the platform answered`);
            assert.match(text, /max_date 2026-10-08/, `${at}: the last day with data it named`);
            assert.match(text, /an entry of its own for 近1天/, `${at}: what differs from data_range_v2`);
            assert.ok(text.includes(WEEK), `${at}: the entry for 近7天`);
            assert.match(text, /04:06/, `${at}: the commands were run`);
            for (const [re, because] of NEVER_ASKED) assert.doesNotMatch(text, re, `${at}: ${because}`);
        }
    }
});

// settlement-ads and settlement-ad-items: their pickers still named 2026-10-08 at 09:14, so they still say that other hours were not seen
const DAYTIME = new Set(['settlement.mjs', 'settlement-overview.mjs', 'settlement-trend.mjs', 'settlement-breakdown.mjs']);

test('the six 结算 commands say they were run once with the configuration read first (04:06), exit 0, with the window of their picker, accepted on the endpoint which refused the clock\'s window at 02:38 (st 100008), and that the HTTP form and other days were not seen (other hours too, for the two whose picker had no yesterday at 09:14)', () => {
    for (const [file, mod] of SIX) {
        for (const [where, text] of [['header', headerOf(file)], ['help', flat(mod.help)]]) {
            const at = `${file} ${where}`;
            assert.match(text, /exit 0/, `${at}: what the run gave`);
            assert.match(text, /st 100008/, `${at}: the refusal of the old window at 02:38`);
            assert.match(text, /accepted/, `${at}: the platform accepted the window`);
            if (DAYTIME.has(file)) {
                assert.match(text, /other days/, `${at}: what was not seen`);
                assert.doesNotMatch(text, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
            } else assert.match(text, /other hours (and|or) days/, `${at}: what was not seen`);
            assert.match(text, /HTTP/, `${at}: the HTTP form is still said not to be seen`);
        }
    }
});

// ---- the smaller statements of the review ---------------------------------------------------------------------------------------------------------------

test('the header of refund.mjs does not say the page\'s default window ends yesterday - it ends the last day with data, usually yesterday - nor that its begin is 7 days ago', () => {
    const text = headerOf('refund.mjs');
    assert.doesNotMatch(text, /begin = 7 days ago, end = yesterday/);
    assert.doesNotMatch(text, /the page's default window being 近7天 \(date_type 21, begin = 7 days ago/);
    assert.match(text, /the page's default window being 近7天 \(date_type 21, the 7 days its date picker gives, see CHANGED below\)/);
});

test('the help of the ten refund commands shows the configuration the page reads with both headers it carried (x-e2e-platform and Agw-Js-Conv) through dy api, and says compass date-windows sends Agw-Js-Conv alone', () => {
    const refunds = [refund, refundProducts, refundCarriers, refundBreakdown, refundRank, refundTrend, refundRealtime, refundDirection, refundCompose, refundComposeChart];
    for (const mod of refunds) {
        const text = flat(mod.help);
        assert.match(text, /dy api --site compass --path \/compass_api\/config_center\/data_range_v2 --query '\{"data_type":"shop_trade_refund_analysis_v2"\}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads/);
        assert.match(text, /compass date-windows --biz shop_trade_refund_analysis_v2 shows the configuration too, but sends Agw-Js-Conv alone \(the page's request also carried x-e2e-platform\)/);
        assert.doesNotMatch(text, /compass date-windows --biz shop_trade_refund_analysis_v2 shows what the page reads/, 'date-windows cannot send the page\'s second header');
    }
});

test('the 结算 headers name the records of the capture right: both configurations come before the DATED data requests (94 on) - record 77 of settlement.json is an account list without dates', () => {
    const text = headerOf('settlement-window.mjs');
    assert.match(text, /before its dated data requests \(94 on\)/);
    assert.doesNotMatch(text, /\(77 on\)|from 77 on/);
});

test('the four trade commands call their page 交易分析 (全店成交分析, /shop/business-part) like compass trade does - 交易构成 is trade-breakdown\'s name, not the page\'s', () => {
    for (const file of ['trade-trend.mjs', 'trade-breakdown.mjs', 'trade-terminals.mjs', 'trade-content.mjs']) {
        const text = sourceOf(file);
        assert.doesNotMatch(text, /The 交易构成 page/, file);
        assert.doesNotMatch(text, /\(交易构成, \/shop\/business-part\)/, file);
        assert.match(headerOf(file), /The 交易分析 page \(全店成交分析\) asks GET \/compass_api\/config_center\/data_range_v2/, file);
        assert.match(text, /page this (chart|card|table) belongs to \(交易分析 \/ 全店成交分析, \/shop\/business-part\)/, file);
    }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as afterWatch from '../src/commands/compass/video-after-watch.mjs';
import * as afterWatchCounts from '../src/commands/compass/video-after-watch-counts.mjs';
import * as videoAuthors from '../src/commands/compass/video-authors.mjs';
import * as videoCore from '../src/commands/compass/video-core.mjs';
import * as videoDistribution from '../src/commands/compass/video-distribution.mjs';
import * as videoFlowSource from '../src/commands/compass/video-flow-source.mjs';
import * as videoHotspot from '../src/commands/compass/video-hotspot.mjs';
import * as videoList from '../src/commands/compass/video-list.mjs';
import * as videoProducts from '../src/commands/compass/video-products.mjs';
import * as videoSupply from '../src/commands/compass/video-supply.mjs';
import * as videoTop from '../src/commands/compass/video-top.mjs';
import * as videoTrend from '../src/commands/compass/video-trend.mjs';
import * as rankVideo from '../src/commands/compass/rank-video.mjs';

// What the headers and the help texts of the 罗盘 短视频 commands (and the 短视频榜) say - about the date picker each reads and about what was seen against the platform. The statements must match the
// main window's live results (kept outside the repository; page transport, read only, every command once with default arguments), and nothing more:
//   02:38 on 2026-10-10  the sweep of the OLD commands, with the clock's window (ending 2026-10-09) while the platform's last day with data was 2026-10-08 (compass-night-windows-facts.md, section 2)
//   03:49                 the family with the configuration read first, an earlier build of this branch: rank-video, video-trend, video-authors, video-list, video-products, video-top, video-flow-source, video-distribution
//                         and video-supply exit 0 with the window 近7天 2026-10-02 … 2026-10-08; video-core and video-after-watch were answered but refused for the shape of the answer; video-hotspot unchanged (exit 0);
//                         video-after-watch-counts was not converted at that build (st 100008)
//   04:07                 this branch's build at the end of its first round: 11 of the 13 commands exit 0 - video-core and video-after-watch refused for the two shapes, video-after-watch-counts answered
// The two shapes the platform answered (key names only): in video-core's card four indicators had an index_value without a value cell; in video-after-watch's list one video had no video_title.

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
/** The comment at the top of a source file of src/commands/compass/ (everything before its first import), on one line. */
const headerOf = (file) => {
    const text = readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8');
    return flat(text.slice(0, text.indexOf('\nimport ')));
};
/** The words of `text` from the first occurrence of `marker` to the end (the NOT SEEN / Not verified part), or '' when there is none. */
const from = (text, marker) => (text.includes(marker) ? text.slice(text.indexOf(marker)) : '');

// ---- the nine commands the main window saw answered with the picker's window ----------------------------------------------------------------------------------------------------------------
// file, module, the clause about what the OLD command answered at 02:38, what is still not seen (besides other days and the HTTP form)

const NINE = [
    { file: 'video-authors.mjs', mod: videoAuthors, old: /"data" is missing/, unseen: ['pages after the first'] },
    { file: 'video-list.mjs', mod: videoList, old: /"data" is missing/, unseen: ['pages after the first'] },
    { file: 'video-products.mjs', mod: videoProducts, old: /"data" is missing/, unseen: ['the account scope', 'pages after the first'] },
    { file: 'video-trend.mjs', mod: videoTrend, old: /6 points for a 7-day window/, unseen: ['the account scope'] },
    { file: 'video-top.mjs', mod: videoTop, old: /st 20002/, unseen: ['other categories', 'pages after the first'] },
    { file: 'video-flow-source.mjs', mod: videoFlowSource, old: /(was accepted|worked)/, unseen: [] },
    { file: 'video-distribution.mjs', mod: videoDistribution, old: /(was accepted|worked)/, unseen: ['the account scope'] },
    { file: 'video-supply.mjs', mod: videoSupply, old: /(was accepted|worked)/, unseen: ['the account scope'] },
    { file: 'rank-video.mjs', mod: rankVideo, old: /st 100008/, unseen: ['other categories', 'pages after the first'] },
];

for (const c of NINE) {
    test(`${c.file}: header and help say what was seen live - exit 0 with the picker's window at 03:49 on 2026-10-10 and again at 04:07, accepted by the platform - and what was not, not "offline tests only" and not "the window caused it is not known"`, () => {
        const texts = [['header', headerOf(c.file), 'NOT SEEN'], ['help', flat(c.mod.help), 'Not verified']];
        for (const [where, text, marker] of texts) {
            const at = `${c.file} ${where}`;
            assert.match(text, /seen live/i, `${at}: it says it was seen live`);
            assert.match(text, /03:49 on 2026-10-10/, `${at}: the first live run is named`);
            assert.match(text, /again at 04:07/, `${at}: and the second`);
            assert.match(text, /page transport, read only, default arguments/, `${at}: how it was run`);
            assert.ok(text.includes('2026-10-02 … 2026-10-08'), `${at}: the window it read`);
            assert.match(text, /the platform accepted that window on this endpoint/, `${at}: the platform accepted the window`);
            assert.match(text, c.old, `${at}: what the old command answered at 02:38 is still said`);
            assert.doesNotMatch(text, /offline tests only/, `${at}: it was not offline only`);
            assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only command run that way`);
            assert.doesNotMatch(text, /window caused/, `${at}: no "the window caused it is NOT known" - the refusal did not recur with the picker's window and nothing more is claimed`);
            const rest = from(text, marker);
            assert.notEqual(rest, '', `${at}: has a ${marker} part`);
            assert.match(rest, /other days than those runs/, `${at}: what was not seen: other days`);
            assert.doesNotMatch(rest, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10: test/compass-daytime-statements.test.mjs)`);
            assert.match(rest, /the HTTP form|HTTP \(none/, `${at}: what was not seen: HTTP`);
            for (const u of c.unseen) assert.ok(rest.includes(u), `${at}: what was not seen: ${u}`);
        }
    });
}

// ---- video-core and video-after-watch: the window was accepted, the answer's shape was refused (and is read now: four sweeps of 2026-10-10 read it live, exit 0) -----------------

test('video-core: header and help say what was seen live - at 02:38 pay_amt had no value cell, at 03:49 and 04:07 the first indicator without one was ad_costed (four of them) - and that the command has read the answer live since the change (05:22, 07:47, 09:14, 15:34: exit 0, seven of 18 indicators with no figure), without claiming which form of "no figure" each had', () => {
    for (const [where, text, marker] of [['header', headerOf('video-core.mjs'), 'NOT SEEN'], ['help', flat(videoCore.help), 'Not verified']]) {
        const at = `video-core ${where}`;
        assert.match(text, /pay_amt: the metric block has no value cell/, `${at}: the 02:38 refusal`);
        assert.match(text, /03:49 on 2026-10-10/, `${at}: the live run`);
        assert.match(text, /again at 04:07/, `${at}: the second run`);
        assert.match(text, /page transport, read only, default arguments/, `${at}: how it was run`);
        assert.match(text, /ad_costed: the metric block has no value cell/, `${at}: the refusal with the picker's window`);
        assert.match(text, /ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt/, `${at}: the four indicators`);
        assert.match(text, /no longer pay_amt/, `${at}: pay_amt had its value cell then`);
        assert.doesNotMatch(text, /window caused/, `${at}: no "the window caused it is NOT known"`);
        assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only command run that way`);
        assert.doesNotMatch(text, /this command with the configuration read first,? against the platform \(offline tests only\)/, `${at}: it was run with the configuration read first`);
        // the reading since the change: four sweeps of 2026-10-10, exit 0 each (key names, nulls and counts only; the result does not keep which platform form of "no figure" an indicator had)
        const reading = text.match(/(SEEN LIVE|Seen live), the reading since the change: ([^]*?the four read as no figure each time\.)/);
        assert.ok(reading, `${at}: the reading since the change is told`);
        assert.match(reading[2], /began at 05:22, at 07:47, at 09:14 and at 15:34 on 2026-10-10 \(page transport, read only, default arguments - the overview scope; docs\/VALIDATION\.md sections 48, 49, 50 and 51; key names, nulls and counts only\), exit 0 each time/, `${at}: the four sweeps`);
        assert.match(reading[2], /the result held 18 indicators, seven of them with no figure \(value null, unit code 6\)/, `${at}: 18 indicators, seven without a figure`);
        assert.match(reading[2], /\(ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt\) and ad_costed_efficiency, ad_costed_roi and live_ad_costed_efficiency/, `${at}: the seven`);
        assert.match(reading[2], /does not keep which of the platform's two forms of "no figure" an indicator had in those runs, so the form is not claimed/, `${at}: the form is not claimed`);
        assert.doesNotMatch(text, /offline tests only/, `${at}: reading the four indicators as no figure was run live (four sweeps of 2026-10-10)`);
        const rest = from(text, marker);
        assert.match(rest, /which of the two forms of "no figure" each of the seven indicators had in (those|the live) runs \(the result does not keep it\)/, `${at}: which form each had is not known`);
        assert.match(rest, marker === 'NOT SEEN' ? /the figures against the page/ : /the page's display of any figure/, `${at}: the figures against the page were not compared`);
        assert.match(rest, /the account scope/, `${at}: the account scope was not run`);
        assert.match(rest, /other days than those runs/, `${at}: other days`);
        assert.doesNotMatch(rest, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
        assert.match(rest, /the HTTP form/, `${at}: HTTP`);
    }
    assert.match(flat(videoCore.help), /an index_value with no value cell/, 'the help names the second form of "no figure"');
});

test('video-after-watch: header and help say what was seen live - st 621100601 at 02:38 with both windows from the clock; with the picker\'s figures window and the same 发布时间 window the list was answered (03:49, 04:07) and a video without a title was refused - and no longer claim a date refusal would have been st 100008', () => {
    for (const [where, text, marker] of [['header', headerOf('video-after-watch.mjs'), 'NOT SEEN'], ['help', flat(afterWatch.help), 'Not verified']]) {
        const at = `video-after-watch ${where}`;
        assert.match(text, /st 621100601/, `${at}: the 02:38 answer`);
        assert.match(text, /both windows from the clock|clock's windows/, `${at}: both windows came from the clock then`);
        assert.match(text, /03:49 on 2026-10-10/, `${at}: the live run`);
        assert.match(text, /again at 04:07/, `${at}: the second run`);
        assert.match(text, /page transport, read only, default arguments/, `${at}: how it was run`);
        assert.match(text, /video_title/, `${at}: the shape that was refused`);
        assert.match(text, /answered/, `${at}: page 1 was answered`);
        assert.match(text, /发布时间 window[^.]*ending 2026-10-09/, `${at}: the 发布时间 window of those runs (the clock's, unchanged)`);
        assert.doesNotMatch(text, /would have been st 100008/, `${at}: no inference about which code a date refusal has - the refund endpoint answers a day without data with st 101002`);
        assert.doesNotMatch(text, /window caused/, `${at}: no "the window caused it is NOT known"`);
        assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only command run that way`);
        assert.doesNotMatch(text, /this command with the configuration read first,? against the platform \(offline tests only\)/, `${at}: it was run with the configuration read first`);
        // the reading since the change: four sweeps of 2026-10-10, exit 0 each; page 1 returned 5 rows, one of them with title null (key names, nulls and counts only)
        const reading = text.match(/(SEEN LIVE|Seen live), the reading since the change: ([^]*?read with the title null\.)/);
        assert.ok(reading, `${at}: the reading since the change is told`);
        assert.match(reading[2], /began at 05:22, at 07:47, at 09:14 and at 15:34 on 2026-10-10 \(page transport, read only, default arguments; docs\/VALIDATION\.md sections 48, 49, 50 and 51; key names, nulls and counts only\), exit 0 each time/, `${at}: the four sweeps`);
        assert.match(reading[2], /page 1 returned 5 rows, one of them with title null - a video without a title, read with the title null\./, `${at}: a video without a title was read`);
        assert.doesNotMatch(text, /offline tests only/, `${at}: reading a video without a title was run live (four sweeps of 2026-10-10)`);
        const rest = from(text, marker);
        assert.doesNotMatch(rest, /publish window ending yesterday/, `${at}: a publish window ending yesterday was accepted - it is not an open question`);
        assert.match(rest, marker === 'NOT SEEN' ? /pages after the first; the rows against the page's display/ : /the page's display, pages after the first/, `${at}: the rows against the page and the pages after the first were not seen`);
        assert.match(rest, /other days than those runs/, `${at}: other days`);
        assert.doesNotMatch(rest, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
        assert.match(rest, /the HTTP form/, `${at}: HTTP`);
    }
});

test('video-after-watch-counts: header and help say what was seen live - st 100008 at 02:38 and at 03:49 (the build still asked yesterday by the clock), answered at 04:07 with the permission read first - and that the window date_info gave in that run is not recorded', () => {
    for (const [where, text, marker] of [['header', headerOf('video-after-watch-counts.mjs'), 'NOT SEEN'], ['help', flat(afterWatchCounts.help), 'Not verified']]) {
        const at = `video-after-watch-counts ${where}`;
        assert.match(text, /st 100008/, `${at}: the 02:38 refusal`);
        assert.match(text, /03:49 on 2026-10-10/, `${at}: the run of the build that still asked yesterday by the clock`);
        assert.match(text, /still (asked|sent) yesterday by the clock/, `${at}: and why it was refused again`);
        assert.match(text, /at 04:07/, `${at}: the run of this build`);
        assert.match(text, /page transport, read only, default arguments/, `${at}: how it was run`);
        assert.match(text, /exit 0/, `${at}: it answered`);
        assert.match(text, /date_info[^.]*not recorded/, `${at}: what date_info said in that run is not recorded`);
        assert.doesNotMatch(text, /this command with the permission read first,? against the platform \(offline tests only/, `${at}: it was run with the permission read first`);
        assert.doesNotMatch(text, /not read from the capture/, `${at}: the capture shows the permission read's headers`);
        const rest = from(text, marker);
        assert.match(rest, /what date_info says on other days than 2026-10-10/, `${at}: other days (the daytime of 2026-10-10 is pinned in test/compass-daytime-statements.test.mjs)`);
        assert.doesNotMatch(rest, /other hours/, `${at}: other hours were seen`);
        assert.match(rest, /the HTTP form/, `${at}: HTTP`);
    }
    const header = headerOf('video-after-watch-counts.mjs');
    assert.match(header, /records 182 [^.]*and 183 /, 'the capture is cited for the permission read: records 182 and 183');
    assert.match(header, /Agw-Js-Conv: str and no x-e2e-platform/, 'its headers, as the capture shows them');
    assert.doesNotMatch(header, /not proof/, 'the headers are no longer a guess');
});

test('video-hotspot: header and help say the request carries no date, that it was accepted at 02:38 and ran again at 03:49 and 04:07 (exit 0), and that "because no date was in it" is an inference', () => {
    for (const [where, text] of [['header', headerOf('video-hotspot.mjs')], ['help', flat(videoHotspot.help)]]) {
        const at = `video-hotspot ${where}`;
        assert.doesNotMatch(text, /accepted, because no date was in it/, `${at}: the cause is not a fact`);
    }
    const header = headerOf('video-hotspot.mjs');
    assert.match(header, /accepted/, 'it was accepted at 02:38');
    assert.match(header, /an inference/, 'and the reason is said to be an inference');
    assert.match(header, /03:49[^.]*04:07/, 'and it ran again');
});

// ---- video-list and video-flow-source: both 短视频 pages send these requests, the captures do not say which page's picker is the command's ------------------------------------------------------
// Compared key by key in the raw captures of 2026-09-28 (booleans only): the 概览 page's flow_source (video-overview.json #133) and video_list (#136) against the 账号分析 page's (video-self.json #121, #123) - the same
// keys in the same order and, apart from the page's own signature and log parameters (_lid, a_bogus), the same value for every key, account_type 1 and cart_type 1 included, and equal to what the commands send; the two
// captured configuration answers (#84, #91) are identical as whole answers. So the filters do not tell the pages apart.

for (const [file, mod] of [['video-flow-source.mjs', videoFlowSource], ['video-list.mjs', videoList]]) {
    test(`${file}: the header says the two pages send the same request and got the same configuration in the captures, so the choice of the picker is not decided by evidence - the filters do not tell the pages apart`, () => {
        const header = headerOf(file);
        assert.match(header, /the same keys in the same order/, 'the two requests are compared');
        assert.match(header, /account_type 1 and cart_type 1 included/, 'the filters, account_type 1 and cart_type 1 included, are the same on both pages');
        assert.match(header, /identical as whole answers/, 'and the two captured configurations');
        assert.match(header, /do not tell the pages apart/, 'so the filters decide nothing');
        assert.match(header, /NOT decided by (the )?evidence/, 'and the choice is said not to be decided by evidence');
        assert.doesNotMatch(header, /so (that page's|its) picker is the one named/, 'the stated discriminator did not discriminate');
        assert.doesNotMatch(header, /the 账号分析 page's own defaults/, 'the 账号分析 page\'s defaults are the 概览 page\'s requests too');
        assert.doesNotMatch(flat(mod.help), /own defaults/, 'nor does the help');
    });
}

test('video-flow-source and video-list: the header names which picker was chosen and why - the endpoint\'s path, a naming and not evidence - and what shows whether it matters', () => {
    assert.match(headerOf('video-flow-source.mjs'), /under \/account_analysis\//, 'flow-source: the 账号分析 page\'s picker was chosen by the endpoint\'s path');
    assert.match(headerOf('video-list.mjs'), /under \/overview\//, 'video-list: the 概览 page\'s picker was chosen by the endpoint\'s path');
    for (const file of ['video-flow-source.mjs', 'video-list.mjs']) assert.match(headerOf(file), /dy compass date-windows/, `${file}: the command that shows whether the two pickers differ`);
});

// ---- the "Window:" paragraph of every converted command names the picker it reads, built from the constants - and the account scope of the five commands that have one ------------------------------

const PICKERS = [
    { file: 'video-after-watch.mjs', mod: afterWatch, asked: 'data_type doudian_search_after_watch_author_video, no path', show: 'date-windows --biz doudian_search_after_watch_author_video' },
    { file: 'video-authors.mjs', mod: videoAuthors, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview' },
    { file: 'video-core.mjs', mod: videoCore, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview', account: true },
    { file: 'video-distribution.mjs', mod: videoDistribution, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview', account: true },
    { file: 'video-flow-source.mjs', mod: videoFlowSource, asked: 'data_type video_rebuild, path /shop/video/self', show: 'date-windows --biz video_rebuild --path /shop/video/self' },
    { file: 'video-list.mjs', mod: videoList, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview' },
    { file: 'video-products.mjs', mod: videoProducts, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview', account: true },
    { file: 'video-supply.mjs', mod: videoSupply, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview', account: true },
    { file: 'video-top.mjs', mod: videoTop, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview' },
    { file: 'video-trend.mjs', mod: videoTrend, asked: 'data_type video_rebuild, path /shop/video/overview', show: 'date-windows --biz video_rebuild --path /shop/video/overview', account: true },
    { file: 'rank-video.mjs', mod: rankVideo, asked: 'data_type video_rank, path /shop/chance/video-rank', show: 'date-windows --biz video_rank --path /shop/chance/video-rank' },
];

for (const c of PICKERS) {
    test(`${c.file}: the help has the "Window:" paragraph and it names the picker the page asks with (${c.asked})${c.account ? ' - and, for --scope account, the 账号分析 page\'s' : ''}`, () => {
        const help = flat(c.mod.help);
        assert.match(help, /Window: the page's own 近7天 \(date_type 21\), the one its date picker takes - not the 7 days ending yesterday by the clock/, 'the paragraph is there');
        assert.ok(help.includes(`GET /compass_api/config_center/data_range_v2, ${c.asked}: one request, alone, before any other`), `the request the command reads first: ${c.asked}`);
        assert.ok(help.includes(`dy compass ${c.show} shows what the page reads.`), 'and the command that shows what the page reads');
        assert.match(help, /\[WINDOW_NOT_YESTERDAY\]/, 'the note');
        assert.match(help, /latestDate[^}]*endsYesterday[^}]*from/, 'the result\'s window fields');
        if (c.account) {
            assert.ok(help.includes('With --scope account the picker is the 账号分析 page\'s: data_type video_rebuild, path /shop/video/self (dy compass date-windows --biz video_rebuild --path /shop/video/self)'), 'the account scope\'s picker, literally');
        } else {
            assert.doesNotMatch(help, /With --scope account/, 'a command without a scope says nothing about one');
        }
    });
}

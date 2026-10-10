import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as accountList from '../src/commands/compass/account-list.mjs';
import * as accountTrade from '../src/commands/compass/account-trade.mjs';
import * as accountTradeTrend from '../src/commands/compass/account-trade-trend.mjs';
import * as liveReview from '../src/commands/compass/live-review.mjs';
import * as talentAudience from '../src/commands/compass/talent-audience.mjs';
import * as talentList from '../src/commands/compass/talent-list.mjs';
import * as talentOverview from '../src/commands/compass/talent-overview.mjs';
import * as talentSearch from '../src/commands/compass/talent-search.mjs';

// What the 达人 / 账号 / 直播 commands (talent-list, talent-overview, talent-search, talent-audience, account-list, account-trade, account-trade-trend, live-review) say about their window and about
// what was seen of them live. The statements must match the main window's live results of the night of 2026-10-10 (cpw-live-findings.md, kept outside the repository; the commands' headers name it),
// nothing more: every command of the family was run once, read only, page transport, with the arguments it needs and nothing else (an id taken from a saved output of account-list / live-accounts
// where the command needs one), at 03:49 on 2026-10-10 while the platform's last day with data was still 2026-10-08, and all of them answered (exit 0). The daytime of that day (the sweeps of 07:47 and 09:14) is pinned in
// test/compass-daytime-statements.test.mjs: account-list, account-trade, account-trade-trend and live-review saw it (their texts keep "other days", not "other hours or days", as not seen), the four talent commands did not:
//   account-list                                      the 近30天 window 2026-09-09 … 2026-10-08
//   talent-list                                       (st 621000601 at 02:38 with the clock's window)       the 近7天 window 2026-10-02 … 2026-10-08
//   talent-overview, talent-search, talent-audience   (accepted at 02:38 with the clock's window)           the 近7天 window 2026-10-02 … 2026-10-08
//   account-trade, account-trade-trend                (st 100003 at 03:18 with the clock's window)          the 近30天 window ending 2026-10-08
//   live-review                                       (accepted at 03:18 with the clock's window)           the 近7天 window 2026-10-02 … 2026-10-08, 9 requests
// The record has no note count, no `from` and no answer contents for them, so the texts say none.

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
/** The comment at the top of a source file of src/commands/compass/ (everything before its first import), on one line. */
const headerOf = (file) => { const text = readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8'); return flat(text.slice(0, text.indexOf('\nimport '))); };

/** The sentences that said the picker's window had never been run against the platform, or that its cause was not established: false since the run at 03:49 on 2026-10-10. */
const STALE = [
    /offline tests only/,
    /the picker's was not tried/,
    /the platform's answer to the picker's window was not tried/,
    /whether the (list|cards|trend) is then answered at night is not known/,
    /window is NOT established as the cause/,
    /whether the window was the cause is not known/,
    /its cause was not established/,
    /no daytime run of this command/,
    /the window the configuration gives on these endpoints against the platform/,
    /against the platform \(offline/,
];

const WINDOW_7 = '2026-10-02 … 2026-10-08';
const refused = (code, at) => ({ code, at, sentence: new RegExp(`where the old command, sending the clock's window, had been refused with ${code} at ${at}`) });
// (`daytime`: the command saw the daytime of 2026-10-10, so its texts say "other days", not "other hours or days", were not seen)
const CASES = [
    { name: 'talent-list', file: 'talent-list.mjs', mod: talentList, window: WINDOW_7, kind: '近7天', args: 'no arguments', before: refused('st 621000601', '02:38'), daytime: false },
    { name: 'talent-overview', file: 'talent-overview.mjs', mod: talentOverview, window: WINDOW_7, kind: '近7天', args: 'no arguments', before: { accepted: '02:38' }, daytime: false },
    { name: 'talent-search', file: 'talent-search.mjs', mod: talentSearch, window: WINDOW_7, kind: '近7天', args: 'no arguments', before: { accepted: '02:38' }, daytime: false },
    { name: 'talent-audience', file: 'talent-audience.mjs', mod: talentAudience, window: WINDOW_7, kind: '近7天', args: 'no arguments', before: { accepted: '02:38' }, daytime: false },
    { name: 'account-list', file: 'account-list.mjs', mod: accountList, window: '2026-09-09 … 2026-10-08', kind: '近30天', args: 'no arguments', before: { accepted: '02:38' }, daytime: true },
    { name: 'account-trade', file: 'account-trade.mjs', mod: accountTrade, window: 'ending 2026-10-08', kind: '近30天', args: 'an author id taken from a saved output of account-list', before: refused('st 100003', '03:18'), daytime: true },
    { name: 'account-trade-trend', file: 'account-trade-trend.mjs', mod: accountTradeTrend, window: 'ending 2026-10-08', kind: '近30天', args: 'an author id taken from a saved output of account-list', before: refused('st 100003', '03:18'), daytime: true },
    { name: 'live-review', file: 'live-review.mjs', mod: liveReview, window: WINDOW_7, kind: '近7天', args: 'an author id taken from a saved output of live-accounts', before: { accepted: '03:18' }, daytime: true },
];

for (const c of CASES) {
    test(`${c.name}: the help and the header say what was seen live - the run at 03:49 on 2026-10-10, named once (page transport, read only: exit 0, the picker's window, the platform's answer) - and what was not, and none of the sentences that said it was never run`, () => {
        for (const [where, text, seen] of [
            ['help', flat(c.mod.help), /Seen live once \(03:49 on 2026-10-10, page transport, read only\)/],
            ['header', headerOf(c.file), /SEEN LIVE, once: this command with the configuration read first, at 03:49 on 2026-10-10 \(page transport, read only/],
        ]) {
            const at = `${c.name} ${where}`;
            assert.match(text, seen, `${at}: the live run is named`);
            assert.equal(text.split(where === 'help' ? 'Seen live once' : 'SEEN LIVE, once').length - 1, 1, `${at}: the run of 03:49 is named once`);
            const run = text.slice(text.search(seen));
            assert.match(run, /exit 0/, `${at}: it answered`);
            assert.ok(run.includes(c.window), `${at}: the window it read (${c.window})`);
            assert.ok(run.includes(c.kind), `${at}: the window's kind (${c.kind})`);
            if (c.daytime) {
                assert.match(run, /other days/, `${at}: what was not seen`);
                assert.doesNotMatch(run, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
            } else assert.match(run, /other hours (and|or) days/, `${at}: what was not seen`);
            assert.match(run, /the HTTP form/, `${at}: the HTTP form was not seen`);
            if (c.before.code) {
                assert.match(run, c.before.sentence, `${at}: the pair - the clock's window refused, the picker's answered`);
                assert.match(run, /That pair is all that was seen of the cause: the refusal did not name the window/, `${at}: and nothing more is said of the cause`);
            } else {
                assert.match(run, new RegExp(`accepted the picker's window[^.]*as it had accepted the clock's at ${c.before.accepted}`), `${at}: the platform accepted the clock's window at ${c.before.accepted}, and the picker's too`);
            }
            for (const stale of STALE) assert.doesNotMatch(text, stale, `${at}: ${stale} was true before the run and is not now`);
        }
        const header = headerOf(c.file);
        assert.ok(header.includes(`${c.args};`), `${c.name} header: the arguments of the run (${c.args})`);
        assert.match(header, /cpw-live-findings\.md, kept outside the repository/, `${c.name} header: where the record is`);
        const help = flat(c.mod.help);
        assert.match(help, /Not verified: [^]*the HTTP form \(the configuration read included\)/, `${c.name}: the HTTP form of the configuration read is still not verified`);
        assert.match(help, c.daytime ? /Not verified: [^]*other days than that run/ : /Not verified: [^]*other hours and days than that run/, `${c.name}: and ${c.daytime ? 'other days' : 'other hours and days'}`);
    });
}

test('live-review says the run made 9 requests - the eight parts and the configuration read - and that the record holds no answer contents, so its grade B rows stay grade B; talent-list keeps its pages after the first unseen', () => {
    for (const [where, text, start] of [['help', flat(liveReview.help), /Seen live once/], ['header', headerOf('live-review.mjs'), /SEEN LIVE, once/]]) {
        const run = text.slice(text.search(start));
        assert.match(run, /9 requests - the eight parts and the configuration read/, `live-review ${where}`);
    }
    assert.match(headerOf('live-review.mjs'), /SEEN LIVE, once:[^]*what the answers held \(the record holds the exit code, the window and the request count only\), so the rows of the parts that were empty in the capture stay grade B;/, 'live-review header: the rows that were empty in the capture stay grade B');
    for (const [where, text] of [['help', flat(talentList.help)], ['header', headerOf('talent-list.mjs')]]) assert.match(text, /pages? after the first/, `talent-list ${where}: only the first page was asked`);
});

test('talent-common.mjs says what the page code shows about the talent pages\' default window type - the function that maps the URL\'s date_tab_type to the picker\'s default (module 30837) is in the saved chunk 444.cf893708.js and gives 近7天 - and not that it was in a chunk that was not saved', () => {
    const text = headerOf('talent-common.mjs');
    assert.doesNotMatch(text, /chunk that was not saved/, 'the module is in a saved chunk');
    assert.doesNotMatch(text, /NOT SEEN in the page code/, 'and it was seen');
    assert.match(text, /module 30837 of compass_cooperation\/static\/js\/async\/444\.cf893708\.js, @178/, 'the module, the chunk it is in, where');
    assert.match(text, /shop_talent_list\.92d440eb\.js @52898 and shop_talent_analysis_core\.7cba5c97\.js @35474/, 'the two calls, one in each page bundle');
    assert.match(text, /hand date_tab_type alone to the function that gives the picker its default type/, 'it is called with the URL\'s date_tab_type and nothing else');
    assert.match(text, /date_tab_type 2 \/ 3 \/ 4 \/ 21 \/ 23 \/ 100 \(day, week, month, seven, thirty, promotion\) and for any other value, a URL without the parameter included, Uv\.seven/, 'which values it knows, and the default');
    assert.match(text, /what the commands send, date_type 21, is the page's default/, 'so date_type 21 is the page\'s default window');
});

test('account-common.mjs names the /shop/business-part page as the platform and the project do - 交易分析, route title 全店成交分析 - and not by the name of another command (交易构成 is trade-breakdown\'s); no file of the family uses that name', () => {
    for (const file of ['talent-common', 'talent-list', 'talent-overview', 'talent-search', 'talent-audience', 'account-common', 'account-list', 'account-trade', 'account-trade-trend', 'live-common', 'live-review']) {
        assert.doesNotMatch(readFileSync(new URL(`../src/commands/compass/${file}.mjs`, import.meta.url), 'utf8'), /交易构成/, `${file}.mjs`);
    }
    assert.match(headerOf('account-common.mjs'), /the same bundle also holds the header of the 交易分析 \(全店成交分析\) page \(\/shop\/business-part; @65385, default bizType shop_transaction_overview_v3, the picker `compass trade` names\)/);
});

test('the talent cards\' series are described as what they are - one point per day of the 7 days ending at the window\'s last day - not as one point per window day or "the window\'s days", which is only true when the picker\'s range for 近7天 is 7 days', () => {
    const common = readFileSync(new URL('../src/commands/compass/talent-common.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(common, /one point per window day/, 'talent-common.mjs');
    assert.doesNotMatch(common, /the window's days/, 'talent-common.mjs');
    assert.match(headerOf('talent-common.mjs'), /vertical \}\] — one point per day of the 7 days ending at the window's last day \(end_date\), ascending;/, 'the header\'s card shape');
    assert.match(common, /\/\*\* The trend of a card: one point per day of the 7 days ending at the window's last day, every point named after the card\. \*\//, 'cardTrend');
    assert.match(common, /\/\*\* Checks a daily series against `days`, the 7 days ending at the window's last day \(an empty list is empty; else exactly those days, in order\)/, 'dailyPoints');
    assert.match(common, /\/\*\* The channel series of a card: the points grouped by point_name, each group those 7 days;/, 'channelSeries');
    for (const [name, mod] of [['talent-overview', talentOverview], ['talent-audience', talentAudience]]) {
        const help = flat(mod.help);
        assert.doesNotMatch(help, /one point per window day/, `${name} help`);
        assert.match(help, /trend: \[\{ label \(MM\/DD\), value \}\] \(one point per day of the 7 days ending at the window's last day\)/, `${name} help: the cards' trend`);
        assert.match(help, /the cards' daily series are the 7 days ending there/, `${name} help: the Window paragraph already said it`);
    }
});

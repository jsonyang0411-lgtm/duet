import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as aftersalesCore from '../src/commands/compass/aftersales-core.mjs';
import * as aftersalesHandling from '../src/commands/compass/aftersales-handling.mjs';
import * as aftersalesOperators from '../src/commands/compass/aftersales-operators.mjs';
import * as aftersalesProducts from '../src/commands/compass/aftersales-products.mjs';
import * as aftersalesTips from '../src/commands/compass/aftersales-tips.mjs';
import * as customerCore from '../src/commands/compass/customer-core.mjs';
import * as customerIntent from '../src/commands/compass/customer-intent.mjs';
import * as customerIntentDetail from '../src/commands/compass/customer-intent-detail.mjs';
import * as customerStaff from '../src/commands/compass/customer-staff.mjs';
import * as customerTips from '../src/commands/compass/customer-tips.mjs';
import * as logisticsBreakdown from '../src/commands/compass/logistics-breakdown.mjs';
import * as logisticsOverview from '../src/commands/compass/logistics-overview.mjs';
import * as logisticsTimeout from '../src/commands/compass/logistics-timeout.mjs';
import * as logisticsTrend from '../src/commands/compass/logistics-trend.mjs';
import { AFTERSALES_PICKER, CUSTOMER_PICKER } from '../src/commands/compass/promise-common.mjs';
import { fakeTransport, run } from './compass-analysis-harness.mjs';
import { RANGE, pathsOf } from './compass-picker-fixtures.mjs';

// The 罗盘 服务 family - 售后分析, 客服分析 and 物流 - and the window its commands send. What is pinned here is what no single command's test can say: which pages have a date picker
// (two) and which do not (the 物流 page), that the commands of one page name the one picker of their page, that nothing was borrowed from the neighbouring page, and that the modules can
// be loaded in any order. The commands' own behaviour (the configuration first and alone, the window, the note, the failures) is in compass-service.test.mjs, compass-service-detail.test.mjs,
// compass-tips.test.mjs (with compass-window-cases.mjs) and compass-logistics.test.mjs.

// The picker names and page paths of the two pages as the raw captures of 2026-09-28 show them (picker names, paths and the order of the requests only were read: aftersales.json record 70,
// customer.json record 77), spelled out here and not taken from the code under test.
const AFTER = { biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' };
const CUSTOMER = { biz: 'shop_promise_customer_analysis', path: '/shop/service/customer-analysis' };

const AFTERSALES = { aftersalesCore, aftersalesHandling, aftersalesOperators, aftersalesProducts, aftersalesTips };
const CUSTOMERS = { customerCore, customerIntent, customerIntentDetail, customerStaff, customerTips };

test('the two 体验 pages have two pickers, spelled as the captures show them, and they are not each other\'s', () => {
    assert.deepEqual(AFTERSALES_PICKER, AFTER);
    assert.deepEqual(CUSTOMER_PICKER, CUSTOMER);
    assert.notEqual(AFTERSALES_PICKER.biz, CUSTOMER_PICKER.biz);
    assert.notEqual(AFTERSALES_PICKER.path, CUSTOMER_PICKER.path);
    assert.ok(Object.isFrozen(AFTERSALES_PICKER) && Object.isFrozen(CUSTOMER_PICKER), 'one definition for the page: nobody can change it for one command');
});

test('every command of the 售后分析 page names that page\'s picker - aftersales-handling (converted with the mechanism) included - and every command of the 客服分析 page names that page\'s', () => {
    for (const [name, mod] of Object.entries(AFTERSALES)) assert.deepEqual(mod.PICKER, AFTER, name);
    for (const [name, mod] of Object.entries(CUSTOMERS)) assert.deepEqual(mod.PICKER, CUSTOMER, name);
    assert.equal(Object.keys(AFTERSALES).length + Object.keys(CUSTOMERS).length, 10, 'the ten commands of the two pages');
});

test('every converted command\'s help names the picker\'s configuration request, the note and the result fields, and says what was not verified', () => {
    for (const [name, mod] of Object.entries({ ...AFTERSALES, ...CUSTOMERS })) {
        const h = mod.help;
        assert.ok(h.includes(`GET /compass_api/config_center/data_range_v2, data_type ${mod.PICKER.biz}, path ${mod.PICKER.path}`), `${name}: the configuration request, with the picker's literal names`);
        assert.ok(h.includes(`compass date-windows --biz ${mod.PICKER.biz} --path ${mod.PICKER.path}`), `${name}: how to look at what the page reads`);
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/, name);
        assert.match(h, /latestDate/, name);
        assert.match(h, /endsYesterday/, name);
        assert.match(h, /data_range_map 23, or max_date − 29 days/, name);
        assert.match(h, /Not verified:/, `${name}: the help says what was not verified (what was seen live is pinned below, against the main window's live findings)`);
        assert.match(h, /the HTTP form \(the configuration read included\)/, name);
        assert.match(h, /found live at 02:38 on\n?2026-10-10/, `${name}: the live refusal that made the change`);
        assert.doesNotMatch(h, /the 30 days ending yesterday, Beijing time/, `${name}: the clock is no longer the rule`);
    }
});

test('the 物流 page has no date picker, so none of its commands names one or reads a date configuration: the first request of each is its own', async () => {
    const mods = { 'logistics-overview': logisticsOverview, 'logistics-breakdown': logisticsBreakdown, 'logistics-trend': logisticsTrend, 'logistics-timeout': logisticsTimeout };
    for (const [name, mod] of Object.entries(mods)) {
        assert.equal(mod.PICKER, undefined, `${name} has no picker: the captured page asked no date configuration`);
        // a stand-in that would answer a configuration if one were asked for; the commands must never ask
        const fake = fakeTransport(() => ({ st: 0, msg: '', code: 0, data: {} }), { picker: true });
        const r = await run(['compass', name], fake, { compass: { [name]: mod } });
        assert.equal(r.code, 1, 'the junk answer is refused after the one request');
        assert.deepEqual(fake.configs, [], `${name}: no date configuration was asked`);
        assert.equal(fake.order.length, 1, name);
        assert.notEqual(pathsOf(fake.order)[0], RANGE, name);
        assert.match(new URL(fake.order[0].url).pathname, /^\/shopuser\/support\//, name);
    }
});

test('the modules of the family can be the first one a process loads: no import cycle makes the order matter', () => {
    const dir = fileURLToPath(new URL('../src/commands/compass/', import.meta.url));
    const first = ['promise-common', 'tips-common', 'logistics-common', 'aftersales-core', 'aftersales-handling', 'aftersales-operators', 'aftersales-products', 'aftersales-tips',
        'customer-core', 'customer-intent', 'customer-intent-detail', 'customer-staff', 'customer-tips', 'logistics-trend', 'activity-list', 'promotion-review'];
    for (const m of first) {
        const url = pathToFileURL(`${dir}${m}.mjs`).href;
        const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)}); await import(${JSON.stringify(pathToFileURL(`${dir}picker-window.mjs`).href)});`], { encoding: 'utf8' });
        assert.equal(r.status, 0, `${m} first: ${r.stderr.slice(0, 400)}`);
    }
});

// ---- what the commands say about live verification ----------------------------------------------------------------------------------------
// The statements must match what the main window recorded on the night of 2026-10-10 (both files are kept outside the repository): the facts file compass-night-windows-facts.md - the sweep of 02:38, where the
// ten commands of the two 体验 pages answered st 100008 and logistics-trend was refused by its own answer check, and the run of aftersales-handling at 03:11 - and the live findings cpw-live-findings.md, the
// service section: at 03:48 (a clean export of this family's head, page transport, read only, default arguments) each of the ten commands of the two pages exit 0, 2 requests, 近30天 2026-09-09 … 2026-10-08
// (the platform's last day with data was 2026-10-08) and one [WINDOW_NOT_YESTERDAY] note; logistics-trend exit 0 with answerWindow 2026-10-02 … 2026-10-08 and an [ANSWER_WINDOW_DIFFERS] note for the window
// 2026-10-03 … 2026-10-09 it asked for; logistics-overview and logistics-breakdown accepted again with the clock's window ending 2026-10-09 (1 request). Nothing else was seen: no other hour or day, no page after the
// first of a list, no --product-id, no HTTP form.

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
const sourceOf = (file) => readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8');
/** The whole source of a file of src/commands/compass/ on one line (for a file whose comments sit in more than one place). */
const wholeOf = (file) => flat(sourceOf(file));
/** The comment at the top of a source file of src/commands/compass/ (everything before its first import), on one line. */
const headerOf = (file) => { const text = sourceOf(file); return flat(text.slice(0, text.indexOf('\nimport '))); };

test('the ten commands of the two 体验 pages say what was seen live - one run each, exit 0, the window the configuration gave, accepted by the platform which had refused the clock\'s at 02:38 - and what was not, in the help and in the header', () => {
    const cases = [
        // [file, module, the time of the live run (aftersales-handling is the foundation's: 03:11), a list: the default run read page 1 only]
        ['aftersales-core.mjs', aftersalesCore, '03:48', false],
        ['aftersales-handling.mjs', aftersalesHandling, '03:11', false],
        ['aftersales-operators.mjs', aftersalesOperators, '03:48', true],
        ['aftersales-products.mjs', aftersalesProducts, '03:48', true],
        ['aftersales-tips.mjs', aftersalesTips, '03:48', false],
        ['customer-core.mjs', customerCore, '03:48', false],
        ['customer-intent.mjs', customerIntent, '03:48', false],
        ['customer-intent-detail.mjs', customerIntentDetail, '03:48', true],
        ['customer-staff.mjs', customerStaff, '03:48', true],
        ['customer-tips.mjs', customerTips, '03:48', false],
    ];
    for (const [file, mod, time, list] of cases) {
        for (const [where, text] of [['help', flat(mod.help)], ['header', headerOf(file)]]) {
            const at = `${file} ${where}`;
            assert.match(text, /seen live/i, `${at}: it says what was seen live`);
            assert.match(text, new RegExp(`${time} on 2026-10-10`), `${at}: the live run is named`);
            assert.match(text, /page transport, read only/, `${at}: how it was run`);
            assert.ok(text.includes('2026-09-09 … 2026-10-08'), `${at}: the window it read`);
            assert.match(text, /exit 0/, `${at}: it answered`);
            assert.match(text, /st 100008/, `${at}: the refusal of the clock's window at 02:38`);
            assert.match(text, /accepted/, `${at}: the platform accepted the window`);
            assert.match(text, /other days/, `${at}: what was not seen`);
            assert.doesNotMatch(text, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10: test/compass-daytime-statements.test.mjs)`);
            assert.doesNotMatch(text, /offline tests only/, `${at}: it was not offline only`);
            assert.doesNotMatch(text, /no command of the 客服分析 page was run/, `${at}: a command of the 客服分析 page was run that way`);
            assert.doesNotMatch(text, /was not\)/, `${at}: no "the platform accepting the window ... was not" any more`);
            if (list) assert.match(text, /page 1 only/, `${at}: the default run of a list reads the first page`);
            if (time === '03:48') assert.match(text, /two requests|2 requests/, `${at}: the configuration and the page's request`);
        }
        assert.match(flat(mod.help), /Not verified: .*the HTTP form \(the configuration read included\)/, `${file}: the HTTP form of these commands was not seen`);
    }
});

test('aftersales-products says that the refusal of 02:38 and the live run of 03:48 were those of its product list - the --product-id form needs an id and was not run - in the help and in the header', () => {
    for (const [where, text] of [['help', flat(aftersalesProducts.help)], ['header', headerOf('aftersales-products.mjs')]]) {
        assert.match(text, /--product-id form[^]{0,300}was not (run|part of the sweep)/, `${where}: the id form was not run`);
        assert.match(text, /(seen live|SEEN LIVE)[^]{0,200}product list/i, `${where}: what was seen live was the product list`);
    }
    // the refusal of 02:38 was the run of `compass aftersales-products` with no arguments: the product list, not the reasons behind one product
    assert.match(flat(aftersalesProducts.help), /found live at 02:38 on 2026-10-10 this command's product list \(the --product-id form needs an id and was not part of the sweep\)/, 'help: the refusal was of the product list');
    assert.match(headerOf('aftersales-products.mjs'), /\(the product list; found live, read only, in the main window's sweep/, 'header: the refusal was of the product list');
    assert.match(flat(aftersalesProducts.help), /Not verified: .*--product-id/, 'help: the id form is among the things not verified');
});

test('promise-common.mjs says what was seen live - the ten commands of the two pages at 03:48 on 2026-10-10 - and not that they were offline only or that the others were not run', () => {
    const text = wholeOf('promise-common.mjs');
    assert.match(text, /SEEN LIVE[^]*03:48 on 2026-10-10/, 'the live run is named');
    assert.ok(text.includes('2026-09-09 … 2026-10-08'), 'the window it read');
    assert.match(text, /all ten[^.]*st 100008/i, 'all ten were refused at 02:38');
    assert.match(text, /NOT SEEN: other days/, 'what was not seen');
    assert.doesNotMatch(text, /other hours/, 'other hours were seen (the daytime of 2026-10-10: test/compass-daytime-statements.test.mjs)');
    assert.match(text, /--product-id/, 'the id form of aftersales-products was not run');
    assert.doesNotMatch(text, /offline tests only/);
    assert.doesNotMatch(text, /the others were not run/);
});

test('logistics-trend says what was seen live - at 03:48 on 2026-10-10 it answered exit 0 with answerWindow 2026-10-02 … 2026-10-08 for the window 2026-10-03 … 2026-10-09 it asked for - and no longer that it has not been run or that the answer is presumably something', () => {
    for (const [where, text] of [['help', flat(logisticsTrend.help)], ['header', headerOf('logistics-trend.mjs')], ['logistics-common.mjs', wholeOf('logistics-common.mjs')]]) {
        assert.match(text, /03:48 on 2026-10-10/, `${where}: the live run is named`);
        assert.ok(text.includes('2026-10-02 … 2026-10-08'), `${where}: the days it answered`);
        assert.ok(text.includes('2026-10-03 … 2026-10-09'), `${where}: the days it was asked for`);
        assert.doesNotMatch(text, /has not been run since/, where);
        assert.doesNotMatch(text, /presumably/, `${where}: it was measured`);
        assert.doesNotMatch(text, /not been run against the platform since/, where);
    }
    for (const [where, text] of [['help', flat(logisticsTrend.help)], ['header', headerOf('logistics-trend.mjs')]]) {
        assert.match(text, /exit 0/, `${where}: it answered`);
        assert.match(text, /\[ANSWER_WINDOW_DIFFERS\]/, `${where}: with its note`);
        assert.match(text, /other hours (and|or) days/, `${where}: what was not seen`);
    }
    assert.match(flat(logisticsTrend.help), /Not verified: .*the HTTP form/, 'help: the HTTP form was not seen');
});

test('logistics-overview and logistics-breakdown say that their result\'s window is the days ASKED for - the answer names no day it covers, so no days answered are reported - and that the trend, through the same gateway, answered an earlier week at 03:48 on 2026-10-10', () => {
    for (const [file, mod] of [['logistics-overview.mjs', logisticsOverview], ['logistics-breakdown.mjs', logisticsBreakdown]]) {
        for (const [where, text] of [['help', flat(mod.help)], ['header', headerOf(file)]]) {
            const at = `${file} ${where}`;
            assert.match(text, /window is the days ASKED for/, `${at}: what \`window\` is`);
            assert.match(text, /names no day it covers/, `${at}: the answer carries no days of its own`);
            assert.match(text, /dataUpdateTime/, `${at}: the one time the answer carries`);
            assert.match(text, /logistics-trend/, `${at}: the neighbour that showed it`);
            assert.ok(text.includes('2026-10-02 … 2026-10-08'), `${at}: the week the trend answered`);
            assert.ok(text.includes('2026-10-03 … 2026-10-09'), `${at}: the week it was asked for`);
            assert.match(text, /03:48 on 2026-10-10/, `${at}: when`);
            assert.match(text, /was not read/, `${at}: which days the figures cover was not read`);
        }
        assert.match(flat(mod.help), /Not verified: .*which days the figures cover/, `${file}: and it is among the things not verified`);
        assert.doesNotMatch(flat(mod.help), /derived/, `${file}: no answer window is invented`);
    }
    for (const [file, mod] of [['logistics-overview.mjs', logisticsOverview], ['logistics-breakdown.mjs', logisticsBreakdown]]) {
        const text = headerOf(file);
        assert.match(text, /no answer window is derived/, `${file}: the header says that none is derived from dataUpdateTime, and why`);
        assert.match(text, /async\/5838\.203845d4\.js @145252/, `${file}: where the page labels its window from dataUpdateTime`);
    }
});

test('tips-common.mjs describes the window of the tips request as the page\'s date picker gives it - the 30 days ending yesterday only on the capture\'s day - like the headers of the two commands that use it', () => {
    const text = headerOf('tips-common.mjs');
    assert.doesNotMatch(text, /\(the 30 days ending yesterday\)/, 'the clock rule is gone');
    assert.match(text, /date picker/, 'the window is the picker\'s');
    assert.match(text, /yesterday on the capture's day/, 'yesterday is only the capture\'s day');
    for (const file of ['aftersales-tips.mjs', 'customer-tips.mjs']) assert.match(headerOf(file), /ending the last day the platform has data for - yesterday on the capture's day/, `${file}: the wording this one follows`);
});

test('customer-tips.mjs does not call the tips card "the first data request of the page": the page asks outer_customer_data before the configuration (record 76 of customer.json) and the tips card is the first request that carries a window', () => {
    const text = headerOf('customer-tips.mjs');
    assert.doesNotMatch(text, /the first\s+data request of the page/);
    assert.match(text, /the first request of the page that carries a window/);
    // the capture (customer.json, allow-list read: method, path, query keys, picker names and dates): 76 outer_customer_data with no window in its query, 77 data_range_v2 (shop_promise_customer_analysis), 86 get_tips_and_tools
    assert.match(text, /the configuration at record 77, this card \(the first request of the page that carries a window\) at 86/, 'the records it names are the ones the capture has');
    assert.match(text, /outer_customer_data[^.;]*record 76/, 'and the earlier request that carries no window is named');
});

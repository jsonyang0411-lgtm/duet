// `sign-audit` (one landing page per signing profile, recorded and compared in one run): the per-app verdict from what `capture` reports, the page table that must cover every profile, the
// orchestration (order, what is asked of capture, the stops) and the exit codes. The browser is never touched: capture is replaced by a function returning the shape capture.run() returns.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signatureDrift } from '../src/commands/capture.mjs';
import { SIGN_PROFILES, signedBodyText, signedPath, xsCommon, xsSignature } from '../src/sign.mjs';
import * as audit from '../src/commands/sign-audit.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const PAGES = audit.loadPages();
const profiled = Object.keys(SIGN_PROFILES).filter((a) => SIGN_PROFILES[a].format !== 'unsigned');
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;

/** What capture.run() returns for a page, as far as the audit reads it. */
const captureResult = ({ apps = [], checked = 0, reproduced = checked, xys = { checked: 0, structureOk: 0 }, xsc = null, reasons = [], landing = 'https://ark.xiaohongshu.com/x', requests = 40 } = {}) => ({
    result: {
        landing: { page: landing }, requests,
        signature: {
            checked, reproduced, mismatched: [], xys: { x3NotChecked: xys.checked, ...xys },
            xsCommon: { checked: xsc?.checked ?? apps.reduce((n, a) => n + a.requests, 0), reproduced: xsc?.reproduced ?? apps.reduce((n, a) => n + a.requests, 0), apps, otherApps: [] },
            drift: reasons.length > 0, reasons,
        },
    },
    exitCode: reasons.length ? 1 : 0,
});

// ════════ which app a reason is about ════════

test('appOfReason: reasons start with the app id (also after "re-encoding a"); page-level reasons belong to no app', () => {
    const cases = [
        ['ads-cf app version is 1.210.1, the profile has 1.208.0', 'ads-cf'],
        ['re-encoding a ads-cf X-S-Common from its own fields gives a different header (POST ark.xiaohongshu.com/api/edith/ad/x)', 'ads-cf'],
        ['ark-app-item sign version is 4.1.6, the profile has 4.1.5-2', 'ark-app-item'],
        ['itemark XYS X-s: version 4.4.5 (profile 4.4.4) (POST ark.xiaohongshu.com/api/edith/product/x)', 'itemark'],
        ['ark-app-circle X-S-Common keys are s0,s1,x0', 'ark-app-circle'],
        ['promotionark business request now carries an X-S-Common, the profile sends none (GET ark.xiaohongshu.com/api/edith/x)', 'promotionark'],
        ['ark x11 is normal, the profile has lite', 'ark'],
        ['this tool reproduced 3 of 5 captured md5-format X-s headers', null],
        ['an X-S-Common could not be decoded (GET ark.xiaohongshu.com/api/edith/x)', null],
    ];
    for (const [reason, app] of cases) assert.equal(audit.appOfReason(reason), app, reason);
    assert.notEqual(audit.appOfReason('ark app version is 1.337.195, the profile has 1.337.192'), 'ark-app-item', '"ark" is not "ark-app-item"');
});

// ════════ the verdict of one app ════════

test('judgeApp: in step → ok, with the version the profile has; the numbers are the page\'s', () => {
    const v = SIGN_PROFILES['ads-cf'].appVersion;
    const r = audit.judgeApp({ app: 'ads-cf', page: '/app-ad/ad/new-customer-trial/create', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 62 }], checked: 77, landing: 'https://ark.xiaohongshu.com/app-ad/ad/new-customer-trial/create' }).result });
    assert.deepEqual([r.status, r.covered, r.drift, r.versionSeen, r.profileVersion, r.hint], ['ok', true, undefined, v, v, null]);
    assert.deepEqual([r.md5, r.xsCommon, r.appRequests, r.redirected], [{ checked: 77, reproduced: 77 }, { checked: 62, reproduced: 62 }, 62, false]);
});

test('judgeApp: only the version moved (every X-S-Common is "different" but the md5 X-s and the XYS payloads reproduce in full) → drift with the value to set', () => {
    const reasons = ['ads-cf app version is 1.210.1, the profile has 1.208.0', 're-encoding a ads-cf X-S-Common from its own fields gives a different header (POST ark.xiaohongshu.com/api/edith/ad/x)'];
    const r = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 62 }], checked: 77, xsc: { checked: 62, reproduced: 27 }, reasons }).result });
    assert.deepEqual([r.status, r.versionSeen, r.algorithmIntact, r.reasonCount], ['drift', '1.210.1', true, 2]);
    assert.match(r.hint, /^version only: set appVersion '1\.210\.1' for 'ads-cf' in SIGN_PROFILES/);
});

test('judgeApp: an X-s that no longer reproduces, or an XYS payload that changed shape, is the algorithm — the hint says to reverse-engineer, not to edit the profile', () => {
    const v = ['ads-cf app version is 1.210.1, the profile has 1.208.0'];
    const md5 = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 5 }], checked: 10, reproduced: 7, reasons: ['this tool reproduced 7 of 10 captured md5-format X-s headers', ...v] }).result });
    assert.deepEqual([md5.status, md5.algorithmIntact], ['drift', false]);
    assert.match(md5.hint, /signing itself changed/);
    const xys = audit.judgeApp({ app: 'itemark', page: '/p', captured: captureResult({ apps: [{ appId: 'itemark', requests: 5 }], xys: { checked: 6, structureOk: 5 }, reasons: ['itemark XYS X-s: x5 is not md5(path + body) (POST ark.xiaohongshu.com/api/edith/product/x)'] }).result });
    assert.deepEqual([xys.status, xys.algorithmIntact], ['drift', false]);
    assert.match(xys.hint, /reverse-engineer it again/);
});

test('judgeApp: a constant other than the app version (sign version, mode) is drift whose hint asks for a look at the launcher, not a one-line edit', () => {
    const r = audit.judgeApp({ app: 'ark-app-item', page: '/p', captured: captureResult({ apps: [{ appId: 'ark-app-item', requests: 9 }], checked: 9, reasons: ['ark-app-item sign version is 4.2.0, the profile has 4.1.5-2'] }).result });
    assert.deepEqual([r.status, r.algorithmIntact], ['drift', true]);
    assert.match(r.hint, /constant other than the app version/);
});

test('judgeApp: an app whose own requests were not seen is "not covered", never a pass — even when nothing drifted; an app that sends no X-S-Common is seen through its md5 X-s', () => {
    const none = audit.judgeApp({ app: 'noteark', page: '/app-note/hot-word/v2', captured: captureResult({ apps: [], checked: 4 }).result });
    assert.deepEqual([none.status, none.covered], ['not-covered', false]);
    assert.match(none.hint, /none of noteark's own requests were seen/);
    const other = audit.judgeApp({ app: 'noteark', page: '/p', captured: captureResult({ apps: [{ appId: 'systemark', requests: 8 }], checked: 4 }).result });
    assert.equal(other.status, 'not-covered', 'another app\'s requests on the page do not cover this one');
    assert.equal(SIGN_PROFILES.promotionark.common, false);
    const promo = audit.judgeApp({ app: 'promotionark', page: '/app-promotion/coupon/index', captured: captureResult({ apps: [], checked: 19 }).result });
    assert.deepEqual([promo.status, promo.covered], ['ok', true]);
    const promoNone = audit.judgeApp({ app: 'promotionark', page: '/p', captured: captureResult({ apps: [], checked: 0 }).result });
    assert.equal(promoNone.status, 'not-covered');
});

test('judgeApp: another app\'s drift on the same page is listed apart and is not charged to the audited app', () => {
    const reasons = ['ark app version is 1.337.195, the profile has 1.337.192', 're-encoding a ark X-S-Common from its own fields gives a different header (GET ark.xiaohongshu.com/ark/api/v1/x)'];
    const r = audit.judgeApp({ app: 'ark-app-item', page: '/p', captured: captureResult({ apps: [{ appId: 'ark-app-item', requests: 9 }], checked: 12, reasons }).result });
    assert.deepEqual([r.status, r.reasonCount, r.otherAppsDrift.length], ['ok', 0, 2]);
    const own = audit.judgeApp({ app: 'ark', page: '/p', captured: captureResult({ apps: [{ appId: 'ark', requests: 8 }], checked: 12, reasons }).result });
    assert.deepEqual([own.status, own.versionSeen], ['drift', '1.337.195']);
});

test('judgeApp: a page that redirected is said so; a page that could not be recorded and an unknown app are errors', () => {
    const r = audit.judgeApp({ app: 'ads-cf', page: '/app-ad/ad/tools', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 3 }], checked: 3, landing: 'https://ark.xiaohongshu.com/app-ad/ad/new-customer-trial/create' }).result });
    assert.deepEqual([r.redirected, r.landed, r.status], [true, '/app-ad/ad/new-customer-trial/create', 'ok']);
    assert.equal(audit.judgeApp({ app: 'ads-cf', page: '/p', captured: null }).status, 'error');
    assert.equal(audit.judgeApp({ app: 'ads-cf', page: '/p', captured: { requests: 0 } }).status, 'error');
    assert.equal(audit.judgeApp({ app: 'nope', page: '/p', captured: captureResult().result }).status, 'unknown-app');
});

// ════════ capture's own output goes through the verdict ════════

test('end to end: requests signed with the profile are ok; the same page after a release (a newer app version in X-S-Common) is a version-only drift naming the new version', () => {
    const profile = SIGN_PROFILES['ads-cf'];
    const url = 'https://ark.xiaohongshu.com/api/edith/ad/r2/suggest';
    const postData = '{"liveUserId":"","spuIds":[],"marketingTarget":3,"optimizeTarget":83}';
    const t = '1790580560505';
    const build = (p) => ({
        method: 'POST', url, type: 'XHR', postData,
        headers: { 'X-t': t, 'X-s': xsSignature({ t, path: signedPath(url), bodyText: signedBodyText(postData, 'json') }), 'X-S-Common': xsCommon({ profile: p, platform: 'Mac OS', a1: 'a', b1: 'b', signCount: 1 }) },
    });
    const now = signatureDrift([build(profile)]);
    const ok = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: { landing: { page: 'https://ark.xiaohongshu.com/p' }, requests: 1, signature: now } });
    assert.deepEqual([ok.status, ok.covered, ok.xsCommon], ['ok', true, { checked: 1, reproduced: 1 }]);
    const released = signatureDrift([build({ ...profile, appVersion: '99.88.77' })]);
    const drift = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: { landing: { page: 'https://ark.xiaohongshu.com/p' }, requests: 1, signature: released } });
    assert.deepEqual([drift.status, drift.versionSeen, drift.algorithmIntact], ['drift', '99.88.77', true]);
    assert.match(drift.hint, /set appVersion '99\.88\.77' for 'ads-cf'/);
});

// ════════ the page table ════════

test('the page table has a landing page for every signing profile and nothing else (a new profile cannot be added without one)', () => {
    assert.deepEqual(Object.keys(PAGES).sort(), [...profiled].sort());
    for (const [app, page] of Object.entries(PAGES)) assert.match(page, /^\/[\w\-./]+$/, `${app}: ${page} is a path on the site`);
    assert.equal(new Set(Object.values(PAGES)).size >= profiled.length - 2, true, 'a page is not reused for many apps');
});

// ════════ the orchestration ════════

/** A capture that answers per URL, and remembers what it was asked. */
function fakeCapture(table, { sleepCalls = [] } = {}) {
    const asked = [];
    const record = async (opts) => {
        asked.push(opts);
        const hit = table[opts.url];
        if (hit instanceof Error) throw hit;
        return hit ?? captureResult({ apps: [] });
    };
    return { record, asked, sleep: async (ms) => { sleepCalls.push(ms); } };
}
const okFor = (app, n = 10) => captureResult({ apps: [{ appId: app, requests: n }], checked: n });

test('auditApps: one capture per app in order, asked for the page and the seconds as text; a short pause between pages; results in the same order', async () => {
    const apps = ['ads-cf', 'itemark', 'noteark'];
    const sleeps = [];
    const cap = fakeCapture({ [PAGES['ads-cf']]: okFor('ads-cf'), [PAGES.itemark]: okFor('itemark'), [PAGES.noteark]: okFor('noteark') }, { sleepCalls: sleeps });
    const { results, stopped } = await audit.auditApps({ apps, pages: PAGES, seconds: 7, ctx: { note() {} }, opts: { 'no-open': true }, deps: { capture: cap.record, sleep: cap.sleep } });
    assert.equal(stopped, null);
    assert.deepEqual(results.map((r) => [r.app, r.status]), [['ads-cf', 'ok'], ['itemark', 'ok'], ['noteark', 'ok']]);
    assert.deepEqual(cap.asked.map((a) => [a.url, a.seconds, a['no-open']]), apps.map((a) => [PAGES[a], '7', true]));
    assert.deepEqual(sleeps, [1000, 1000]);
});

test('auditApps: a login page stops the run (the remaining pages would only show the wall); so does a captcha page; one page failing does not stop the others', async () => {
    const login = fakeCapture({ [PAGES.itemark]: { result: { landing: { page: 'https://ark.xiaohongshu.com/login', onLoginPage: true }, requests: 3, signature: null }, exitCode: 77 } });
    const a = await audit.auditApps({ apps: ['itemark', 'noteark'], pages: PAGES, seconds: 5, ctx: { note() {} }, deps: { capture: login.record, sleep: login.sleep } });
    assert.deepEqual([a.results.length, a.stopped], [1, { app: 'itemark', code: 'NOT_LOGGED_IN', exitCode: 77 }]);
    assert.equal(login.asked.length, 1);
    const captcha = fakeCapture({ [PAGES.itemark]: { result: { landing: { page: 'https://ark.xiaohongshu.com/x', onCaptchaPage: true }, requests: 0, signature: null }, exitCode: 1 } });
    const b = await audit.auditApps({ apps: ['itemark', 'noteark'], pages: PAGES, seconds: 5, ctx: { note() {} }, deps: { capture: captcha.record, sleep: captcha.sleep } });
    assert.deepEqual([b.results.length, b.stopped.code], [1, 'RISK_CONTROL']);
    const boom = fakeCapture({ [PAGES.itemark]: new Error('the tab crashed'), [PAGES.noteark]: okFor('noteark') });
    const c = await audit.auditApps({ apps: ['itemark', 'noteark'], pages: PAGES, seconds: 5, ctx: { note() {} }, deps: { capture: boom.record, sleep: boom.sleep } });
    assert.deepEqual(c.results.map((r) => [r.app, r.status]), [['itemark', 'error'], ['noteark', 'ok']]);
    assert.equal(c.stopped, null);
    assert.match(c.results[0].reasons[0], /tab crashed/);
});

test('auditApps: an app without a page in the table is reported "no-page", not skipped silently', async () => {
    const cap = fakeCapture({});
    const { results } = await audit.auditApps({ apps: ['noteark'], pages: {}, seconds: 5, ctx: { note() {} }, deps: { capture: cap.record, sleep: cap.sleep } });
    assert.deepEqual([results[0].status, cap.asked.length], ['no-page', 0]);
});

// ════════ the command ════════

const ctxOf = () => { const notes = []; return { ctx: { note: (m) => notes.push(m) }, notes }; };

test('run: every app ok → exit 0; one drifted → exit 1 with a [SIGNATURE_DRIFT] line naming the fix; one not covered → exit 1; a login page → 77', async () => {
    const all = Object.fromEntries(profiled.map((a) => [PAGES[a], okFor(a)]));
    const deps = (table) => { const c = fakeCapture({ ...all, ...table }); return { capture: c.record, sleep: c.sleep, pages: PAGES }; };
    const good = ctxOf();
    const g = await audit.run({ seconds: '5' }, good.ctx, deps({}));
    assert.deepEqual([g.exitCode, g.result.summary], [0, { apps: profiled.length, ok: profiled.length, drift: 0, notCovered: 0, errors: 0 }]);
    const reasons = ['itemark app version is 4.0.99, the profile has 4.0.57'];
    const bad = ctxOf();
    const d = await audit.run({ seconds: '5', app: ['itemark', 'noteark'] }, bad.ctx, deps({ [PAGES.itemark]: captureResult({ apps: [{ appId: 'itemark', requests: 12 }], checked: 12, reasons }) }));
    assert.deepEqual([d.exitCode, d.result.summary.drift, d.result.results[0].versionSeen], [1, 1, '4.0.99']);
    assert.ok(bad.notes.some((n) => /\[SIGNATURE_DRIFT\] itemark: version only: set appVersion '4\.0\.99'/.test(n)));
    const nc = await audit.run({ seconds: '5', app: ['noteark'] }, ctxOf().ctx, deps({ [PAGES.noteark]: captureResult({ apps: [], checked: 3 }) }));
    assert.deepEqual([nc.exitCode, nc.result.summary.notCovered], [1, 1]);
    const login = await audit.run({ seconds: '5', app: ['itemark', 'noteark'] }, ctxOf().ctx, deps({ [PAGES.itemark]: { result: { landing: { page: 'https://ark.xiaohongshu.com/login' }, requests: 1, signature: null }, exitCode: 77 } }));
    assert.deepEqual([login.exitCode, login.result.stopped.code, login.result.results.length], [77, 'NOT_LOGGED_IN', 1]);
});

test('run: --app takes ids (repeated or comma-separated) that have a profile; an unknown id is a usage error before anything is recorded; --list answers without recording', async () => {
    const c = fakeCapture({});
    await assert.rejects(() => audit.run({ app: ['nope'] }, ctxOf().ctx, { capture: c.record, pages: PAGES }), usage);
    assert.equal(c.asked.length, 0);
    const some = await audit.run({ app: ['itemark,noteark', 'ads-cf'], seconds: '5' }, ctxOf().ctx, { capture: fakeCapture({}).record, sleep: async () => {}, pages: PAGES });
    assert.deepEqual(some.result.results.map((r) => r.app), ['itemark', 'noteark', 'ads-cf']);
    const list = await audit.run({ list: true }, ctxOf().ctx, { capture: c.record, pages: PAGES });
    assert.deepEqual([list.exitCode, list.result.pages.length, c.asked.length], [0, profiled.length, 0]);
    assert.deepEqual(list.result.pages.find((p) => p.app === 'itemark'), { app: 'itemark', label: '商品', version: SIGN_PROFILES.itemark.appVersion, page: PAGES.itemark });
    await assert.rejects(() => audit.run({ seconds: '0', app: ['itemark'] }, ctxOf().ctx, { capture: c.record, pages: PAGES }), usage);
});

test('through the CLI: --list needs no browser; an unknown app exits 2 without touching the browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const list = await cli(['sign-audit', '--list'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(list.code, 0);
        assert.equal(JSON.parse(list.stdout).pages.length, profiled.length);
        const bad = await cli(['sign-audit', '--app', 'nope'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(bad.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  sign-audit /);
        assert.match((await cli(['sign-audit', '--help'], {})).stdout, /compare every signing profile/);
    } finally { await chrome.close(); }
});

// ════════ edges found by the mutation check ════════

test('judgeApp: a reason no app owns is the page\'s and is charged to the audited app; another app\'s are listed apart (at most 3) and the app\'s own are cut at 6 with their count kept', () => {
    const own = Array.from({ length: 8 }, (_, i) => `ads-cf app version is 1.2${i}.0, the profile has 1.208.0`);
    const other = Array.from({ length: 5 }, (_, i) => `itemark app version is 4.0.${i}, the profile has 4.0.57`);
    const r = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 5 }], checked: 5, reasons: ['this tool reproduced 5 of 5 captured md5-format X-s headers', ...own, ...other] }).result });
    assert.deepEqual([r.reasonCount, r.reasons.length, r.otherAppsDrift.length], [9, 6, 3]);
    assert.equal(r.reasons[0], 'this tool reproduced 5 of 5 captured md5-format X-s headers', 'the page-level reason is the audited app\'s');
    assert.ok(r.otherAppsDrift.every((x) => x.startsWith('itemark ')));
    const onlyPage = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 5 }], checked: 5, reasons: ['an X-S-Common could not be decoded (GET ark.xiaohongshu.com/api/edith/x)'] }).result });
    assert.deepEqual([onlyPage.status, onlyPage.reasonCount, onlyPage.otherAppsDrift], ['drift', 1, []]);
});

test('judgeApp: version-only needs the algorithm intact — reasons that all look like a version change do not make it one when an X-s stopped reproducing', () => {
    const reasons = ['ads-cf app version is 1.210.1, the profile has 1.208.0'];
    const r = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 5 }], checked: 10, reproduced: 9, reasons }).result });
    assert.deepEqual([r.status, r.algorithmIntact], ['drift', false]);
    assert.match(r.hint, /signing itself changed/);
    assert.doesNotMatch(r.hint, /^version only/);
    const ok = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: captureResult({ apps: [{ appId: 'ads-cf', requests: 5 }], checked: 5 }).result });
    assert.deepEqual([ok.status, ok.hint], ['ok', null]);
});

test('judgeApp: an app that sends no X-S-Common is covered by one md5 X-s and by no fewer; landing nowhere is not a redirect', () => {
    const one = audit.judgeApp({ app: 'promotionark', page: '/app-promotion/coupon/index', captured: captureResult({ apps: [], checked: 1, landing: 'https://ark.xiaohongshu.com/app-promotion/coupon/index' }).result });
    assert.deepEqual([one.status, one.covered, one.redirected], ['ok', true, false]);
    const none = audit.judgeApp({ app: 'promotionark', page: '/app-promotion/coupon/index', captured: captureResult({ apps: [], checked: 0, landing: 'https://ark.xiaohongshu.com/app-promotion/coupon/index' }).result });
    assert.deepEqual([none.status, none.covered], ['not-covered', false]);
    const nowhere = audit.judgeApp({ app: 'ads-cf', page: '/p', captured: { landing: {}, requests: 3, signature: captureResult({ apps: [{ appId: 'ads-cf', requests: 1 }], checked: 1 }).result.signature } });
    assert.deepEqual([nowhere.landed, nowhere.redirected], ['', false]);
});

test('auditApps: a thrown login or risk-control error stops the run with its code and exit code; any other thrown error is one page\'s failure, cut at 200 characters', async () => {
    const stop = async (err, expect) => {
        const c = fakeCapture({ [PAGES.itemark]: err });
        const a = await audit.auditApps({ apps: ['itemark', 'noteark'], pages: PAGES, seconds: 5, ctx: { note() {} }, deps: { capture: c.record, sleep: c.sleep } });
        assert.deepEqual([a.results.length, a.results[0].status, a.stopped], [1, 'error', expect]);
        assert.equal(c.asked.length, 1, 'nothing is recorded after the stop');
    };
    const login = Object.assign(new Error('[NOT_LOGGED_IN] login page'), { code: 'NOT_LOGGED_IN', exitCode: 77 });
    await stop(login, { app: 'itemark', code: 'NOT_LOGGED_IN', exitCode: 77 });
    const risk = Object.assign(new Error('[RISK_CONTROL] captcha'), { code: 'RISK_CONTROL', exitCode: 1 });
    await stop(risk, { app: 'itemark', code: 'RISK_CONTROL', exitCode: 1 });
    const long = fakeCapture({ [PAGES.itemark]: new Error('x'.repeat(500)), [PAGES.noteark]: okFor('noteark') });
    const b = await audit.auditApps({ apps: ['itemark', 'noteark'], pages: PAGES, seconds: 5, ctx: { note() {} }, deps: { capture: long.record, sleep: long.sleep } });
    assert.deepEqual([b.results[0].reasons[0].length, b.stopped, b.results[1].status], [200, null, 'ok']);
    const cap = fakeCapture({ [PAGES.itemark]: { result: { landing: { page: 'https://ark.xiaohongshu.com/x', onCaptchaPage: true }, requests: 0, signature: null }, exitCode: 1 } });
    const c = await audit.auditApps({ apps: ['itemark'], pages: PAGES, seconds: 5, ctx: { note() {} }, deps: { capture: cap.record, sleep: cap.sleep } });
    assert.deepEqual(c.stopped, { app: 'itemark', code: 'RISK_CONTROL', exitCode: 1 });
});

test('summarize counts an error, a missing page and an unknown app all as errors; run asks capture for 10 seconds by default', async () => {
    assert.deepEqual(audit.summarize([{ status: 'ok' }, { status: 'drift' }, { status: 'not-covered' }, { status: 'error' }, { status: 'no-page' }, { status: 'unknown-app' }]),
        { apps: 6, ok: 1, drift: 1, notCovered: 1, errors: 3 });
    const c = fakeCapture({});
    await audit.run({ app: ['noteark'] }, ctxOf().ctx, { capture: c.record, sleep: async () => {}, pages: PAGES });
    assert.equal(c.asked[0].seconds, '10');
});

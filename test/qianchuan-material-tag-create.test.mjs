import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as tagCreate from '../src/commands/qianchuan/material-tag-create.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';
import { assertSigned } from './qianchuan-material-helpers.mjs';

// The write `qianchuan material-tag-create` (registration-ready; a preview unless --execute) against a fake 素材标签 library behind the real page transport, and
// its request FIDELITY check: { tagName } + aavid to POST /ad/api/tool/v1/tag-library/create-material-tags (标签管理 page, index~19 @17956).
// The platform's answers use only what that code reads (status_code, data.existed). Every name and number here is made up.

const NAME = 'material-tag-create';
const LIST = '/ad/api/tool/v1/tag-library/get-material-tags';
const CREATE = '/ad/api/tool/v1/tag-library/create-material-tags';
const tag = (n) => ({ tagId: `${9000 + n}`, tagName: `测试标签${n}` });

/**
 * The fake library. `state.tags` are the tags; `state.write` decides what a create does:
 *   'ok' creates it, answers existed false            'exists' answers existed true (somebody else made it), creates nothing
 *   'refuse' answers a business refusal               'lost' creates it, then the connection drops     'empty' creates it, answers an empty 200
 *   'ignored' answers ok and creates nothing          'wall' answers 429     'login' answers the login words
 *   'noexisted' creates it, answers no `existed`      'weird' creates it, answers existed "no"          'stranger' none — (see 'exists')
 *   'neighbour' answers ok and creates a tag whose name is the asked one plus "X" (never the asked one)
 * This file's fake is its own (the tag list is not read through the lagging listings of qianchuan-material-helpers.mjs), so the lag is modelled here, the way that fake does it:
 *   'lag' creates it, but the list shows it only from the SECOND read after the write      'slowlag' the same from the TENTH read after (longer than the four reads the waits allow)
 *   'lostlag' is 'lag' whose answer is lost (the connection drops)      'existslag' answers existed true (somebody else made it just now) and the list shows it from the second read after
 *   'lostslow' is 'slowlag' whose answer is lost
 * One answer of each kind for a create that the list never shows (it holds no such tag at any read; 'ignored' above is the clean one):
 *   'lostnever' loses the answer (the connection drops)       'emptynever' answers an empty 200       'weirdnever' answers existed "no"       'existsghost' answers existed true
 */
function platform(state) {
    // a create the list shows late: `state.pendingApply` runs on the read after `state.lagReads` more reads (each read of the list is one request: keep the library under one page)
    const tick = () => {
        if (!state.pendingApply) return;
        if (state.lagReads > 0) state.lagReads -= 1;
        else { state.pendingApply(); state.pendingApply = null; }
    };
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === LIST) {
            tick();
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            state.listReads.push({ page, size, query: Object.fromEntries(url.searchParams) });
            if (state.listBroken) { const broken = state.listBroken(page, size); if (broken !== undefined) return broken; }
            const rows = state.tags;
            return { status_code: 0, message: 'success', data: { tags: rows.slice((page - 1) * size, page * size), total: String(state.reportedTotal ?? rows.length) } };
        }
        if (p === CREATE) {
            state.bodies.push(body);
            const mode = state.write;
            if (mode === 'neighbour') { state.tags.push({ tagId: '9998', tagName: `${body.tagName}X` }); return { status_code: 0, message: 'success', data: { existed: false } }; }
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `标签不合法 ${state.shop ?? SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (mode === 'exists') { state.tags.push({ tagId: '9999', tagName: body.tagName }); return { status_code: 0, message: 'success', data: { existed: true } }; }
            if (['lag', 'slowlag', 'lostlag', 'existslag', 'lostslow'].includes(mode)) {
                const tagName = body.tagName;
                state.pendingApply = () => { state.tags.push({ tagId: String(9100 + state.tags.length), tagName }); };
                state.lagReads = mode === 'slowlag' || mode === 'lostslow' ? 9 : 1;
                if (mode === 'lostlag' || mode === 'lostslow') throw lostConnection();
                return { status_code: 0, message: 'success', data: { existed: mode === 'existslag' } };
            }
            if (mode === 'lostnever') throw lostConnection();
            if (mode === 'emptynever') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'weirdnever') return { status_code: 0, message: 'success', data: { existed: 'no' } };
            if (mode === 'existsghost') return { status_code: 0, message: 'success', data: { existed: true } };
            if (!['ignored'].includes(mode)) state.tags.push({ tagId: String(9100 + state.tags.length), tagName: body.tagName });
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'noexisted') return { status_code: 0, message: 'success', data: {} };
            if (mode === 'weird') return { status_code: 0, message: 'success', data: { existed: 'no' } };
            return { status_code: 0, message: 'success', data: { existed: false } };
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

const fresh = (write = 'ok', extra = {}) => ({ tags: [tag(1), tag(2)], write, bodies: [], listReads: [], pendingApply: null, lagReads: 0, ...extra });

async function go(argv, state, { env = {}, context, expectMade = 1, tabs } = {}) {
    const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(tabs === undefined ? {} : { tabs }) });
    const r = await runCommand(argv, tagCreate, NAME, factory, { env });
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}
const item = (r, id = '测试新标签') => r.json().items.find((it) => it.targetId === id);
const writes = (r) => r.factory.sent.filter((s) => s.method === 'POST');
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
const NEW = '测试新标签';

test('a preview reads the library and writes nothing: absent now, present when it runs, the request that would be sent', async () => {
    const r = await go(['--name', NEW], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST}`]);
    assert.deepEqual(writes(r), []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['absent', 'present', 'PREVIEW']);
    assert.deepEqual(res.library, { total: 2, returned: 2, complete: true, pages: 1 });
    assert.equal(res.readBack, undefined, 'a preview reads nothing back');
    assert.deepEqual(r.waits, []);
    assert.deepEqual(res.request, { method: 'POST', path: CREATE, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { tagName: NEW, aavid: '<digits>' } });
    assert.deepEqual(r.state.listReads[0].query, { page: '1', pageSize: '100', orderBy: '2', aavid: AAVID, gfversion: GFVERSION }, 'the library is read with the page\'s own request');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('THE REQUEST FIDELITY and a real create with the identity check first: identity, library, ONE write, read-back — VERIFIED_SUCCESS; there is no way back (restore is empty on purpose)', async () => {
    const r = await go(['--name', NEW, '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    const [w] = writes(r);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/v1/tag-library/create-material-tags');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    assert.equal(w.body, JSON.stringify({ tagName: NEW, aavid: AAVID }), '(0,v.U8)({tagName:N.value}) then aavid, from the tk helper');
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['tagName', 'aavid']);
    assert.deepEqual(r.state.tags.map((x) => x.tagName), ['测试标签1', '测试标签2', NEW]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'present');
    assert.deepEqual(res.restore, [], 'a create cannot be undone by this tool');
    assert.match(res.notes.join(), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.waits, [], 'the tag showed at the first read-back: no wait');
    assert.equal(res.readBack, undefined, 'a run that needed one read says nothing about reads');
    noSecrets(r);
});

test('a tag that is already in the library needs no request (NO_CHANGE_NEEDED) — executed or not; the library is read to its end, page by page', async () => {
    const r = await go(['--name', '测试标签2', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, '测试标签2').outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(r), []);
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().readBack, undefined, 'nothing was written, so nothing was read back');
    assert.deepEqual(r.waits, []);
    const many = Array.from({ length: 230 }, (_, i) => ({ tagId: String(7000 + i), tagName: `测试多${i}` }));
    const paged = await go(['--name', NEW], fresh('ok', { tags: many }));
    assert.deepEqual(paged.state.listReads.map((x) => x.page), [1, 2, 3], '100 a page until the platform\'s total is reached');
    assert.deepEqual(paged.json().library, { total: 230, returned: 230, complete: true, pages: 3 });
});

test('the page disables 「新建标签」 at 500 tags: a target is not sent when the library already holds that many; one already in it is unaffected', async () => {
    const full = Array.from({ length: 500 }, (_, i) => ({ tagId: String(7000 + i), tagName: `测试满${i}` }));
    const r = await go(['--name', NEW, '--execute'], fresh('ok', { tags: full }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /blocked \(the library holds 500 tags; the page disables 「新建标签」 at 500\); nothing was sent for it/);
    assert.deepEqual(writes(r), []);
    const preview = await go(['--name', NEW], fresh('ok', { tags: full }));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().request, undefined, 'nothing would be sent');
    const present = await go(['--name', '测试满7', '--execute'], fresh('ok', { tags: full }));
    assert.equal(present.code, 0, present.err);
    assert.equal(item(present, '测试满7').outcome, 'NO_CHANGE_NEEDED');
    const almost = await go(['--name', NEW, '--execute'], fresh('ok', { tags: full.slice(0, 499) }));
    assert.equal(almost.code, 0, almost.err);
    assert.equal(item(almost).outcome, 'VERIFIED_SUCCESS');
});

test('a library that was not read to its end cannot say the tag is absent: blocked with the reason, nothing sent', async () => {
    const state = fresh('ok', { tags: Array.from({ length: 120 }, (_, i) => ({ tagId: String(7000 + i), tagName: `测试长${i}` })), reportedTotal: 5000 });
    const r = await go(['--name', NEW, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /blocked \(the library was not read to its end \(120 of 5000 tags, 3 page\(s\) read\), so the tag may already exist\); nothing was sent for it/);
    assert.deepEqual(writes(r), []);
    assert.equal(state.listReads.length, 3, 'page 1 had 100, page 2 had 20, page 3 came back empty while the total said more: the read ends there');
});

test('the name rules the page checks are checked here: not empty, at most 10 (by string length, as the page counts), no emoji — in the page\'s order', async () => {
    const ten = await go(['--name', '测'.repeat(10)], fresh());
    assert.equal(ten.code, 0, ten.err);
    const eleven = await go(['--name', '测'.repeat(11)], fresh(), { expectMade: 0 });
    assert.equal(eleven.code, 2);
    assert.match(eleven.err, /the tag name is 11 characters long \(counted by string length, as the page counts\); the page refuses more than 10/);
    // six astral characters are twelve UTF-16 units: the page's `e.length > 10` refuses them
    const astral = await go(['--name', '𠀀'.repeat(6)], fresh(), { expectMade: 0 });
    assert.equal(astral.code, 2);
    assert.match(astral.err, /12 characters long/);
    // the page checks empty, then length, then emoji: a name that is too long AND has an emoji is refused for its length first
    const both = await go(['--name', `${'测'.repeat(11)}😀`], fresh(), { expectMade: 0 });
    assert.equal(both.code, 2);
    assert.match(both.err, /characters long/);
    assert.doesNotMatch(both.err, /emoji/);
});

// The page's own emoji test (the 标签管理 name validator, index~101 module 69939: `new RegExp(emoji-regex()).test(name)`, the regexp being
// module 72820 of index~86). These verdicts are THE PAGE'S: each was taken by running that regexp itself over the string (scratch,
// 2026-09-29), and the rule under test was compared with it over every code point alone, with U+FE0F, with a skin tone, as a keycap
// and in ZWJ sequences, and over 400000 random strings of emoji-related code points — the only difference was the emoji that
// Unicode added after the page's data (the page allows those; this command refuses them). Names use \u escapes where invisible.
const PAGE_VERDICTS = [
    // no emoji: text, ASCII, symbols that are text unless U+FE0F makes them emoji, joiners and selectors on their own
    ['测试标签', false], ['ABC-123', false], ['1', false], ['#', false], ['1\u20E3', false], ['❤', false], ['☀', false], ['♥', false], ['✔', false], ['™', false], ['©', false],
    ['®', false], ['★', false], ['①', false], ['Ⅳ', false], ['㊗', false], ['☎', false], ['⚠', false], ['✂', false], ['↔', false], ['▶', false], ['‼', false], ['〰', false],
    ['é', false], ['ｱｲｳ', false], ['테스트', false], ['مرحبا', false], ['测试\u200D标', false], ['测试\uFE0F', false], ['测试\uFE0E', false], ['\u200D', false], ['\uFE0F', false],
    // emoji: emoji-presentation characters, flags (even one regional indicator), modifier bases, keycaps, ZWJ sequences
    ['测试😀', true], ['😀', true], ['👍\u{1F3FD}', true], ['🇨🇳', true], ['🇦', true], ['⭐', true], ['⏰', true], ['🈚', true], ['✌', true], ['☝', true],
    ['1\uFE0F\u20E3', true], ['*\uFE0F\u20E3', true], ['👨\u200D👩\u200D👧', true], ['🏳\uFE0F\u200D🌈', true],
    // a text symbol made an emoji by U+FE0F (the digit and # forms included: the page's regexp matches them)
    ['❤\uFE0F', true], ['☀\uFE0F', true], ['♥\uFE0F', true], ['✔\uFE0F', true], ['™\uFE0F', true], ['©\uFE0F', true], ['⚠\uFE0F', true], ['↔\uFE0F', true], ['▶\uFE0F', true],
    ['‼\uFE0F', true], ['〰\uFE0F', true], ['#\uFE0F', true],
];

test('the emoji rule of the page, as the page applies it: an emoji-presentation character, a flag, a keycap, a ZWJ sequence or a text symbol made an emoji by U+FE0F is refused; the same symbols as plain text are not', () => {
    assert.equal(typeof tagCreate.hasEmoji, 'function');
    for (const [name, refused] of PAGE_VERDICTS) assert.equal(tagCreate.hasEmoji(name), refused, `${JSON.stringify(name)} (${[...name].map((c) => c.codePointAt(0).toString(16)).join('+')})`);
});

test('a name with an emoji is a usage error before anything is made, like the page\'s own refusal — nothing is sent, the library is not even read; symbols the page does not refuse go through unchanged', async () => {
    for (const name of ['测试😀', '🇨🇳', '1\uFE0F\u20E3', '❤\uFE0F', '👨\u200D👩\u200D👧']) {
        for (const argv of [['--name', name], ['--name', name, '--execute']]) {
            const r = await go(argv, fresh(), { expectMade: 0 });
            assert.equal(r.code, 2, `${JSON.stringify(name)} → ${r.err}`);
            assert.match(r.err, /the tag name contains an emoji, which the page refuses \(禁止输入emoji表情\)/);
            assert.deepEqual(r.factory.sent, [], 'nothing was sent');
        }
    }
    for (const name of ['测试™', '测试♥', '测试©', '测试★', 'ABC-123', '测试\u200D标']) {
        const r = await go(['--name', name], fresh());
        assert.equal(r.code, 0, `${JSON.stringify(name)}: ${r.err}`);
        assert.equal(r.json().request.body.tagName, name, 'the request carries the name unchanged');
    }
});

test('a name with a comma is a usage error before anything is made: material-tag-delete and material-tags-set read a comma as a list separator, so a tag with one could be neither deleted nor put on a material by this tool — and the undo hint would name OTHER tags; the page has no such rule, and the other separators are just text', async () => {
    for (const name of ['a,b', ',', 'a,', ',a', '测试,标签', '甲,乙,丙']) {
        for (const argv of [['--name', name], ['--name', name, '--execute']]) {
            const state = fresh();
            const r = await go(argv, state, { expectMade: 0 });
            assert.equal(r.code, 2, `${JSON.stringify(name)} ${argv.slice(2).join('')} → ${r.err}`);
            assert.match(r.err, /the tag name contains a comma, which qianchuan material-tag-delete and material-tags-set read as a list separator/, name);
            assert.match(r.err, /could not delete the tag or put it on a material/, name);
            assert.deepEqual(r.factory.sent, [], 'nothing was sent, the library was not even read');
            assert.deepEqual(state.bodies, [], 'nothing was created');
            assert.equal(r.out, '', 'no result, so no undo hint that could name other tags');
        }
    }
    // the scenario of the review: the library holds "a" and "b"; "a,b" must not be created (its undo, material-tag-delete --name a,b, would delete "a" and "b")
    const state = fresh('ok', { tags: [{ tagId: '1', tagName: 'a' }, { tagId: '2', tagName: 'b' }] });
    const r = await go(['--name', 'a,b', '--execute'], state, { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.deepEqual(state.tags.map((t) => t.tagName), ['a', 'b']);
    // the page's own rules keep their order and come first: a name that is too long is refused for its length, one with an emoji for the emoji — the comma rule is this tool's own
    const tooLong = await go(['--name', `${'测'.repeat(10)},`], fresh(), { expectMade: 0 });
    assert.match(tooLong.err, /11 characters long/);
    assert.doesNotMatch(tooLong.err, /comma/);
    const emoji = await go(['--name', '测试😀,'], fresh(), { expectMade: 0 });
    assert.match(emoji.err, /emoji/);
    assert.doesNotMatch(emoji.err, /comma/);
    // the other separators — a full-width comma, a semicolon, an enumeration comma, a space, a dot — are text the delete and set commands carry exactly
    for (const name of ['测试，标签', '测试;标签', '测试、标签', '测试 标签', '测试.标签']) {
        const ok = await go(['--name', name], fresh());
        assert.equal(ok.code, 0, `${JSON.stringify(name)}: ${ok.err}`);
        assert.equal(ok.json().request.body.tagName, name, 'the request carries the name unchanged');
    }
});

test('a tag is "present" only when a row\'s tagName EQUALS the name: a library that holds names the new one is a prefix or a suffix of does not have it — the tag is created, and the read-back is exact too', async () => {
    // '测试标签1' has '测试标签' as its prefix; '旧测试标' has '测试标' (and '试标') as its suffix
    const library = () => fresh('ok', { tags: [{ tagId: '1', tagName: '测试标签1' }, { tagId: '2', tagName: '旧测试标' }] });
    for (const name of ['测试标签', '测试标', '试标']) {
        const state = library();
        const r = await go(['--name', name, '--execute'], state);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(item(r, name).outcome, 'VERIFIED_SUCCESS', name);
        assert.equal(writes(r).length, 1, `${name} is a new tag: the write is sent`);
        assert.deepEqual(state.tags.map((t) => t.tagName), ['测试标签1', '旧测试标', name]);
    }
    // the platform accepts and creates only a NEIGHBOUR of the name: the name is still absent, so nothing is verified
    const state = library();
    state.write = 'neighbour';
    const r = await go(['--name', '测试标签', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, '测试标签').outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.waits, [2500, 4000, 6000], 'the name is still absent after every read: all the waits are used, and the verdict is the one it always was');
});

test('the printed request hides a run of six or more digits in a name (the write base treats it like an account id); the result says so, and what is sent carries the name as given', async () => {
    const r = await go(['--name', '测试20260929', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(writes(r)[0].body).tagName, '测试20260929', 'the request that is sent carries the name as given');
    assert.match(r.json().requestMasking, /digit runs of six or more in the printed request are shown as <digits>.*the request that is sent carries the name as given/);
    const plain = await go(['--name', NEW], fresh());
    assert.equal(plain.json().requestMasking, undefined, 'no long digit run in the name: nothing to say');
    // the base masks six digits and not five: the note says so for the same names
    const six = await go(['--name', '测试123456'], fresh());
    assert.match(six.json().requestMasking, /digit runs of six or more/);
    const five = await go(['--name', '测试12345'], fresh());
    assert.equal(five.json().requestMasking, undefined);
    assert.equal(five.json().request.body.tagName, '测试12345', 'five digits are not hidden');
});

test('the platform says the tag already exists (existed: true): FAILED with that meaning, and a read-back that shows the tag present contradicts the refusal — INDETERMINATE, exit 1, ONE write', async () => {
    const r = await go(['--name', NEW, '--execute'], fresh('exists'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the platform says the tag already exists \(existed: true\); nothing was created/);
    assert.match(item(r).detail, /The refusal and the object disagree/);
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.json().restore, [], 'nothing to undo with this tool');
    assert.deepEqual(r.waits, [], 'the library shows the tag at the first read-back');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing was created, ONE write, exit 1', async () => {
    const r = await go(['--name', NEW, '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 标签不合法 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1, 'never retried');
    assert.deepEqual(r.waits, [], 'a refused write is not waited for: the fake created nothing, the tag is absent at the read-back, and the run reads back once');
    assert.deepEqual(r.seen, [`GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`], 'the library, the write, ONE read-back');
    assert.equal(r.json().readBack, undefined);
    noSecrets(r);
});

test('the answer is lost after the platform created the tag: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never re-sent; an empty 200 the same; a clean answer without existed is only acceptance until the read-back', async () => {
    const lost = await go(['--name', NEW, '--execute'], fresh('lost'));
    assert.equal(lost.code, 1);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1);
    assert.deepEqual(lost.waits, [], 'the tag shows at the first read-back');
    const empty = await go(['--name', NEW, '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(empty.waits, []);
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const clean = await go(['--name', NEW, '--execute'], fresh('noexisted'));
    assert.equal(clean.code, 0, clean.err);
    assert.equal(item(clean).outcome, 'VERIFIED_SUCCESS');
    const weird = await go(['--name', NEW, '--execute'], fresh('weird'));
    assert.equal(weird.code, 1);
    assert.equal(item(weird).outcome, 'OBSERVED_DESIRED_STATE', 'data.existed that is neither true nor false makes the answer untrustworthy');
    assert.match(weird.json().anomalies.join('; '), /data\.existed is present but is neither true nor false/);
});

test('the platform accepts and creates nothing: ACCEPTED_UNVERIFIED (the read-back still shows it absent), exit 1', async () => {
    const r = await go(['--name', NEW, '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /the platform reported no error for this target, but a later read still shows the previous value/);
    assert.deepEqual(r.waits, [2500, 4000, 6000], 'the tag stays absent: every wait is used, the verdict is the one it always was');
    assert.deepEqual(r.json().readBack, { reads: 4 }, 'and the result says how many reads it took');
    assert.deepEqual(r.seen, [`GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`, `GET ${LIST}`, `GET ${LIST}`, `GET ${LIST}`], 'the library, the write once, four read-backs: one more read than there are waits');
    assert.equal(writes(r).length, 1, 'never a second create, however long the wait');
    assert.equal(r.json().platformWrites, 1);
});

test('a tag that is still absent after the last read is not confirmed, and the run ends as the answer says — ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable, FAILED after a refusal or existed: true (the help and the header say so)', async () => {
    // every answer below is followed by a library that never shows the tag: all three waits are used, four reads, ONE write, and the verdict is the answer's
    const cases = [
        ['ignored', 'ACCEPTED_UNVERIFIED', 'a clean answer (existed false), nothing created'],
        ['lostnever', 'INDETERMINATE', 'the answer was lost (the connection dropped)'],
        ['emptynever', 'INDETERMINATE', 'the answer is an empty 200'],
        ['weirdnever', 'INDETERMINATE', 'existed is neither true nor false'],
        ['existsghost', 'FAILED', 'existed: true, and the library never shows the tag'],
    ];
    for (const [mode, outcome, why] of cases) {
        const r = await go(['--name', NEW, '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, outcome, `${mode}: ${why}`);
        assert.deepEqual(r.waits, [2500, 4000, 6000], `${mode}: the tag is absent at every read, so every wait is used`);
        assert.deepEqual(r.json().readBack, { reads: 4 }, mode);
        assert.equal(writes(r).length, 1, `${mode}: ONE write`);
        assert.equal(r.json().platformWrites, 1, mode);
    }
    // a refusal ends FAILED too, and is not waited for: one read-back
    const refused = await go(['--name', NEW, '--execute'], fresh('refuse'));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    // the lost answer of a create that the library shows only after the waits: INDETERMINATE (not ACCEPTED_UNVERIFIED), ONE write, and a later read shows the tag
    const slowState = fresh('lostslow');
    const slow = await go(['--name', NEW, '--execute'], slowState);
    assert.equal(slow.code, 1);
    assert.match(slow.err, /OUTCOME_UNKNOWN/);
    assert.equal(item(slow).outcome, 'INDETERMINATE');
    assert.match(item(slow).detail, /the write may not have applied/);
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.deepEqual(slow.json().readBack, { reads: 4 });
    assert.match(slow.json().undo, /not confirmed: read qianchuan material-tags first/);
    assert.equal(writes(slow).length, 1);
    let later;
    for (let i = 0; i < 6; i += 1) later = await go(['--name', NEW], slowState);
    assert.equal(item(later).outcome, 'NO_CHANGE_NEEDED', 'the tenth read after the write: the tag is there');
    assert.equal(slowState.bodies.length, 1, 'and nothing was written by the reads that came after');
});

test('the library shows the new tag late (千川\'s lists can show a write late): the read-back is repeated after 2.5 s, 4 s and 6 s — reads only, ONE write; a tag shown late ends as if it had been shown at once, one never shown within the waits ends as it would after one read-back (ACCEPTED_UNVERIFIED after a clean answer)', async () => {
    const atOnce = await go(['--name', NEW, '--execute'], fresh());
    assert.deepEqual(atOnce.waits, []);
    assert.deepEqual(atOnce.seen, [`GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`]);
    // the list shows the tag from the second read after the write: ONE wait, and the verdict is what it would have been at once
    const lag = await go(['--name', NEW, '--execute'], fresh('lag'));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(lag).observedValue, 'present');
    assert.equal(lag.json().overall, 'VERIFIED');
    assert.deepEqual(lag.waits, [2500], 'one wait of 2.5 s between the two read-backs');
    assert.deepEqual(lag.json().readBack, { reads: 2 }, 'the result says how many reads it took');
    assert.deepEqual(lag.seen, [`GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`, `GET ${LIST}`], 'nothing else was sent: one write, two read-backs');
    assert.equal(writes(lag).length, 1);
    assert.match(lag.json().undo, /^qianchuan material-tag-delete --name <the name>/, 'the tag is this run\'s: the way back is named');
    assert.deepEqual(lag.state.tags.map((x) => x.tagName), ['测试标签1', '测试标签2', NEW]);
    // the only difference between the run that waited and the run that did not is the count of reads
    assert.deepEqual(Object.keys(lag.json()).filter((k) => !(k in atOnce.json())), ['readBack']);
    assert.deepEqual(Object.keys(atOnce.json()).filter((k) => !(k in lag.json())), []);
    // a list that lags for longer than the waits cover: four reads in all, every wait used, and the run ends as a lagging run ended before — unverified, ONE write
    const slowState = fresh('slowlag');
    const slow = await go(['--name', NEW, '--execute'], slowState);
    assert.equal(slow.code, 1);
    assert.equal(item(slow).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(slow).detail, /a later read still shows the previous value/);
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.deepEqual(slow.json().readBack, { reads: 4 });
    assert.deepEqual(slow.seen, [`GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`, `GET ${LIST}`, `GET ${LIST}`, `GET ${LIST}`]);
    assert.equal(writes(slow).length, 1, 'never a second create, however long the wait');
    assert.match(slow.json().undo, /not confirmed: read qianchuan material-tags first/);
    // the create was only late, and ACCEPTED_UNVERIFIED said no more than that: the tenth read after the write (six more) shows the tag
    let later;
    for (let i = 0; i < 6; i += 1) later = await go(['--name', NEW], slowState);
    assert.equal(item(later).outcome, 'NO_CHANGE_NEEDED', 'the tenth read after the write: the tag is there');
    assert.equal(slowState.bodies.length, 1, 'and nothing was written by the reads that came after');
});

test('an answer that was LOST, for a create the list shows late, is waited for too (the outcome was unknown, not refused): OBSERVED_DESIRED_STATE after one wait; `existed: true` is an answer, not a refusal — a list that does not show the tag yet is read again, and what it shows then decides', async () => {
    const lost = await go(['--name', NEW, '--execute'], fresh('lostlag'));
    assert.equal(lost.code, 1);
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(lost.waits, [2500]);
    assert.deepEqual(lost.json().readBack, { reads: 2 });
    assert.equal(writes(lost).length, 1);
    assert.match(lost.json().undo, /^qianchuan material-tag-delete --name <the name>/);
    // the platform says the tag exists (somebody made it just now) and the list does not show it yet: the same wait, and the tag that shows then contradicts "nothing was created"
    const exists = await go(['--name', NEW, '--execute'], fresh('existslag'));
    assert.equal(exists.code, 1);
    assert.equal(item(exists).outcome, 'INDETERMINATE');
    assert.match(item(exists).detail, /The refusal and the object disagree/);
    assert.deepEqual(exists.waits, [2500]);
    assert.deepEqual(exists.json().readBack, { reads: 2 });
    assert.equal(exists.json().undo, undefined, 'existed: true — the tag is somebody else\'s');
    assert.equal(writes(exists).length, 1);
});

test('a read-back that fails after a wait ends the wait with its own error: the write was sent once, the failure is the run\'s (a wall is 76, nothing is read after it), and the result claims no read-back', async () => {
    // the platform accepts and creates nothing ('ignored'), so the first read-back waits; the second read comes back malformed
    const broken = fresh('ignored');
    let after = 0;
    broken.listBroken = () => {
        if (broken.bodies.length === 0) return undefined;
        after += 1;
        return after === 2 ? { status_code: 0, message: 'success', data: { total: '0' } } : undefined;
    };
    const r = await go(['--name', NEW, '--execute'], broken);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'the outcome the send gave is kept');
    assert.match(item(r).detail, /verification read failed: .*tags/);
    assert.deepEqual(r.waits, [2500], 'one wait, then the read that failed');
    assert.equal(r.json().readBack, undefined);
    assert.equal(writes(r).length, 1);
    // a wall on the second read: 76, and nothing is read after it
    const walled = fresh('ignored');
    let n = 0;
    walled.listBroken = () => {
        if (walled.bodies.length === 0) return undefined;
        n += 1;
        return n === 2 ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined;
    };
    const w = await go(['--name', NEW, '--execute'], walled);
    assert.equal(w.code, 76);
    assert.equal(w.json().stop.kind, 'wall');
    assert.deepEqual(w.waits, [2500]);
    assert.deepEqual(w.seen, [`GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`, `GET ${LIST}`], 'the library, the write, the read-back, the read-back that met the wall: no more');
    assert.equal(w.json().readBack, undefined);
});

test('stillAbsent: "still before" for a create is a tag absent from a library read to its end — not one that shows, not a cut library, not a target the read could not judge', () => {
    const plan = { id: 'n', current: 'absent', desired: 'present' };
    assert.equal(tagCreate.stillAbsent(plan, { present: false, complete: true }), true);
    assert.equal(tagCreate.stillAbsent(plan, { present: false, complete: false }), false, 'a library that was not read to its end cannot say the tag is absent');
    assert.equal(tagCreate.stillAbsent(plan, { present: true, complete: true }), false, 'it shows: that is the change');
    assert.equal(tagCreate.stillAbsent(plan, { present: true, complete: false }), false);
    assert.equal(tagCreate.stillAbsent(plan, undefined), false, 'no entry in the read-back');
});

test('a read-back library that was not read to its end cannot show the tag absent, and is not waited for; one that shows the tag ends the wait at once, however it was cut', async () => {
    const tags = Array.from({ length: 150 }, (_, i) => ({ tagId: String(7000 + i), tagName: `测试多${i + 1}` }));
    // after the write page 2 answers rows 2..51 again (repeats of page 1) while the total says 150: 150 rows are read, 50 of them twice
    const cutAfterWrite = (state, first = tags.slice(0, 100)) => {
        state.listBroken = (page) => (state.bodies.length === 0 ? undefined : { status_code: 0, message: 'success', data: { tags: page === 2 ? tags.slice(1, 51) : first, total: '150' } });
        return state;
    };
    const hidden = await go(['--name', NEW, '--execute'], cutAfterWrite(fresh('ok', { tags: [...tags] })));
    assert.equal(hidden.code, 1);
    assert.equal(item(hidden).outcome, 'ACCEPTED_UNVERIFIED', 'the tag is in none of the rows read: what it always was');
    assert.deepEqual(hidden.waits, []);
    assert.equal(hidden.json().readBack, undefined);
    assert.deepEqual(hidden.seen, [`GET ${LIST}`, `GET ${LIST}`, `POST ${CREATE}`, `GET ${LIST}`, `GET ${LIST}`], 'the library (2 pages), the write once, ONE read-back (2 pages)');
    assert.equal(writes(hidden).length, 1);
    const shown = await go(['--name', NEW, '--execute'], cutAfterWrite(fresh('ok', { tags: [...tags] }), [{ tagId: '1', tagName: NEW }, ...tags.slice(0, 99)]));
    assert.equal(item(shown).outcome, 'VERIFIED_SUCCESS', 'the tag is among the rows read: it is there, whatever else was cut');
    assert.deepEqual(shown.waits, []);
    assert.equal(shown.json().readBack, undefined);
});

test('a wall (76) and a login that is gone (77) in the write\'s answer: INDETERMINATE, no read-back, the run says the write was sent; the page that could not start the request is FAILED, notSent', async () => {
    const wall = await go(['--name', NEW, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${CREATE}`);
    assert.deepEqual(wall.waits, []);
    const login = await go(['--name', NEW, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.seen.at(-1), `POST ${CREATE}`);
    assert.deepEqual(login.waits, []);
    const state = fresh();
    const inner = platform(state);
    const factory = pageFactory((req) => (req.url.pathname === CREATE ? raw({ sent: false, error: 'could not create the request' }) : inner(req)));
    const notSent = await runCommand(['--name', NEW, '--execute'], tagCreate, NAME, factory);
    assert.equal(notSent.code, 1);
    assert.equal(notSent.json().items[0].outcome, 'FAILED');
    assert.equal(notSent.json().items[0].notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('a library that changed shape ends the run before any write: exit 1, transport closed, nothing sent — a row without a text tagName cannot be told from its name', async () => {
    const noName = fresh('ok', { tags: [{ tagId: '1' }] });
    for (const argv of [['--name', NEW], ['--name', NEW, '--execute']]) {
        const r = await go(argv, noName);
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /SCHEMA_MISMATCH.*tagName/);
        assert.deepEqual(writes(r), []);
    }
    const broken = fresh();
    broken.listBroken = () => ({ status_code: 0, message: 'success', data: { total: '0' } });
    const r = await go(['--name', NEW, '--execute'], broken);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*tags/);
    assert.deepEqual(writes(r), []);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh('ok', { shop: OTHER_SHOP });
    const wrong = await go(['--name', NEW, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(wrong.code, 79);
    assert.deepEqual(wrong.seen, ['GET /ad/api/v1/account/user/info']);
    assert.deepEqual(state.bodies, []);
    const plain = await go(['--name', NEW, '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    for (const [argv, words] of [
        [[], '--name is required'], [['--name', ''], '--name is required'], [['--name', '测'.repeat(11)], 'the page refuses more than 10'],
        [['--name', NEW, '--aavid', 'abc'], '--aavid must be digits'], [['--name', NEW, '--transport', 'http'], '--transport http is not available for this write command'],
        [['--name', NEW, '--out', '/nonexistent-dir-for-test/out.json'], 'the directory /nonexistent-dir-for-test does not exist'],
        [['--name', NEW, '--agreement', '/x.json'], 'unknown option'], [['--name', NEW, '--bogus'], 'unknown option'], [['--name', NEW, '--expect-shop-id', 'abc'], 'digits'],
    ]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
    assert.match((await go(['--aavid', 'abc'], fresh(), { expectMade: 0 })).err, /--aavid must be digits/, 'the account option is checked first');
});

test('--help says what the command is: a write (preview unless --execute), one request, the name rules, its own restore is empty (the way back is material-tag-delete), no HTTP', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan material-tag-create — .*\(WRITE: a preview unless --execute\)/);
    assert.doesNotMatch(r.out, /STAGED/);
    assert.match(r.out, /qianchuan material-tag-delete --name/);
    assert.match(r.out, /create-material-tags/);
    assert.match(r.out, /1 to 10 characters/);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /and no emoji: the page's own rules, checked here before anything is made/);
    assert.doesNotMatch(flat, /leaves? (it|them) to the platform/, 'the emoji rule is no longer left to the platform');
    assert.match(r.out.replace(/\s+/g, ' '), /this command's own restore is empty on purpose/);
    assert.match(r.out, /HTTP writes have never been verified/);
    assert.doesNotMatch(r.out, /Restore: the same command/, 'a create has no restore: the restore paragraph is not in this help');
    // the transport block of a write names only what a write has
    assert.match(r.out, /--transport <t>\s+page \(the only one a write has\)/);
    assert.match(r.out, /http is refused for this command/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|http — sent by this process/);
    // the comma rule is stated where the name rules are: it is this tool's own (not the page's), and why
    assert.match(flat, /A name with a comma is refused too \(not a rule of the page: qianchuan material-tag-delete and material-tags-set read a comma as a list separator, so they could not address such a tag\)/);
    // the read-back is said to be patient: 2.5 s, 4 s and 6 s, reads only, the create never repeated, a refusal not waited for, and where the count of reads is reported
    assert.match(flat, /while the tag is still absent from a library read to its end, the library is read again after 2\.5 s, 4 s and 6 s: reads only, the create is never repeated, and a create the platform refused is not waited for/);
    assert.match(flat, /When more than one read was needed the result says how many \(readBack\.reads\); a run that needed one read says nothing about it/);
    // what a tag that is still absent after the last read ends as is said per answer, not as one verdict (see the test of that): the verdicts are the ones that test pins
    assert.match(flat, /A tag that is still absent after the last read is not confirmed \(ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable, FAILED after a refusal or existed: true\): read the library \(qianchuan material-tags\) to see whether it is there/);
    assert.doesNotMatch(flat, /still absent after the last read is ACCEPTED_UNVERIFIED/, 'not one verdict for every answer');
    assert.doesNotMatch(flat, /waiting does not|made better by waiting|would settle/, 'the help says what the command does, and predicts nothing about what another read would show');
});

test('the header says what the read-back does: it is repeated after 2.5 s, 4 s and 6 s while the tag is still absent from a library read to its end — reads only, the create never repeated, a refusal and a library that was not read to its end not waited for — and what a tag that is still absent at the end is', () => {
    const source = fs.readFileSync(new URL('../src/commands/qianchuan/material-tag-create.mjs', import.meta.url), 'utf8').replace(/\s*\n\/\/\s*/g, ' ');
    assert.match(source, /PATIENCE: a read-back that still shows the tag ABSENT \(in a library read to its end\) is repeated after 2\.5 s, 4 s and 6 s \(read-back\.mjs, patientVerify\)/);
    assert.match(source, /READS ONLY: the create is never repeated and nothing else is sent\. Not waited for: a create the platform REFUSED/);
    assert.match(source, /and a library that was not read to its end \(it cannot show the tag absent, so it is not waited for\)/);
    assert.match(source, /When more than one read was needed the result says how many \(`readBack\.reads`\)/);
    assert.match(source, /A tag still absent after the last read is not confirmed, and the run ends as it would after one read-back that showed it absent: ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable \(an empty one, say\), FAILED after a refusal or `existed: true`/);
    assert.doesNotMatch(source, /immediate read-back/);
    assert.doesNotMatch(source, /still absent after the last read is ACCEPTED_UNVERIFIED/, 'not one verdict for every answer');
    assert.doesNotMatch(source, /waiting does not|made better by waiting|would settle/, 'the header says what the command does, and predicts nothing about what another read would show');
});

test('the undo hint is given only for a tag THIS run created: never after nothing was sent, a tag that was there already, the platform saying it existed, a refusal or a full library — and an unconfirmed write says so', async () => {
    const UNDO = /qianchuan material-tag-delete --name <the name>/;
    // created and read back: the hint
    const ok = await go(['--name', NEW, '--execute'], fresh());
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    assert.match(ok.json().undo, UNDO);
    // created, the answer lost, the read-back shows it: the same hint (OBSERVED_DESIRED_STATE means the tag is there because of this write)
    const lost = await go(['--name', NEW, '--execute'], fresh('lost'));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.json().undo, UNDO);
    // nothing was sent: a preview, a tag that is already in the library, a full library, a name the platform never saw
    const preview = await go(['--name', NEW], fresh());
    assert.equal(preview.json().undo, undefined, 'a preview created nothing');
    const present = await go(['--name', '测试标签2', '--execute'], fresh());
    assert.equal(item(present, '测试标签2').outcome, 'NO_CHANGE_NEEDED');
    assert.equal(present.json().undo, undefined, 'the tag was there before this run: deleting it would delete a tag this run did not create');
    const presentPreview = await go(['--name', '测试标签2'], fresh());
    assert.equal(presentPreview.json().undo, undefined);
    const full = Array.from({ length: 500 }, (_, i) => ({ tagId: String(7000 + i), tagName: `测试满${i}` }));
    const blocked = await go(['--name', NEW, '--execute'], fresh('ok', { tags: full }));
    assert.equal(item(blocked).outcome, 'FAILED');
    assert.equal(blocked.json().undo, undefined);
    // a write was sent and the platform did not create it: it said the tag existed (somebody else made it), or refused, or never left
    const exists = await go(['--name', NEW, '--execute'], fresh('exists'));
    assert.equal(exists.json().platformWrites, 1);
    assert.equal(exists.json().undo, undefined, 'existed: true — the tag is somebody else\'s, not this run\'s');
    const refused = await go(['--name', NEW, '--execute'], fresh('refuse'));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.equal(refused.json().undo, undefined);
    const inner = platform(fresh());
    const neverLeft = await runCommand(['--name', NEW, '--execute'], tagCreate, NAME, pageFactory((req) => (req.url.pathname === CREATE ? raw({ sent: false, error: 'could not create the request' }) : inner(req))));
    assert.equal(neverLeft.json().undo, undefined);
    // a write that went out and is not confirmed: no plain "undo" — the tag may not exist; the hint says to look first
    for (const write of ['ignored', 'wall']) {
        const r = await go(['--name', NEW, '--execute'], fresh(write));
        assert.ok(['ACCEPTED_UNVERIFIED', 'INDETERMINATE'].includes(item(r).outcome), write);
        assert.match(r.json().undo, /not confirmed: read qianchuan material-tags first/, write);
        assert.match(r.json().undo, /material-tag-delete --name <the name> removes it/, write);
        assert.doesNotMatch(r.json().undo, /^qianchuan material-tag-delete/, write);
    }
});

test('a library whose pages repeat rows is not read to its end: the tag may already exist in the part that was skipped, so nothing is sent', async () => {
    const tags = Array.from({ length: 150 }, (_, i) => ({ tagId: String(7000 + i), tagName: `测试多${i + 1}` }));
    const state = fresh('ok', { tags });
    // page 2 answers rows 2..51 (repeats of page 1) while the total says 150: 150 rows are read, the name asked for is in none of them
    state.listBroken = (page, size) => ({ status_code: 0, message: 'success', data: { tags: page === 2 ? tags.slice(1, 51) : tags.slice((page - 1) * size, page * size), total: '150' } });
    const r = await go(['--name', NEW, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /blocked \(the library was not read to its end \(150 of 150 tags, 2 page\(s\) read, 50 row\(s\) repeated\), so the tag may already exist\)/);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.json().library, { total: 150, returned: 150, complete: false, pages: 2, repeatedRows: 50 });
});

test('the emoji test of the page is written with an ESCAPE for U+FE0F, and the source holds no invisible character: an editor that drops a variation selector would turn every digit into an emoji', () => {
    const source = fs.readFileSync(new URL('../src/commands/qianchuan/material-tag-create.mjs', import.meta.url), 'utf8');
    // variation selectors, zero-width characters and the byte order mark — none of them belongs in the text of this file
    const hidden = [...source.matchAll(/[\u00AD\u200B-\u200F\u2060-\u2064\uFE00-\uFE0F\uFEFF]/g)].map((m) => `U+${m[0].codePointAt(0).toString(16).toUpperCase()} at ${m.index}`);
    assert.deepEqual(hidden, []);
    assert.match(source, /\\p\{Emoji\}\\uFE0F/, 'the emoji + variation selector branch is spelled out');
    // and the rule still means what it meant: a digit is not an emoji, a keycap and a heart made an emoji by U+FE0F are
    for (const [text, refused] of [['2026', false], ['#', false], ['*', false], ['1\uFE0F\u20E3', true], ['\u2764\uFE0F', true], ['\u2764', false]]) {
        assert.equal(tagCreate.hasEmoji(text), refused, JSON.stringify(text));
    }
});

test('G4-02: a create-class write has nothing account-specific that would make it fail in the wrong account, so with 千川 tabs open on two accounts it is refused unless --aavid names one', async () => {
    const tabs = { candidates: 2, accounts: 2 };
    const r = await go(['--name', NEW, '--execute'], fresh(), { tabs });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /2 千川 tabs are open on 2 different advertiser accounts/);
    assert.deepEqual(r.seen, [], 'nothing reached the platform, not even the library read');
    assert.deepEqual(writes(r), []);
    const pinned = await go(['--name', NEW, '--execute', '--aavid', AAVID], fresh(), { tabs });
    assert.equal(pinned.code, 0, pinned.err);
    assert.equal(writes(pinned).length, 1);
});

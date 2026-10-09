import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as autoLaunch from '../src/commands/buyin/auto-launch-conf.mjs';
import * as limits from '../src/commands/buyin/cos-ratio-limits.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 百应 promotion settings (BY-04): auto-launch-conf (一键自动推广) and cos-ratio-limits (the commission limits the 推广管理 page asks for). Each has one
// or two captured answers (2026-09-28), all non-empty; the values below are made up, one distinct value per field, so a projection that swaps two
// fields is caught. The page path uses a fake transport that counts how many were made and closed; the HTTP path an injected fetch.

const COMMANDS = { 'auto-launch-conf': autoLaunch, 'cos-ratio-limits': limits };

function fakeTransport(handler) {
    const sent = [];
    const state = { made: 0, closed: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(name, argv, fake) {
    const out = [];
    const err = [];
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' },
        makeTransport: fake?.make, commands: { buyin: { [name]: COMMANDS[name] } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
const cleaned = (r, fake) => { assert.equal(fake.state.closed, fake.state.made, 'every transport made was closed'); assert.equal(fake.state.made, 1); return r; };

const extra = { log_id: 'log-made-up', now: 1790000000 };
const autoAnswer = (over = {}, sample = {}) => ({
    st: 0, code: 0, msg: '',
    data: {
        cos_ratio: 17, sample_configure: { sample_type: 4, apply_style: 3, buy_volume_limit: 27, buy_style: 5, operate_free_type: 6, ...sample },
        status: 2, auto_num: 11, is_low_cos: false, low_cos_limit: 13, ...over,
    },
    total: 0, extra,
});
const limitAnswer = (shop = {}, more = {}) => ({
    st: 0, code: 0, msg: '',
    data: { cos_ratio_limit: {}, shop_target_cos_ratio_limit: { upper_limit: 41, lower_limit: 8, lower_limit_v2: 9, ...shop }, cpts_cos_ratio_limit: {}, ...more },
    total: 0, extra,
});

test('fixtures: every field of the two settings has its own value (so a swapped projection is caught)', () => {
    const a = autoAnswer().data;
    const vals = [a.cos_ratio, a.status, a.auto_num, a.low_cos_limit, ...Object.values(a.sample_configure)];
    assert.equal(new Set(vals).size, vals.length);
    const l = limitAnswer().data.shop_target_cos_ratio_limit;
    assert.equal(new Set(Object.values(l)).size, 3);
});

test('auto-launch-conf: the request is the page\'s (GET, no query at all) and the setting is projected field by field', async () => {
    const fake = fakeTransport(() => autoAnswer());
    const r = cleaned(await run('auto-launch-conf', [], fake), fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).origin, 'https://buyin.jinritemai.com');
    assert.equal(new URL(req.url).pathname, '/pc/api/autolaunch/getAutoLaunchConf');
    assert.equal(new URL(req.url).search, '', 'no query: the page sends none');
    assert.deepEqual(r.json().setting, {
        status: 2, cosRatio: 17, autoNum: 11, isLowCos: false, lowCosLimit: 13,
        sampleConfigure: { sampleType: 4, applyStyle: 3, buyVolumeLimit: 27, buyStyle: 5, operateFreeType: 6 },
    });
    assert.equal(r.json().site, 'buyin');
    assert.equal(r.json().command, 'auto-launch-conf');
    // the boolean is a truth table, and a status code the page's component does not name keeps its number and gets no name
    for (const flag of [true, false]) {
        const f = fakeTransport(() => autoAnswer({ is_low_cos: flag, status: 9 }));
        const x = cleaned(await run('auto-launch-conf', [], f), f);
        assert.equal(x.json().setting.isLowCos, flag);
        assert.equal(x.json().setting.status, 9);
        assert.equal('statusName' in x.json().setting, false, 'no invented name');
    }
    // zero is a value, not "no data"
    const zero = fakeTransport(() => autoAnswer({ cos_ratio: 0, auto_num: 0, low_cos_limit: 0 }, { buy_volume_limit: 0 }));
    const z = cleaned(await run('auto-launch-conf', [], zero), zero);
    assert.deepEqual([z.json().setting.cosRatio, z.json().setting.autoNum, z.json().setting.lowCosLimit, z.json().setting.sampleConfigure.buyVolumeLimit], [0, 0, 0, 0]);
});

test('auto-launch-conf: --raw keeps the platform\'s whole answer', async () => {
    const fake = fakeTransport(() => autoAnswer());
    const r = cleaned(await run('auto-launch-conf', ['--raw'], fake), fake);
    assert.deepEqual(r.json().raw, autoAnswer());
    assert.equal(r.json().setting, undefined);
});

test('auto-launch-conf: an answer that is not the captured shape is SCHEMA_MISMATCH — a missing or retyped key, an empty data — one request, never a null or an empty setting', async () => {
    const variants = [];
    for (const key of ['status', 'cos_ratio', 'auto_num', 'is_low_cos', 'low_cos_limit', 'sample_configure']) {
        const b = autoAnswer(); delete b.data[key]; variants.push([`${key} missing`, b]);
    }
    for (const key of ['sample_type', 'apply_style', 'buy_volume_limit', 'buy_style', 'operate_free_type']) {
        const b = autoAnswer(); delete b.data.sample_configure[key]; variants.push([`sample_configure.${key} missing`, b]);
        const t = autoAnswer({}, { [key]: '1' }); variants.push([`sample_configure.${key} a text`, t]);
        const f = autoAnswer({}, { [key]: 1.5 }); variants.push([`sample_configure.${key} not whole`, f]);
    }
    for (const [key, bad] of [['status', '1'], ['status', null], ['cos_ratio', '17'], ['auto_num', 1.5], ['low_cos_limit', null], ['is_low_cos', 0], ['is_low_cos', 'false'], ['is_low_cos', null]]) {
        variants.push([`${key} = ${JSON.stringify(bad)}`, autoAnswer({ [key]: bad })]);
    }
    variants.push(['sample_configure a list', autoAnswer({ sample_configure: [] })], ['sample_configure null', autoAnswer({ sample_configure: null })], ['sample_configure empty', autoAnswer({ sample_configure: {} })],
        ['data empty', { st: 0, code: 0, msg: '', data: {}, total: 0, extra }], ['data a list', { st: 0, code: 0, msg: '', data: [], total: 0, extra }], ['data null', { st: 0, code: 0, msg: '', data: null, total: 0, extra }],
        ['data missing', { st: 0, code: 0, msg: '', total: 0, extra }]);
    for (const [label, body] of variants) {
        const fake = fakeTransport(() => body);
        const r = cleaned(await run('auto-launch-conf', [], fake), fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, label);
    }
});

test('cos-ratio-limits: the request is the page\'s (GET, need_industry_category=false and no product ids) and the shop limits are projected', async () => {
    const fake = fakeTransport(() => limitAnswer());
    const r = cleaned(await run('cos-ratio-limits', [], fake), fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).pathname, '/pc/api/strategy/allKolCosLimit');
    assert.deepEqual([...new URL(req.url).searchParams], [['need_industry_category', 'false']], 'exactly the captured query: no product_ids');
    assert.deepEqual(r.json().limits, { shopTarget: { upperLimit: 41, lowerLimit: 8, lowerLimitV2: 9 }, productLimits: {}, cptsLimits: {} });
    // objects the captures never showed non-empty pass through as sent (their shape is unverified)
    const entry = { '1000000000000000001': { upper_limit: 44, lower_limit: 18, lower_limit_v2: 19 } };
    const more = fakeTransport(() => limitAnswer({}, { cos_ratio_limit: entry, cpts_cos_ratio_limit: { note: 'x' } }));
    const m = cleaned(await run('cos-ratio-limits', [], more), more);
    assert.deepEqual(m.json().limits.productLimits, entry);
    assert.deepEqual(m.json().limits.cptsLimits, { note: 'x' });
    // zero is a number, not "no limit"
    const zero = fakeTransport(() => limitAnswer({ lower_limit: 0, lower_limit_v2: 0 }));
    const z = cleaned(await run('cos-ratio-limits', [], zero), zero);
    assert.deepEqual(z.json().limits.shopTarget, { upperLimit: 41, lowerLimit: 0, lowerLimitV2: 0 });
});

test('cos-ratio-limits: --raw keeps the whole answer; a changed answer is SCHEMA_MISMATCH', async () => {
    const fake = fakeTransport(() => limitAnswer());
    const r = cleaned(await run('cos-ratio-limits', ['--raw'], fake), fake);
    assert.deepEqual(r.json().raw, limitAnswer());
    const variants = [];
    for (const key of ['upper_limit', 'lower_limit', 'lower_limit_v2']) {
        const b = limitAnswer(); delete b.data.shop_target_cos_ratio_limit[key]; variants.push([`${key} missing`, b]);
        variants.push([`${key} a text`, limitAnswer({ [key]: '3' })]);
        variants.push([`${key} not whole`, limitAnswer({ [key]: 2.5 })]);
        variants.push([`${key} null`, limitAnswer({ [key]: null })]);
    }
    for (const key of ['cos_ratio_limit', 'shop_target_cos_ratio_limit', 'cpts_cos_ratio_limit']) {
        const b = limitAnswer(); delete b.data[key]; variants.push([`${key} missing`, b]);
        const l = limitAnswer(); l.data[key] = []; variants.push([`${key} a list`, l]);
        const n = limitAnswer(); n.data[key] = null; variants.push([`${key} null`, n]);
    }
    variants.push(['data missing', { st: 0, code: 0, msg: '', total: 0, extra }], ['data a list', { st: 0, code: 0, msg: '', data: [], total: 0, extra }]);
    for (const [label, body] of variants) {
        const f = fakeTransport(() => body);
        const x = cleaned(await run('cos-ratio-limits', [], f), f);
        assert.equal(x.code, 1, `${label}: ${x.err}`);
        assert.match(x.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(f.sent.length, 1, label);
    }
});

for (const name of Object.keys(COMMANDS)) {
    test(`${name}: a platform business error passes through with its code and words; a login answer is exit 77; a wall is 76`, async () => {
        const refused = fakeTransport(() => ({ st: 5001, code: 5001, msg: '系统繁忙，请稍后再试', data: null }));
        const r = cleaned(await run(name, [], refused), refused);
        assert.equal(r.code, 1);
        assert.match(r.err, /code 5001 — 系统繁忙，请稍后再试/);
        const login = fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }));
        assert.equal(cleaned(await run(name, [], login), login).code, 77);
        const wall = fakeTransport(() => ({}));
        wall.make = ((make) => () => { const t = make(); const request = t.request; t.request = async (req) => ({ ...(await request(req)), status: 429 }); return t; })(wall.make);
        assert.equal(cleaned(await run(name, [], wall), wall).code, 76);
    });

    test(`${name}: usage errors come before any transport is made or any request is sent`, async () => {
        for (const [argv, re] of [[['--bogus'], /unknown|unexpected|--bogus/i], [['word'], /unexpected argument/], [['--transport', 'nope'], /--transport must be one of/],
            [['--session-file', '/x/y.json'], /applies to --transport http only/], [['--page-size', '5'], /unknown|unexpected|--page-size/i], [['--expect-shop-id', 'abc'], /shop|expect/i]]) {
            const fake = fakeTransport(() => ({}));
            const r = await run(name, argv, fake);
            assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, re);
            assert.equal(fake.state.made, 0);
            assert.equal(fake.sent.length, 0);
        }
    });

    test(`${name}: the help is a read-only help that names the units, and what was not verified`, async () => {
        const r = await run(name, ['--help'], undefined);
        assert.equal(r.code, 0);
        assert.match(r.out.split('\n')[0], new RegExp(`^dy buyin ${name} — .* \\(read only\\)$`));
        assert.match(r.out, /--transport <t>/);
        assert.match(r.out, /unverified/);
        assert.match(r.out, /Not verified:/);
    });

    test(`${name} over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly one request`, async () => {
        const file = sessionAt(['buyin']);
        const ok = fakeFetch(() => (name === 'auto-launch-conf' ? autoAnswer() : limitAnswer()));
        const r = await runHttp(['buyin', name, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: { buyin: { [name]: COMMANDS[name] } } } });
        assert.equal(r.code, 0, r.err);
        assert.equal(ok.calls.length, 1);
        const url = new URL(ok.calls[0].url);
        assert.equal(ok.calls[0].method, 'GET');
        assert.equal(ok.calls[0].body, undefined);
        assert.equal(url.pathname, name === 'auto-launch-conf' ? '/pc/api/autolaunch/getAutoLaunchConf' : '/pc/api/strategy/allKolCosLimit');
        assert.equal(url.search, name === 'auto-launch-conf' ? '' : '?need_industry_category=false');
        assert.match(ok.calls[0].headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
        assert.equal(r.json().transport.kind, 'http');
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const e = await runHttp(['buyin', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { buyin: { [name]: COMMANDS[name] } } } });
        assert.equal(e.code, 1);
        assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.match(e.err, /--transport page/);
        assert.equal(e.out, '');
        assert.equal(empty.calls.length, 1, 'no retry, no fallback');
    });
}

test('auto-launch-conf: --raw returns the whole answer only AFTER the contract held — a retyped or missing key is SCHEMA_MISMATCH with --raw too, nothing is printed', async () => {
    for (const mutate of [(b) => { b.data.status = '2'; }, (b) => { delete b.data.status; }, (b) => { delete b.data.sample_configure; }, (b) => { b.data.is_low_cos = 'false'; },
        (b) => { b.data.auto_num = null; }, (b) => { b.data.sample_configure.buy_style = 1.5; }, (b) => { delete b.data; }]) {
        const body = autoAnswer();
        mutate(body);
        for (const argv of [['--raw'], []]) {
            const fake = fakeTransport(() => body);
            const r = cleaned(await run('auto-launch-conf', argv, fake), fake);
            assert.equal(r.code, 1, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
            assert.equal(r.out, '', 'no result is printed');
        }
    }
    const ok = fakeTransport(() => autoAnswer());
    const r = cleaned(await run('auto-launch-conf', ['--raw'], ok), ok);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().raw, autoAnswer());
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from '../src/read.mjs';

// readJson's judgement of one answer, with a stand-in transport that returns a canned result. Everything here is made up.
const SITE = { id: 'fxg', label: '抖店' };
const REQ = { method: 'POST', url: 'https://fxg.example.test/api/x' };
const answer = (text, extra = {}) => ({ kind: 'page', async request() { return { sent: true, status: 200, text, headerNames: [], ...extra }; } });
const fails = async (t, opts, pattern) => {
    let err = null;
    try { await readJson(t, SITE, REQ, { what: 'x', ...opts }); } catch (e) { err = e; }
    assert.ok(err, 'must throw');
    assert.match(err.message, pattern);
    return err;
};

test('okCodes: the answer is returned as the platform sent it (code included); without the option the same answer is PLATFORM_ERROR', async () => {
    const body = '{"code":200,"message":"","data":{"rows":[1]}}';
    assert.deepEqual(await readJson(answer(body), SITE, REQ, { what: 'x', okCodes: [200] }), { code: 200, message: '', data: { rows: [1] } });
    const e = await fails(answer(body), {}, /PLATFORM_ERROR\] x: code 200/);
    assert.equal(e.platformCode, 200);
});

test('okCodes does not soften anything else: words, other codes, error statuses, walls, logins and redirects fail as they always do', async () => {
    const o = { okCodes: [200] };
    await fails(answer('{"code":200,"message":"","msg":"测试失败"}'), o, /PLATFORM_ERROR\] x: code 200 — 测试失败/);
    await fails(answer('{"code":201,"message":""}'), o, /PLATFORM_ERROR\] x: code 201/);
    await fails(answer('{"code":200,"message":""}', { status: 500 }), o, /HTTP_STATUS\] x: HTTP 500, although the body says code 200/);
    const wall = await fails(answer('{"code":200,"message":""}', { status: 429 }), o, /RISK_CONTROL/);
    assert.equal(wall.exitCode, 76);
    const login = await fails(answer('{"code":200,"message":"请登录"}'), o, /SESSION_EXPIRED/);
    assert.equal(login.exitCode, 77);
    await fails(answer('', { redirect: { location: '/elsewhere', to: null }, status: 302 }), o, /UNEXPECTED_REDIRECT/);
    await fails(answer(''), o, /SCHEMA_MISMATCH\] x: the answer is not JSON/);
});

test('returnCodes: an answer with a listed business code is handed back as it is (the caller reads the code); every other check stays', async () => {
    const body = '{"status_code":3001,"message":"提示项场景错误","data":{"outputs":[1]}}';
    assert.deepEqual(await readJson(answer(body), SITE, REQ, { what: 'x', returnCodes: [3001] }), { status_code: 3001, message: '提示项场景错误', data: { outputs: [1] } });
    await fails(answer(body), {}, /PLATFORM_ERROR\] x: status_code 3001 — 提示项场景错误/);
    const o = { returnCodes: [3001] };
    await fails(answer('{"status_code":3002,"message":"别的"}'), o, /PLATFORM_ERROR\] x: status_code 3002/);
    await fails(answer(body, { status: 500 }), o, /PLATFORM_ERROR|HTTP_STATUS/);
    const wall = await fails(answer(body, { status: 429 }), o, /RISK_CONTROL/);
    assert.equal(wall.exitCode, 76);
    const login = await fails(answer('{"status_code":3001,"message":"请登录"}'), o, /SESSION_EXPIRED/);
    assert.equal(login.exitCode, 77);
});

test('nested: the code and message inside data; a failing inner code reports the platform\'s words; no code at all is not success', async () => {
    const ok = '{"data":{"status":0,"msg":"success","tag_infos":[]}}';
    assert.deepEqual(await readJson(answer(ok), SITE, REQ, { what: 'x', nested: 'data' }), { data: { status: 0, msg: 'success', tag_infos: [] } });
    await fails(answer(ok), {}, /PLATFORM_ERROR\] x: code \(none\)/);
    const bad = await fails(answer('{"data":{"status":5,"msg":"boom"}}'), { nested: 'data' }, /PLATFORM_ERROR\] x: data\.status 5 — boom/);
    assert.equal(bad.platformCode, 5);
    await fails(answer('{"data":{"tag_infos":[]}}'), { nested: 'data' }, /PLATFORM_ERROR\] x: code \(none\)/);
});

test('a verification challenge answer (code 400012 with need_verify and verify_uuid) stops the run as a wall — 76, not a business refusal — and the challenge id is not in the message', async () => {
    const body = '{"code":400012,"msg":"请完成验证","data":{"need_verify":true,"verify_uuid":"secret-challenge-id"}}';
    const e = await fails(answer(body), {}, /RISK_CONTROL\] x: verification — the platform answered code 400012/);
    assert.equal(e.exitCode, 76);
    assert.doesNotMatch(e.message, /secret-challenge-id/);
    // the same code without the challenge parts is an ordinary refusal with the platform's words
    const plain = await fails(answer('{"code":400012,"msg":"参数不合法"}'), {}, /PLATFORM_ERROR\] x: code 400012 — 参数不合法/);
    assert.notEqual(plain.exitCode, 76);
});

test('a followed redirect to a verification page (a page\'s XMLHttpRequest follows it: only responseURL shows where the answer ended) is a wall — 76, not SCHEMA_MISMATCH (G4-03)', async () => {
    for (const responseURL of ['https://fxg.example.test/captcha/page?x=1', 'https://verify.zijieapi.com/captcha/index.html', 'https://rmc.bytedance.com/verifycenter/captcha/v1']) {
        const e = await fails(answer('<html>captcha</html>', { responseURL }), {}, /RISK_CONTROL\] x: verification — redirect to a verification page/);
        assert.equal(e.exitCode, 76, responseURL);
        assert.doesNotMatch(e.message, /x=1/, 'the query is not quoted');
    }
    // the request's own path, with the parameters the page\'s SDK adds, is not a redirect; another ordinary page is an answer that is not JSON
    const same = await fails(answer('', { responseURL: `${REQ.url}?a_bogus=1&fp=2` }), {}, /SCHEMA_MISMATCH\] x: the answer is not JSON/);
    assert.equal(same.exitCode, 1);
    await fails(answer('<html></html>', { responseURL: 'https://fxg.example.test/ffa/home' }), {}, /SCHEMA_MISMATCH/);
    // a login page keeps being a login problem
    const login = await fails(answer('<html></html>', { responseURL: 'https://fxg-sso.example.test/login' }), {}, /SESSION_EXPIRED/);
    assert.equal(login.exitCode, 77);
});

test('罗盘 refusing the dates of a request (st 100008) carries a hint that names the cause seen live and where the last day with data can be read; another code, or another site with the same code, carries none', async () => {
    const COMPASS = { id: 'compass', label: '抖音电商罗盘' };
    const refused = async (site, text) => {
        let err = null;
        try { await readJson(answer(text), site, REQ, { what: '商品卡列表 page 1' }); } catch (e) { err = e; }
        assert.ok(err, 'must throw');
        return err;
    };
    const e = await refused(COMPASS, '{"st":100008,"msg":"日期校验失败","data":null}');
    assert.match(e.message, /PLATFORM_ERROR\] 商品卡列表 page 1: st 100008 — 日期校验失败/);
    assert.equal(e.exitCode, 1);
    assert.equal(e.platformCode, 100008);
    assert.match(e.hint, /The platform refused the dates of this request/);
    assert.match(e.hint, /In the early hours it has no data for yesterday yet/);
    assert.match(e.hint, /dy compass date-windows --biz <the page's date picker>/);
    assert.match(e.hint, /Nothing was retried/);
    // the code as text (a gateway that answers numbers as strings) is the same refusal
    assert.match((await refused(COMPASS, '{"st":"100008","msg":"日期校验失败"}')).hint, /refused the dates/);
    // another 罗盘 refusal says nothing about dates
    assert.equal((await refused(COMPASS, '{"st":602,"msg":"分页参数错误"}')).hint, '');
    // the same number from another site is that site's own code
    assert.equal((await refused(SITE, '{"code":100008,"msg":"别的意思"}')).hint, '');
});

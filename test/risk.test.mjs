import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redirectedTo, riskSignal } from '../src/risk.mjs';
import { readEnvelope } from '../src/envelope.mjs';

const env = (obj) => readEnvelope(JSON.stringify(obj));

test('429 is a rate limit, whatever the body says', () => {
    assert.deepEqual(riskSignal({ status: 429 }), { kind: 'rate-limit', evidence: 'HTTP 429 Too Many Requests' });
});

test('ByteDance\'s verification header marks a verification wall, on any status', () => {
    for (const status of [200, 403]) {
        const r = riskSignal({ status, headerNames: ['content-type', 'X-VC-Bdturing-Parameters'] });
        assert.equal(r.kind, 'verification');
        assert.match(r.evidence, /x-vc-bdturing-parameters/);
    }
});

test('the 百应 page\'s own verification headers are a wall too (its interceptor re-sends the request on x-buyin-sec-verify-code)', () => {
    for (const name of ['x-buyin-sec-verify-code', 'X-Buyin-Sec-Verify-Code', 'bdturing-verify', 'tt_orcas_res']) {
        const r = riskSignal({ status: 200, headerNames: ['content-type', name] });
        assert.equal(r?.kind, 'verification', name);
        assert.match(r.evidence, new RegExp(name.toLowerCase()));
    }
    for (const name of ['x-buyin-sec-verify-codes', 'x-buyin-verify', 'content-type', 'x-tt-logid']) assert.equal(riskSignal({ status: 200, headerNames: [name] }), null, name);
});

test('a redirect to a verification host or path is a wall; an ordinary or login redirect is not', () => {
    assert.equal(riskSignal({ status: 302, redirectTo: 'https://verify.zijieapi.com/captcha/index.html?x=1' }).kind, 'verification');
    assert.equal(riskSignal({ status: 302, redirectTo: 'https://fxg.jinritemai.com/captcha/page' }).kind, 'verification');
    assert.equal(riskSignal({ status: 302, redirectTo: 'https://fxg.jinritemai.com/login/common' }), null);
    assert.equal(riskSignal({ status: 302, redirectTo: 'https://fxg.jinritemai.com/ffa/mshop/homepage/index' }), null);
    assert.equal(riskSignal({ status: 302, redirectTo: 'not a url' }), null);
});

test('the platform\'s own message naming a rate limit or a verification, with a non-zero code, is a wall', () => {
    const limited = riskSignal({ status: 200, env: env({ code: 5001, msg: '操作过于频繁，请稍后再试' }) });
    assert.equal(limited.kind, 'rate-limit');
    assert.match(limited.evidence, /操作过于频繁/);
    assert.equal(riskSignal({ status: 200, env: env({ status_code: 1, message: '请完成安全验证' }) }).kind, 'verification');
    assert.equal(riskSignal({ status: 200, env: env({ code: 7, msg: '触发风控，请稍后重试' }) }).kind, 'verification');
    assert.equal(riskSignal({ status: 200, env: env({ st: 9, msg: 'Too many requests' }) }).kind, 'rate-limit');
});

test('business content that mentions the words is not a wall', () => {
    // A success code with rows whose titles and notes carry the words.
    const rows = env({ code: 0, msg: 'success', data: [{ title: '滑块拼图玩具', note: '收不到验证码怎么办', tag: '风控相关咨询' }] });
    assert.equal(riskSignal({ status: 200, env: rows }), null);
    // The message field of a success answer is not read either.
    assert.equal(riskSignal({ status: 200, env: env({ code: 0, msg: '请求频繁提示已关闭' }) }), null);
});

test('ordinary failures are not walls: a busy server, a bad parameter, a login problem, a bare 403', () => {
    assert.equal(riskSignal({ status: 200, env: env({ status_code: 2001, message: '服务器开小差' }) }), null);
    assert.equal(riskSignal({ status: 200, env: env({ code: 1, msg: '参数错误' }) }), null);
    assert.equal(riskSignal({ status: 200, env: env({ code: 10008, msg: '登录信息已失效，请重新登录~' }) }), null);
    assert.equal(riskSignal({ status: 200, env: env({ code: 3, msg: '验证码错误' }) }), null, '"wrong code" belongs to a login flow');
    assert.equal(riskSignal({ status: 403 }), null);
    assert.equal(riskSignal({ status: 502 }), null);
    assert.equal(riskSignal({ status: 200, env: readEnvelope('<html><body>请输入验证码 captcha</body></html>') }), null, 'HTML is not judged by its words');
    assert.equal(riskSignal({}), null);
});

test('a refusal of one object is not a wall: only request-level words stop a run', () => {
    for (const msg of ['该商品因风控被拦截，无法操作', '当前商品已限流', '订单需要安全验证后才能操作', '店铺存在风险，请联系客服']) {
        assert.equal(riskSignal({ status: 200, env: env({ code: 1, msg }) }), null, msg);
    }
    assert.equal(riskSignal({ status: 200, env: env({ code: 1, msg: '检测到异常访问，请稍后重试' }) }).kind, 'verification');
    assert.equal(riskSignal({ status: 200, env: env({ code: 1, msg: '请求被限流' }) }).kind, 'rate-limit');
    assert.equal(riskSignal({ status: 200, env: env({ code: 1, msg: '接口限流，请稍后' }) }).kind, 'rate-limit');
    assert.equal(riskSignal({ status: 200, env: env({ code: 1, msg: '访问频率过高' }) }).kind, 'rate-limit');
});

test('the platform saying the environment is risky is a wall in front of the request (seen live 2026-09-29 on requests without the page signature)', () => {
    const env = ({ code, msg }) => ({ parsed: true, code, message: msg });
    const r = riskSignal({ status: 200, env: env({ code: 500, msg: '当前环境存在风险，请稍后重试' }) });
    assert.equal(r.kind, 'verification');
    assert.match(r.evidence, /当前环境存在风险/);
    // the same words with a success code are not a refusal; an unrelated network message is still not a wall
    assert.equal(riskSignal({ status: 200, env: env({ code: 0, msg: '当前环境存在风险' }) }), null);
    assert.equal(riskSignal({ status: 200, env: env({ code: 11001, msg: '当前网络不稳定，请稍后再试' }) }), null);
});

test('抖店\'s verification challenge — code 400012 with need_verify and a verify_uuid — is a wall; the id is never quoted, and a 400012 without all three parts is an ordinary refusal', () => {
    const challenge = { code: 400012, msg: '需要验证', data: { need_verify: true, verify_uuid: 'aaaa-bbbb-cccc-dddd' } };
    const r = riskSignal({ status: 200, env: env(challenge) });
    assert.equal(r.kind, 'verification');
    assert.match(r.evidence, /400012/);
    assert.doesNotMatch(r.evidence, /aaaa|bbbb|cccc|dddd/, 'the challenge id is not shown');
    // the code as a text number is read as the same code (the envelope reads both)
    assert.equal(riskSignal({ status: 200, env: env({ ...challenge, code: '400012' }) }).kind, 'verification');
    // any part missing or empty: not a wall
    for (const data of [
        { need_verify: false, verify_uuid: 'x' }, { need_verify: 0, verify_uuid: 'x' }, { verify_uuid: 'x' },
        { need_verify: true }, { need_verify: true, verify_uuid: '' }, { need_verify: true, verify_uuid: 7 },
        {}, null, 'need_verify', [],
    ]) {
        assert.equal(riskSignal({ status: 200, env: env({ code: 400012, msg: 'x', data }) }), null, JSON.stringify(data));
    }
    assert.equal(riskSignal({ status: 200, env: env({ code: 400013, data: challenge.data }) }), null, 'another code');
    assert.equal(riskSignal({ status: 200, env: env({ data: challenge.data }) }), null, 'no code at all');
    assert.equal(riskSignal({ status: 200, env: readEnvelope('<html>400012 need_verify verify_uuid</html>') }), null, 'not JSON');
});

test('a redirect to a verification HOST is a wall whatever its path, and only its host and path decide (the query, the scheme and look-alike hosts do not)', () => {
    // VERIFY_HOST on its own: paths that are not verification paths
    for (const to of ['https://verify.snssdk.com/index.html', 'https://verify.zijieapi.com/x', 'https://rmc.bytedance.com/anything', 'https://sub.rmc.bytedance.com/anything']) {
        assert.equal(riskSignal({ status: 302, redirectTo: to })?.kind, 'verification', to);
    }
    for (const to of ['https://verify.snssdk.com.evil.example/index.html', 'https://myverify.snssdk.com.example/x', 'https://notrmc.bytedance.com/x', 'https://fxg.jinritemai.com/verify/list']) {
        assert.equal(riskSignal({ status: 302, redirectTo: to }), null, to);
    }
    // VERIFY_PATH on its own: any host, three path words, only as whole segments
    for (const path of ['/captcha', '/captcha/page', '/verifycenter/x', '/verify_center/x', '/a/captcha/']) {
        assert.equal(riskSignal({ status: 302, redirectTo: `https://fxg.jinritemai.com${path}` })?.kind, 'verification', path);
    }
    for (const path of ['/captchas/page', '/mycaptcha', '/captcha_list']) assert.equal(riskSignal({ status: 302, redirectTo: `https://fxg.jinritemai.com${path}` }), null, path);
});

// ---- where an answer was redirected to: a transport that keeps the redirect (HTTP) and one that follows it (the page) ------------------------------------

test('redirectedTo: the redirect an HTTP transport kept, or — for a page, whose XMLHttpRequest follows redirects — the final URL when its PATH differs from the request\'s', () => {
    const request = 'https://fxg.jinritemai.com/api/stock/update?aavid=1';
    // HTTP: the Location it kept (redirects are not followed)
    assert.equal(redirectedTo({ redirect: { to: 'https://verify.zijieapi.com/captcha/x', location: '/captcha/x' } }, request), 'https://verify.zijieapi.com/captcha/x');
    // a page: only responseURL says where the answer ended
    assert.equal(redirectedTo({ responseURL: 'https://fxg.jinritemai.com/captcha/page?x=1' }, request), 'https://fxg.jinritemai.com/captcha/page?x=1');
    assert.equal(redirectedTo({ responseURL: 'https://verify.zijieapi.com/captcha/index.html' }, request), 'https://verify.zijieapi.com/captcha/index.html');
    // the same path: the page's SDK appends a_bogus / verifyFp / fp to the query, and that is not a redirect
    assert.equal(redirectedTo({ responseURL: `${request}&a_bogus=zzz&verifyFp=fp&fp=fp` }, request), null);
    assert.equal(redirectedTo({ responseURL: 'https://fxg.jinritemai.com/api/stock/update' }, request), null);
    // the same path on another host is another URL
    assert.equal(redirectedTo({ responseURL: 'https://other.jinritemai.com/api/stock/update' }, request), 'https://other.jinritemai.com/api/stock/update');
    // nothing to go by: no URL, an empty one, something that is not text, no result at all
    for (const r of [{}, { responseURL: '' }, { responseURL: null }, { responseURL: 42 }, { responseURL: undefined, redirect: null }, null, undefined]) assert.equal(redirectedTo(r, request), null, JSON.stringify(r));
    // a request with no URL of its own is compared with nothing: the final URL is still reported (riskSignal decides whether it is a verification page)
    assert.equal(redirectedTo({ responseURL: 'https://fxg.jinritemai.com/captcha/page' }, undefined), 'https://fxg.jinritemai.com/captcha/page');
});

test('a followed redirect to a verification page is a wall for a page transport too: the answer\'s final URL is read the way an HTTP redirect is', () => {
    const request = 'https://fxg.jinritemai.com/api/stock/update';
    const wallOf = (r) => riskSignal({ status: r.status, headerNames: r.headerNames, redirectTo: redirectedTo(r, request) });
    // page shape (no `redirect` key: the XMLHttpRequest followed it): a verification path, a verification host
    for (const responseURL of ['https://fxg.jinritemai.com/captcha/page', 'https://verify.zijieapi.com/captcha/index.html', 'https://rmc.bytedance.com/verifycenter/captcha/v1']) {
        assert.equal(wallOf({ status: 200, headerNames: [], responseURL })?.kind, 'verification', responseURL);
    }
    // ordinary followed redirects are not walls
    for (const responseURL of ['https://fxg.jinritemai.com/ffa/mshop/homepage/index', 'https://fxg.jinritemai.com/login/common', `${request}?a_bogus=1`]) {
        assert.equal(wallOf({ status: 200, headerNames: [], responseURL }), null, responseURL);
    }
});

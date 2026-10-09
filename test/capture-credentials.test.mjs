import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutCredentials as fromCapture } from '../src/commands/capture.mjs';
import { dropped, isCredentialName, redactUrl, withoutCredentials, wordsOf } from '../src/redact.mjs';
import { URL_, runCapture } from './capture-helpers.mjs';

// The names of headers and query parameters stay; the VALUES of every one that carries a credential go. The first version dropped five
// header names (cookie, authorization, x-secsdk-csrf-token, x-csrftoken, x-tt-token) and nothing in URLs; a review found X-CSRF-Token,
// X-XSRF-TOKEN, X-Token, X-Auth-Token, X-Api-Key, x-tt-passport-csrf-token, msToken, a_bogus and access_token all kept.

test('which names carry a credential: a word CONTAINS token, csrf, xsrf, cookie, secret, signature or passport (and more, see R-06 below); or the name is a_bogus, verifyFp, fp', () => {
    for (const name of ['Cookie', 'cookie', 'Authorization', 'Proxy-Authorization', 'X-CSRF-Token', 'X-Csrftoken', 'x-secsdk-csrf-token', 'X-XSRF-TOKEN', 'X-Token', 'X-Auth-Token',
        'X-Api-Key', 'x-api_key', 'X-APIKEY', 'x-tt-passport-csrf-token', 'x-tt-token', 'X-Signature', 'X-Secret-Key', 'msToken', '__token', 'access_token', 'refresh_token',
        'a_bogus', 'A_Bogus', 'verifyFp', 'verifyfp', 'fp', 'FP', 'OAuth-Bearer', 'X-Passport', 'passport_id', 'xsrf', 'X-XSRF']) {
        assert.equal(isCredentialName(name), true, name);
    }
    for (const name of ['Content-Type', 'Accept', 'User-Agent', 'Origin', 'Referer', 'sec-ch-ua', 'X-Requested-With', 'page', 'sku', 'aavid', 'fpx', 'a_bogusx', '_bid', '_lid', 'appid', '']) {
        assert.equal(isCredentialName(name), false, name);
    }
    assert.equal(isCredentialName(undefined), false);
});

test('withoutCredentials keeps every name, drops the credential values to their length, and keeps a Referer without its credential query values', () => {
    const h = withoutCredentials({
        Cookie: 'sessionid=abc', 'X-CSRF-Token': 'tok3', 'x-tt-passport-csrf-token': 'p', Authorization: 'Bearer x', 'X-Api-Key': 'k',
        Accept: '*/*', 'Content-Type': 'application/json',
        Referer: 'https://fxg.jinritemai.com/a/b?tab=2&token=abcdef&fp=verify_1&aavid=42#top',
    });
    assert.deepEqual(h, {
        Cookie: '<dropped, 13 chars>', 'X-CSRF-Token': '<dropped, 4 chars>', 'x-tt-passport-csrf-token': '<dropped, 1 chars>', Authorization: '<dropped, 8 chars>', 'X-Api-Key': '<dropped, 1 chars>',
        Accept: '*/*', 'Content-Type': 'application/json',
        Referer: 'https://fxg.jinritemai.com/a/b?tab=2&token=<dropped, 6 chars>&fp=<dropped, 8 chars>&aavid=42#top',
    });
    assert.equal(fromCapture, withoutCredentials, 'capture still exports it (an existing test imports it from there)');
    assert.deepEqual(withoutCredentials(undefined), {});
    assert.equal(dropped(''), '<dropped, 0 chars>');
});

test('redactUrl: only the values of credential-named query parameters go; names, other parameters, path and fragment stay exactly as they were', () => {
    assert.equal(redactUrl('https://x.example/p/a?page=1&msToken=AAAA&a_bogus=BBBBB&verifyFp=verify_c&fp=verify_c&__token=cc&access_token=dd&aavid=42'),
        'https://x.example/p/a?page=1&msToken=<dropped, 4 chars>&a_bogus=<dropped, 5 chars>&verifyFp=<dropped, 8 chars>&fp=<dropped, 8 chars>&__token=<dropped, 2 chars>&access_token=<dropped, 2 chars>&aavid=42');
    assert.equal(redactUrl('https://x.example/p'), 'https://x.example/p', 'no query: unchanged');
    assert.equal(redactUrl('https://x.example/p?'), 'https://x.example/p?');
    assert.equal(redactUrl('https://x.example/p?token'), 'https://x.example/p?token', 'a bare name has no value to drop');
    assert.equal(redactUrl('https://x.example/token/csrf/a_bogus?q=1'), 'https://x.example/token/csrf/a_bogus?q=1', 'the path is not the query');
    assert.equal(redactUrl('https://x.example/p?access%5Ftoken=zz&a+b=1&x=%E4%BD%A0'), 'https://x.example/p?access%5Ftoken=<dropped, 2 chars>&a+b=1&x=%E4%BD%A0', 'an encoded name is decoded to be judged, and written back as it was; other values keep their encoding');
    assert.equal(redactUrl('https://x.example/p?tok=1&token=2&token=3#frag?token=9'), 'https://x.example/p?tok=1&token=<dropped, 1 chars>&token=<dropped, 1 chars>#frag?token=9', 'every repetition; the fragment is left alone');
    assert.equal(redactUrl('/relative?csrf=1'), '/relative?csrf=<dropped, 1 chars>');
    assert.equal(redactUrl(undefined), '');
    assert.equal(redactUrl('https://x.example/p?to%6Ben=abc&%66p=zz&ok=1'), 'https://x.example/p?to%6Ben=<dropped, 3 chars>&%66p=<dropped, 2 chars>&ok=1', 'a name that is only a credential word once decoded');
});

test('a recorded write: names and other values stay, credential header and URL values are gone, the Referer is redacted, the body is exactly as sent', async () => {
    const body = '{"password":"hunter2","csrf_token":"BODY-CSRF","token":"BODY-TOKEN","sku":1}';
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (page) => {
        page.pageSends('w', 'POST', URL_('/a/save?aavid=42&msToken=URL-MSTOKEN&a_bogus=URL-BOGUS&access_token=URL-ACCESS&_bid=ffa'), { extra: {
            postData: body,
            headers: { Cookie: 'sid=COOKIE-VALUE', Authorization: 'Bearer AUTH-VALUE', 'X-CSRF-Token': 'XCSRF-VALUE', 'X-XSRF-TOKEN': 'XSRF-VALUE', 'X-Token': 'XTOKEN-VALUE', 'X-Auth-Token': 'XAUTH-VALUE', 'X-Api-Key': 'APIKEY-VALUE', 'x-tt-passport-csrf-token': 'PASSPORT-VALUE', 'Content-Type': 'application/json',
                Referer: URL_('/page?sid=REFERER-SID&token=REFERER-TOKEN&fp=REFERER-FP') },
        } });
        await page.wait(30);
    }]);
    const b = r.result.blockedRaw[0];
    const text = JSON.stringify({ ...r.result, blockedRaw: undefined });
    for (const secret of ['COOKIE-VALUE', 'AUTH-VALUE', 'XCSRF-VALUE', 'XSRF-VALUE', 'XTOKEN-VALUE', 'XAUTH-VALUE', 'APIKEY-VALUE', 'PASSPORT-VALUE', 'URL-MSTOKEN', 'URL-BOGUS', 'URL-ACCESS', 'REFERER-TOKEN', 'REFERER-FP']) {
        assert.equal(JSON.stringify(b).includes(secret), false, `${secret} is in the recorded request`);
        assert.equal(text.includes(secret), false, `${secret} is elsewhere in the result`);
        assert.equal(r.err.includes(secret), false, `${secret} is on the terminal`);
    }
    // names and the harmless values stay
    assert.deepEqual(Object.keys(b.headers).sort(), ['Authorization', 'Content-Type', 'Cookie', 'Referer', 'X-Api-Key', 'X-Auth-Token', 'X-CSRF-Token', 'X-Token', 'X-XSRF-TOKEN', 'x-tt-passport-csrf-token']);
    assert.equal(b.headers['Content-Type'], 'application/json');
    assert.match(b.url, /^https:\/\/fxg\.jinritemai\.com\/a\/save\?aavid=42&msToken=<dropped, 11 chars>&a_bogus=<dropped, 9 chars>&access_token=<dropped, 10 chars>&_bid=ffa$/);
    assert.equal(b.headers.Referer, 'https://fxg.jinritemai.com/page?sid=REFERER-SID&token=<dropped, 13 chars>&fp=<dropped, 10 chars>');
    // the body is recorded as sent (decision: it is what capture exists to learn; the file is kept outside the repository)
    assert.equal(b.postData, body);
    // the groups still name the query and body fields
    assert.deepEqual(r.result.blocked[0].queryKeys, ['_bid', 'a_bogus', 'aavid', 'access_token', 'msToken']);
    assert.deepEqual(r.result.blocked[0].bodyKeys, ['csrf_token', 'password', 'sku', 'token']);
});

test('--with-values: request headers get the same treatment; the URL stays whole (that option exists to keep values)', async () => {
    const r = await runCapture(['--seconds', '2', '--with-values'], [async (page) => {
        page.pageSends('r', 'GET', URL_('/a/read?msToken=KEEP-ME&x=1'), { noPause: true, extra: { headers: { 'X-Token': 'HEADER-TOKEN', Accept: '*/*' } } });
        await page.wait(30);
    }]);
    assert.equal(r.result.raw[0].requestHeaders['X-Token'], '<dropped, 12 chars>');
    assert.equal(r.result.raw[0].requestHeaders.Accept, '*/*');
    assert.equal(r.result.raw[0].url, URL_('/a/read?msToken=KEEP-ME&x=1'));
});

// ---- R-06: the rule is by whole words, so business names that merely contain "auth" keep their values, and the names the first rule missed are dropped

test('R-06: wordsOf splits at anything that is not a letter or a digit and inside camelCase', () => {
    assert.deepEqual(wordsOf('msToken'), ['ms', 'token']);
    assert.deepEqual(wordsOf('x-secsdk-csrf-token'), ['x', 'secsdk', 'csrf', 'token']);
    assert.deepEqual(wordsOf('needSingleVideoAuth'), ['need', 'single', 'video', 'auth']);
    assert.deepEqual(wordsOf('onlyNeedSystemAuthCancelTotal'), ['only', 'need', 'system', 'auth', 'cancel', 'total']);
    assert.deepEqual(wordsOf('author_id'), ['author', 'id']);
    assert.deepEqual(wordsOf('OAuth-Bearer'), ['o', 'auth', 'bearer']);
    assert.deepEqual(wordsOf('APIKey'), ['api', 'key']);
    assert.deepEqual(wordsOf('a.b/c d'), ['a', 'b', 'c', 'd']);
    assert.deepEqual(wordsOf(undefined), []);
});

test('R-06: author_id, needSingleVideoAuth, onlyNeedSystemAuthCancelTotal, qc-auth and other business names that contain "auth" keep their values; the names the first rule missed lose theirs', () => {
    for (const name of ['author_id', 'authorId', 'needSingleVideoAuth', 'onlyNeedSystemAuthCancelTotal', 'qc-auth', 'authority', 'auth', 'AuthType', 'author', 'session', 'id', 'key', 'api', 'code', 'sid', 's_v_web_id', 'X-Sign', 'ticker', 'pwdless']) {
        assert.equal(isCredentialName(name), false, `${name} is a business name: its value stays`);
    }
    for (const name of ['X-Session-Id', 'session_id', 'sessionId', 'JSESSIONID', 'ticket', 'sso_ticket', 'jwt', 'X-JWT', 'pwd', 'user_pwd', 'apikey', 'apiKey', 'api-key', 'API_KEY', 'auth_key', 'authCode', 'auth-code', 'OAuth',
        'oauth_signature', 'password', 'newPassword', 'passwd', 'bearer', 'x-token', 'tokens', 'msToken', 'x-secsdk-csrf-token', 'sso_login_info_token', 'Set-Cookie', 'proxy-authorization']) {
        assert.equal(isCredentialName(name), true, `${name} carries a credential: its value goes`);
    }
    assert.equal(redactUrl('https://x.example/p?author_id=123&needSingleVideoAuth=1&session_id=SS&ticket=TT&pwd=PP&x=1'),
        'https://x.example/p?author_id=123&needSingleVideoAuth=1&session_id=<dropped, 2 chars>&ticket=<dropped, 2 chars>&pwd=<dropped, 2 chars>&x=1');
    assert.deepEqual(withoutCredentials({ 'qc-auth': 'business', 'X-Session-Id': 'abc' }), { 'qc-auth': 'business', 'X-Session-Id': '<dropped, 3 chars>' });
});

test('R-06: the password of user:password@ in a URL is dropped (the user stays), also in a Referer; a lone @ or an @ in the query is not userinfo; ; separates parameters like &', () => {
    assert.equal(redactUrl('https://alice:hunter2@host.example/p?x=1'), 'https://alice:<dropped, 7 chars>@host.example/p?x=1');
    assert.equal(redactUrl('https://alice@host.example/p'), 'https://alice@host.example/p');
    assert.equal(redactUrl('https://host.example/p?email=a@b.c&x=1'), 'https://host.example/p?email=a@b.c&x=1');
    assert.equal(redactUrl('https://host.example/p@q:r?x=1'), 'https://host.example/p@q:r?x=1', 'an @ after the host is not userinfo');
    assert.equal(redactUrl('https://x.example/p?a=1;token=zz&b=2;msToken=yy'), 'https://x.example/p?a=1;token=<dropped, 2 chars>&b=2;msToken=<dropped, 2 chars>');
    assert.equal(withoutCredentials({ Referer: 'https://bob:s3cret@host.example/a?b=1&fp=9' }).Referer, 'https://bob:<dropped, 6 chars>@host.example/a?b=1&fp=<dropped, 1 chars>');
});

test('R-06: a canary in every place the rule covers never reaches the recording or the terminal — url, Referer, userinfo, headers of every kind', async () => {
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (page) => {
        page.pageSends('w', 'POST', 'https://alice:USERINFO-PASS@fxg.jinritemai.com/a/save?author_id=77&session_id=CANARY-SESSION&ticket=CANARY-TICKET;jwt=CANARY-JWT&pwd=CANARY-PWD', { extra: {
            postData: '{"sku":1}',
            headers: { 'X-Session-Id': 'CANARY-XSESSION', 'X-JWT': 'CANARY-XJWT', 'qc-auth': 'business-value', Referer: 'https://bob:REFERER-PASS@fxg.jinritemai.com/p?ticket=CANARY-RT&author_id=5' },
        } });
        await page.wait(30);
    }]);
    const text = JSON.stringify(r.result) + r.err;
    for (const canary of ['USERINFO-PASS', 'CANARY-SESSION', 'CANARY-TICKET', 'CANARY-JWT', 'CANARY-PWD', 'CANARY-XSESSION', 'CANARY-XJWT', 'REFERER-PASS', 'CANARY-RT']) assert.equal(text.includes(canary), false, canary);
    const b = r.result.blockedRaw[0];
    assert.match(b.url, /^https:\/\/alice:<dropped, 13 chars>@fxg\.jinritemai\.com\/a\/save\?author_id=77&session_id=<dropped, 14 chars>&ticket=<dropped, 13 chars>;jwt=<dropped, 10 chars>&pwd=<dropped, 10 chars>$/);
    assert.equal(b.headers['qc-auth'], 'business-value');
    assert.equal(b.headers.Referer, 'https://bob:<dropped, 12 chars>@fxg.jinritemai.com/p?ticket=<dropped, 9 chars>&author_id=5');
});

test('a released request is named on the terminal and in notFailed by host and path only — never with its query', async () => {
    const WRITE = { postData: '{"sku":1}' };
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [
        async (page) => { page.chrome.failFor.add('fetch-w1'); },
        async (page) => { page.pageSends('w1', 'POST', URL_('/stock/update?aavid=42&token=SECRET-TOKEN&keep=1'), { extra: WRITE }); await page.wait(30); },
    ]);
    const line = r.err.split('\n').find((l) => l.startsWith('[RELEASED] POST'));
    assert.ok(line, r.err);
    assert.doesNotMatch(line, /\?|aavid|SECRET-TOKEN|keep=1/, 'the [RELEASED] line carries no query');
    assert.deepEqual(Object.keys(r.result.blockWrites.notFailed[0]).sort(), ['error', 'host', 'method', 'path'], 'notFailed has host and path, no url');
    assert.doesNotMatch(r.err, /SECRET-TOKEN/);
});

test('a credential value that itself contains a ";" does not leak its tail: after a credential name the rest of that &-part is dropped, names kept', () => {
    assert.equal(redactUrl('https://x.example/p?cookie=a=1;b=2&x=3'), 'https://x.example/p?cookie=<dropped, 3 chars>;b=<dropped, 1 chars>&x=3');
    assert.equal(redactUrl('https://x.example/p?x=1;token=zz;rest;more=9&y=2'), 'https://x.example/p?x=1;token=<dropped, 2 chars>;<dropped, 4 chars>;more=<dropped, 1 chars>&y=2');
    assert.equal(redactUrl('https://x.example/p?a=1;b=2&c=3'), 'https://x.example/p?a=1;b=2&c=3', 'no credential name: nothing changes');
    assert.equal(withoutCredentials({ Referer: 'https://h.example/a?session_id=abc;def&keep=1' }).Referer, 'https://h.example/a?session_id=<dropped, 3 chars>;<dropped, 3 chars>&keep=1');
});

test('records F6: a file that holds bodies, headers and values says so in its first key (sensitive) — the terminal and the help warn, the file itself did not; a names-only run has no such key', async () => {
    const write = { extra: { postData: '{"password":"x"}' } };
    const armed = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (page) => { page.pageSends('w1', 'POST', URL_('/a/save'), write); await page.wait(20); }]);
    assert.match(String(armed.result.sensitive), /^this file holds request bodies, headers and URLs as Chrome handed them over .*keep it out of any repository, and do not share or publish it$/);
    assert.equal(Object.keys(armed.result)[0], 'sensitive', 'the first thing a reader of the file sees');
    const values = await runCapture(['--seconds', '2', '--with-values'], [async () => {}]);
    assert.match(String(values.result.sensitive), /keep it out of any repository/);
    const names = await runCapture(['--seconds', '2'], [async () => {}]);
    assert.equal(names.result.sensitive, undefined, 'a names-only run holds no values: nothing to warn about');
    const interrupted = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (page, ms, { interrupt }) => { await interrupt(); }]);
    assert.ok(interrupted.result.sensitive, 'also in a run that was interrupted');
});

// ---- records F7: wordsOf was quadratic on a long run of capital letters

// The first version, kept as the reference: two regular expressions, the second of which backtracks from every start of a capital run that is not followed by a lower-case letter.
const oldWordsOf = (name) => String(name ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

test('records F7: wordsOf takes time in proportion to the name — a 100 kB run of capitals in a header name or a query parameter name stalled the run for 6 s (and 200 kB for 26 s) inside the handler that answers paused requests', () => {
    const big = 'A'.repeat(100_000);
    const t0 = Date.now();
    assert.deepEqual(wordsOf(big), [big.toLowerCase()]);
    assert.ok(Date.now() - t0 < 1000, `wordsOf of 100 kB of capitals took ${Date.now() - t0} ms`);
    const t1 = Date.now();
    assert.equal(isCredentialName(big), false);
    assert.equal(redactUrl(`https://h/p?${big}=1&msToken=x`).endsWith('msToken=<dropped, 1 chars>'), true);
    assert.deepEqual(Object.keys(withoutCredentials({ [big]: 'v', Cookie: 'c' })), [big, 'Cookie']);
    assert.ok(Date.now() - t1 < 2000, `the same in a URL and in headers took ${Date.now() - t1} ms`);
    // other shapes that used to be slow: capitals broken by a single lower-case letter, digits, separators
    const t2 = Date.now();
    wordsOf('Ab'.repeat(50_000));
    wordsOf(`${'A'.repeat(50_000)}1${'B'.repeat(50_000)}-`);
    wordsOf('aB'.repeat(50_000));
    assert.ok(Date.now() - t2 < 1000, `${Date.now() - t2} ms`);
});

test('records F7: the linear wordsOf gives the words the first version gave — every string over a small alphabet up to length 7, and a few thousand random longer ones', () => {
    const alphabet = ['a', 'b', 'A', 'B', 'C', '1', '_', '-', ' ', 'É', 'x', 'Y'];
    let checked = 0;
    const visit = (prefix, depth) => {
        assert.deepEqual(wordsOf(prefix), oldWordsOf(prefix), JSON.stringify(prefix));
        checked += 1;
        if (depth === 0) return;
        for (const ch of alphabet.slice(0, depth > 4 ? 5 : alphabet.length)) visit(prefix + ch, depth - 1);
    };
    visit('', 7);
    let seed = 12345;
    const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
    const real = ['msToken', 'X-CSRF-Token', 'x-tt-passport-csrf-token', 'OAuth', 'needSingleVideoAuth', 'onlyNeedSystemAuthCancelTotal', 'author_id', 'sessionID', 'JSESSIONID', 'APIKey', 'XMLHttpRequest', 'a_bogus', 'verifyFp', 'HTTPServer2Go', 'ABCdef', 'aBCDeF'];
    for (const name of real) { assert.deepEqual(wordsOf(name), oldWordsOf(name), name); checked += 1; }
    for (let i = 0; i < 4000; i += 1) {
        let text = '';
        for (let k = next() % 40; k > 0; k -= 1) text += alphabet[next() % alphabet.length];
        assert.deepEqual(wordsOf(text), oldWordsOf(text), JSON.stringify(text));
        checked += 1;
    }
    assert.ok(checked > 20000, `${checked} strings compared`);
    assert.deepEqual(wordsOf(undefined), []);
    assert.deepEqual(wordsOf(null), []);
    assert.deepEqual(wordsOf(12345), ['12345']);
});

test('records F10 (mutant Y01): a header named "referer" in lower case (HTTP/2 names are) keeps its address minus credential query values, like "Referer"', () => {
    for (const name of ['Referer', 'referer', 'REFERER']) {
        const h = withoutCredentials({ [name]: 'https://h/p?a=1&msToken=SECRET&b=2', 'x-other': 'https://h/p?msToken=keep' });
        assert.equal(h[name], 'https://h/p?a=1&msToken=<dropped, 6 chars>&b=2', name);
        assert.equal(h['x-other'], 'https://h/p?msToken=keep', 'another header that holds an address is not rewritten');
    }
});

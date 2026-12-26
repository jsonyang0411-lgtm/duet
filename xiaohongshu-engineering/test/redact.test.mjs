import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactString } from '../src/redact.mjs';
import { normalizeSession, sessionFromFile } from '../src/session.mjs';
import { main } from '../src/cli.mjs';

test('access tokens, session cookies and signing headers are masked', () => {
    assert.equal(redactString('token AT-68c5170482084abcdef expired'), 'token AT-… expired');
    assert.equal(redactString('a1=0198abcd0198abcd0198abcd; other'), 'a1=…; other');
    assert.match(redactString('cookie: a1=xxxxxxxxxx; access-token-ark.xiaohongshu.com=AT-longvalue123'), /cookie: …/);
    assert.equal(redactString('X-S-Common: 2UQAPsHCPUIjqArjabcdefgh'), 'X-S-Common: …');
assert.match(redactString('Authorization=AT-abcdef1234'), /Authorization=(AT-)?…/); // masked either way, no full token
});

test('a cookie under a name nobody listed is masked once the session is loaded (exact values, not just patterns)', () => {
    const leak = 'abRequestId=Zq9xK2mPvL8sT4wB failed';
    assert.equal(redactString(leak), leak, 'before any session is registered only the pattern list applies');
    normalizeSession({ cookie: 'abRequestId=Zq9xK2mPvL8sT4wB; unread=%7B%22ub%22%3A%22abc123456789%22%7D; short=1', b1: 'FINGERPRINT-b1-0123456789', accessToken: 'AT-ACCESS0123456789' });
    assert.equal(redactString(leak), 'abRequestId=… failed');
    assert.equal(redactString('fp FINGERPRINT-b1-0123456789 here'), 'fp … here');
    assert.equal(redactString('decoded {"ub":"abc123456789"}'), 'decoded …', 'the URI-decoded value is masked too, whole');
    assert.equal(redactString('short=1 and ark stay'), 'short=1 and ark stay', 'values under 8 characters are not credential-grade and are left alone');
});

test('a --session-file that is not JSON does not quote any of its content in the error', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-redact-'));
    const f = path.join(dir, 'broken.json');
    // b1 is not covered by any pattern, and it sits right where JSON.parse's message would quote it
    fs.writeFileSync(f, '{"cookie":"x", "b1": FINGERPRINT-b1-UNLISTED-0123456789 }');
    assert.throws(() => sessionFromFile(f), (e) => {
        const all = `${e.message} ${e.hint}`;
        return e.code === 'USAGE' && /not valid JSON/.test(all) && !/FINGERPRINT|UNLISTED|b1/.test(all);
    });
});

test('through the CLI: a broken session file and a failing read print nothing of the file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-redact-'));
    const f = path.join(dir, 'broken.json');
    fs.writeFileSync(f, '{"cookie":"a1=SECRETCOOKIE0123456789", "accessToken": SECRETTOKEN0123456789');
    let err = '';
    const code = await main(['items', '--transport', 'http', '--session-file', f], { stdout: { write() {} }, stderr: { write: (s) => { err += s; } }, env: {} });
    assert.equal(code, 2);
    assert.doesNotMatch(err, /SECRET/);
});

test('ordinary text and non-strings pass through', () => {
    assert.equal(redactString('the campaign 123 was not found'), 'the campaign 123 was not found');
    assert.equal(redactString(undefined), undefined);
    assert.equal(redactString(42), 42);
});

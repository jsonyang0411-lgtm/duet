import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

// An option that picks a table entry (--type, --view, --bid, --goal) accepts only the table's OWN entries: a text that happens to be
// a name every object inherits ("constructor", "__proto__", "toString") is a usage error raised before any transport exists. These
// four commands (materials, uni-campaigns, campaigns) used the `in` operator, which let such a text through to a transport that was
// already made — and to an INTERNAL error for uni-campaigns.

async function refuse(argv) {
    let made = 0;
    const err = [];
    const code = await main(['qianchuan', ...argv], {
        stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {},
        makeTransport: () => { made += 1; return { close() {}, async request() { throw new Error('nothing may be sent'); }, async evaluate() { return { aavid: '1' }; } }; },
    });
    return { code, made, err: err.join('') };
}

test('a prototype key is not a table entry: --type / --view / --bid / --goal refuse it as a usage error, no transport made', async () => {
    const cases = [
        [['materials', '--type'], '--type must be video, image or audio'],
        [['uni-campaigns', '--view'], '--view must be product, shop or all'],
        [['uni-campaigns', '--bid'], '--bid must be custom, nobid or all'],
        [['campaigns', '--goal'], '--goal must be live or product'],
    ];
    for (const [argv, words] of cases) {
        for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
            const r = await refuse([...argv, key]);
            assert.equal(r.code, 2, `${argv.join(' ')} ${key}: ${r.err}`);
            assert.equal(r.made, 0, `${argv.join(' ')} ${key}: a transport was made`);
            assert.ok(r.err.includes(words), `${argv.join(' ')} ${key}: ${r.err}`);
        }
    }
});

test('the table\'s own entries still pass the check (nothing was tightened beyond the prototype keys)', async () => {
    for (const argv of [['materials', '--type', 'video'], ['materials', '--type', 'image'], ['uni-campaigns', '--view', 'shop'], ['uni-campaigns', '--bid', 'nobid'], ['campaigns', '--goal', 'product']]) {
        let made = 0;
        const err = [];
        await main(['qianchuan', ...argv], {
            stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {},
            makeTransport: () => { made += 1; return { close() {}, async request() { throw new Error('probe: nothing is sent'); }, async evaluate() { return { aavid: '1' }; } }; },
        });
        assert.equal(made, 1, `${argv.join(' ')} got past its usage checks and made its transport`);
        assert.doesNotMatch(err.join(''), /\[USAGE\]/, argv.join(' '));
    }
});

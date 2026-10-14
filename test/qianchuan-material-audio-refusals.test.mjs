import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { targetsOf as deleteTargets } from '../src/commands/qianchuan/material-delete.mjs';
import { targetOf as renameTarget } from '../src/commands/qianchuan/material-rename.mjs';
import { specOf as tagsSpec } from '../src/commands/qianchuan/material-tags-set.mjs';

// `--type audio` for the commands that read, rename, tag or delete ONE material: the saved page code has no such request for an audio (media-spec-A 5.1, media-spec-B 5A: the audio library has
// only the list and the bind), so each of them refuses the type as a usage error, in the tool's words, before any transport exists and before anything else about the arguments is looked at —
// the type check is the first one, as it was for a type that is not one of the libraries.

const WORDS = '--type audio: no such request exists in the page code; the audio library cannot be changed from the tool';

async function refuse(argv) {
    let made = 0;
    const err = [];
    const code = await main(['qianchuan', ...argv], {
        stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {},
        makeTransport: () => { made += 1; return { close() {}, async request() { throw new Error('nothing may be sent'); }, async evaluate() { return { aavid: '1' }; } }; },
    });
    return { code, made, err: err.join('') };
}

const CASES = [
    ['material-detail', ['--type', 'audio', '--id', '1000000000000000123']],
    ['material-rename', ['--type', 'audio', '--id', '1000000000000000123', '--to', '新名']],
    ['material-tags-set', ['--type', 'audio', '--id', '1000000000000000123', '--add', '标签']],
    ['material-delete', ['--type', 'audio', '--id', '1000000000000000123']],
];

test('each of the four commands refuses --type audio with the reason, exit 2, no transport made — with --execute too', async () => {
    for (const [command, argv] of CASES) {
        for (const extra of [[], ['--execute']].filter((x) => x.length === 0 || command !== 'material-detail')) {
            const r = await refuse([command, ...argv, ...extra]);
            assert.equal(r.code, 2, `${command} ${extra.join(' ')}: ${r.err}`);
            assert.equal(r.made, 0, `${command}: a transport was made`);
            assert.ok(r.err.includes(WORDS), `${command}: ${r.err}`);
            assert.match(r.err, command === 'material-detail' ? /qianchuan materials --type audio/ : /asset-upload-audio/, command);
        }
    }
});

test('the type is the first thing looked at: nothing else about the arguments is checked before it (no id, an agreement that does not exist, an id that is not digits)', async () => {
    for (const argv of [
        ['material-detail', '--type', 'audio'], ['material-detail', '--type', 'audio', '--id', 'not-digits'],
        ['material-rename', '--type', 'audio'], ['material-rename', '--type', 'audio', '--agreement', '/nonexistent/agreement.json'],
        ['material-tags-set', '--type', 'audio'], ['material-tags-set', '--type', 'audio', '--agreement', '/nonexistent/agreement.json'], ['material-tags-set', '--type', 'audio', '--id', '1', '--clear'],
        ['material-delete', '--type', 'audio'], ['material-delete', '--type', 'audio', '--agreement', '/nonexistent/agreement.json'],
    ]) {
        const r = await refuse(argv);
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(WORDS), `${argv.join(' ')}: ${r.err}`);
        assert.equal(r.made, 0, argv.join(' '));
    }
});

test('the parsing functions of the three write commands refuse it too, as a usage error', () => {
    for (const call of [() => renameTarget({ type: 'audio', id: '1', to: 'x' }), () => deleteTargets({ type: 'audio', id: '1' }), () => tagsSpec({ type: 'audio', id: '1', add: 'a' })]) {
        assert.throws(call, (err) => err.code === 'USAGE' && err.exitCode === 2 && err.message.includes(WORDS));
    }
});

test('a type that is not a library at all still gets the old message, and video, image and atlas are as they were', async () => {
    for (const [command, extra] of [['material-detail', ['--id', '1']], ['material-rename', ['--id', '1', '--to', 'x']], ['material-tags-set', ['--id', '1', '--add', 'a']], ['material-delete', ['--id', '1']]]) {
        const r = await refuse([command, '--type', 'gif', ...extra]);
        assert.equal(r.code, 2, command);
        assert.match(r.err, /--type must be video, image or atlas/, command);
        assert.ok(!r.err.includes('no such request exists'), command);
    }
});

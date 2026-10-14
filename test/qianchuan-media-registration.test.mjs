import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_COMMANDS, main } from '../src/cli.mjs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';

// The two upload commands are in the 千川 command table the way their neighbours are (asset-upload-image, asset-create-atlas): reachable as `dy qianchuan <name>`, WRITE commands (they take
// --execute), with their help, and the dispatcher hands them the real modules. Nothing is sent: --help and a preview of a file that does not exist make no transport.

test('asset-upload-video and asset-upload-audio are registered under qianchuan as write commands with the modules that implement them', () => {
    assert.equal(SITE_COMMANDS.qianchuan['asset-upload-video'], video);
    assert.equal(SITE_COMMANDS.qianchuan['asset-upload-audio'], audio);
    for (const module of [video, audio]) {
        assert.equal(typeof module.run, 'function');
        assert.equal(typeof module.help, 'string');
        assert.ok(Object.hasOwn(module.options, 'execute'), 'a write command takes --execute');
        assert.ok(Object.hasOwn(module.options, 'file') && Object.hasOwn(module.options, 'until'));
    }
});

test('the dispatcher prints their help and refuses a missing file as a usage error before any transport', async () => {
    for (const name of ['asset-upload-video', 'asset-upload-audio']) {
        let out = '';
        let made = 0;
        const code = await main(['qianchuan', name, '--help'], { stdout: { write: (s) => { out += s; } }, stderr: { write() {} }, env: {}, makeTransport: () => { made += 1; throw new Error('no transport for --help'); } });
        assert.equal(code, 0, name);
        assert.match(out, new RegExp(`^dy qianchuan ${name} `), name);
        assert.equal(made, 0, name);
        let err = '';
        const usage = await main(['qianchuan', name, '--file', '/nonexistent/file.bin'], { stdout: { write() {} }, stderr: { write: (s) => { err += s; } }, env: {}, makeTransport: () => { made += 1; throw new Error('no transport'); } });
        assert.equal(usage, 2, name);
        assert.match(err, /cannot be read/, name);
        assert.equal(made, 0, name);
    }
});

test('the qianchuan command list names both', async () => {
    let out = '';
    await main(['qianchuan', '--help'], { stdout: { write: (s) => { out += s; } }, stderr: { write() {} }, env: {} });
    assert.match(out, /asset-upload-video/);
    assert.match(out, /asset-upload-audio/);
});

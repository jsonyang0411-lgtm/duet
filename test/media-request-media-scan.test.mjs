import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './scan-helpers.mjs';

// REVIEW FINDING S-10 (low): the raw-bytes way of the page transport (PageTransport.requestMedia) can POST up to 20 MiB, with headers of its choosing, to the VOD hosts or to any host under the
// suffix list. It refuses a transport that was not made for a run started with --execute, but nothing fenced it to the two upload commands: a later command could have called it without a test
// noticing. This scan, in the style of the FORGES_BRAND scan of the write commands, holds it: in the code of src/ and bin/ (comments and the inside of strings left out), `requestMedia` and the
// page function `mediaRequest` are named only where they are defined (src/transport.mjs) and where the one flow of the two upload commands calls requestMedia
// (src/commands/qianchuan/media-upload-common.mjs).

const ROOT = path.resolve(import.meta.dirname, '..');
const DEFINES = 'src/transport.mjs';
const CALLS = 'src/commands/qianchuan/media-upload-common.mjs';

function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith('.mjs') ? [path.join(dir, d.name)] : []));
}

/** What is wrong under `root`: a module outside `allowed` that names requestMedia (or, for the page function, mediaRequest) in its code. */
export function mediaSendProblems(root, { defines = DEFINES, calls = CALLS } = {}) {
    const problems = [];
    for (const dir of ['src', 'bin']) {
        if (!fs.existsSync(path.join(root, dir))) continue;
        for (const file of walk(path.join(root, dir))) {
            const relative = path.relative(root, file).split(path.sep).join('/');
            const code = stripComments(fs.readFileSync(file, 'utf8'), { blankStrings: true });
            if (/\brequestMedia\b/.test(code) && relative !== defines && relative !== calls) problems.push(`${relative} names requestMedia: only ${calls} may call it (and ${defines} defines it)`);
            if (/\bmediaRequest\b/.test(code) && relative !== defines) problems.push(`${relative} names the page function mediaRequest: only ${defines} defines it`);
        }
    }
    return problems;
}

function tree(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-media-scan-'));
    for (const [name, source] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), source);
    }
    return root;
}

test('in the code of this repository only the flow of the two upload commands calls requestMedia, and only the transport names the page function', () => {
    assert.deepEqual(mediaSendProblems(ROOT), []);
    assert.ok(fs.readFileSync(path.join(ROOT, CALLS), 'utf8').includes('requestMedia'), 'the one caller is still where the scan expects it');
    assert.ok(fs.readFileSync(path.join(ROOT, DEFINES), 'utf8').includes('requestMedia'), 'and the definition');
});

test('the scan finds a stray caller — a command, a helper of src/, a computed member, an import of the page function — and is not fooled by a word in a comment or a message', () => {
    const cases = {
        'a command that calls it': [{ 'src/commands/qianchuan/x.mjs': 'export async function run(opts, ctx) { const t = ctx.t; return t.requestMedia({}); }\n' }, [/x\.mjs names requestMedia/]],
        'a helper of src/': [{ 'src/helper.mjs': 'export const send = (t, r) => t.requestMedia(r);\n' }, [/helper\.mjs names requestMedia/]],
        'the page function imported by another module': [{ 'src/y.mjs': "import { mediaRequest } from './transport.mjs';\nexport const f = mediaRequest;\n" }, [/y\.mjs names the page function mediaRequest/]],
        'a call in a template expression': [{ 'src/z.mjs': 'export const f = (t) => `${t.requestMedia({})}`;\n' }, [/z\.mjs names requestMedia/]],
        'bin/': [{ 'bin/tool.mjs': 'await t.requestMedia({});\n' }, [/tool\.mjs names requestMedia/]],
        'the definition and the one flow are allowed': [{ 'src/transport.mjs': 'export function mediaRequest() {}\nclass T { async requestMedia() {} }\n', 'src/commands/qianchuan/media-upload-common.mjs': 'await t.requestMedia(r);\n' }, []],
        'a word in a comment or in a message is not a call': [{ 'src/m.mjs': "// requestMedia is the way the upload sends\nexport const msg = 'needs requestMedia and mediaRequest';\nexport const t = `see requestMedia`;\n" }, []],
        'a longer name is another name': [{ 'src/n.mjs': 'export const a = mediaRequestProblem;\nexport const b = requestMediaOnce;\n' }, []],
    };
    for (const [label, [files, expected]] of Object.entries(cases)) {
        const root = tree(files);
        try {
            const problems = mediaSendProblems(root);
            assert.equal(problems.length, expected.length, `${label}: ${JSON.stringify(problems)}`);
            expected.forEach((match, i) => assert.match(problems[i], match, label));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    }
});

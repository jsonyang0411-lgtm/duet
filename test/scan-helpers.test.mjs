import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripComments } from './scan-helpers.mjs';

// The comment stripper both static scans use (test/scan-helpers.mjs): it reads source the way JavaScript does, so what it leaves is the code — the scans look for names in it.

test('comments go, in every place they can be: block, line, at the end of a line, inside a function', () => {
    assert.equal(stripComments('a /* b */ c'), 'a  c');
    assert.equal(stripComments('a // b\nc'), 'a \nc');
    assert.equal(stripComments('x(1, /* y */ 2) // z\nw'), 'x(1,  2) \nw');
    assert.equal(stripComments('/** doc\n * more */\nconst a = 1;'), '\nconst a = 1;');
    assert.equal(stripComments('// only a comment'), '');
    assert.equal(stripComments('a /* unterminated'), 'a ');
});

test('a /* or // inside a string, a template or a regular expression is not a comment, and what follows it is still code (F-04)', () => {
    const keep = [
        "const accept = 'application/json, text/plain, */*'; fetch(u); /* real */",
        "const glob = '/api/*'; fetch(u); /* real */",
        'const glob = "/api/*"; fetch(u); /* real */',
        'const t = `${x}//y`; fetch(u);',
        'const t = `a /* b ${x} c */ d`; fetch(u); /* real */',
        'const re = /a\\/*b/; fetch(u); /* real */',
        'const re = /[/*]/g; fetch(u); /* real */',
        "const url = 'https://x.test//y'; fetch(u);",
        "const s = 'it\\'s /* not */ a comment'; fetch(u); /* real */",
        "x = a / b; y = c /* real */ / d; fetch(u);",
        'return /re/.test(s); /* real */',
    ];
    for (const source of keep) {
        const out = stripComments(source);
        assert.match(out, /fetch\(u\)|return \/re\/\.test\(s\);/, source);
        assert.doesNotMatch(out, /real/, source);
    }
    // the strings themselves are kept: the scans read import specifiers and computed member names out of them
    assert.match(stripComments("import x from 'node:https'; // the network"), /from 'node:https';/);
    assert.match(stripComments("const a = 'a /* b */ c';"), /'a \/\* b \*\/ c'/);
    // a line comment that mentions a block comment opener does not open one
    assert.equal(stripComments('// the tests are test/*.test.mjs\nfetch(u);\n/* end */'), '\nfetch(u);\n');
    // a template expression may hold a template and braces of its own
    assert.match(stripComments('const t = `${ {a: `x${1}`}.a } // still text`; fetch(u); // gone'), /fetch\(u\); $/);
});

test('blankStrings: the inside of strings, templates and regular expressions is blanked, the code and the quotes stay — a name in a message is not a name in the code', () => {
    const code = stripComments("throw new Error('could not fetch the list'); const t = `will fetch ${fetch}`; const r = /fetch/; fetch(u); // fetch", { blankStrings: true });
    assert.doesNotMatch(code.replace(/\$\{fetch\}/, ''), /could|will|\/fetch\//, 'the words of the strings are gone');
    assert.equal((code.match(/\bfetch\b/g) ?? []).length, 2, 'the two that are code (inside ${ } and the call) are left');
    assert.match(code, /throw new Error\('\s+'\);/);
    assert.equal(stripComments("a = 'x\\ny';\nb", { blankStrings: true }).includes('\n'), true);
    assert.equal(stripComments("import a from 'node:https';", { blankStrings: true }), "import a from '          ';");
});

// What the static scans of the command modules (write-command.test.mjs, identity-guard.test.mjs) share: the source text without its comments. Not a test file (no
// ".test." in the name).
//
// A comment is found by reading the source the way JavaScript does, not by a pattern: a `/*` or a `//` inside a string, a template literal or a regular expression is
// not a comment (F-04: `'application/json, text/plain, */*'`, a glob like '/api/*', `${x}//y`, /a\/*b/ and a line comment that mentions `test/*.test.mjs` each
// used to hide the code after them from the scan). Strings, templates and regular expressions are kept as they are — the scans look at them too (a quoted import
// specifier, a computed member name) — only comments are taken out.

/** Whether a `/` after this text begins a regular expression (after an operator, a bracket, a separator or a keyword) rather than a division (after a value). */
function regexMayFollow(before) {
    const tail = before.replace(/\s+$/, '');
    if (tail === '') return true;
    const last = tail[tail.length - 1];
    if ('(,=:[!&|?{};+-*%<>~^'.includes(last)) return true;
    return /(?:^|[^\w$.])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|else|do|yield|await)$/.test(tail);
}

/**
 * The source text without its comments (see above). With `blankStrings` the inside of every string, template text and regular expression is blanked to spaces as
 * well (the quotes stay): what is left is the code, for a scan that looks for a NAME (`fetch`) and must not be fooled by a word in a message.
 */
export function stripComments(text, { blankStrings = false } = {}) {
    let out = '';
    let i = 0;
    const n = text.length;
    // a character of a string, a template's text or a regular expression: as it is, or blanked
    const literal = (raw) => { out += blankStrings ? raw.replace(/[^\n]/g, ' ') : raw; };
    // a template literal: its text, and the code inside each `${ ... }`, which is scanned as code again (and may hold templates of its own)
    const template = () => {
        out += text[i]; // the opening backtick
        i += 1;
        while (i < n) {
            const c = text[i];
            if (c === '\\') { literal(text.slice(i, i + 2)); i += 2; continue; }
            if (c === '`') { out += c; i += 1; return; }
            if (c === '$' && text[i + 1] === '{') {
                out += '${';
                i += 2;
                code(true);
                continue;
            }
            literal(c);
            i += 1;
        }
    };
    const quoted = (quote) => {
        out += text[i];
        i += 1;
        while (i < n) {
            const c = text[i];
            if (c === '\\') { literal(text.slice(i, i + 2)); i += 2; continue; }
            if (c === quote) { out += c; i += 1; return; }
            if (c === '\n') { out += c; i += 1; return; }
            literal(c);
            i += 1;
        }
    };
    const regex = () => {
        out += text[i];
        i += 1;
        let inClass = false;
        while (i < n) {
            const c = text[i];
            if (c === '\\') { literal(text.slice(i, i + 2)); i += 2; continue; }
            if (c === '\n') return;
            if (c === '/' && !inClass) { out += c; i += 1; break; }
            if (c === '[') inClass = true;
            else if (c === ']') inClass = false;
            literal(c);
            i += 1;
        }
        while (i < n && /[a-z]/i.test(text[i])) { out += text[i]; i += 1; } // the flags
    };
    // code, until the end of the text or — inside a template — the `}` that closes its `${`
    const code = (inTemplate = false) => {
        let depth = 0;
        while (i < n) {
            const c = text[i];
            const d = text[i + 1];
            if (c === '/' && d === '/') {
                while (i < n && text[i] !== '\n') i += 1;
            } else if (c === '/' && d === '*') {
                const end = text.indexOf('*/', i + 2);
                i = end < 0 ? n : end + 2;
            } else if (c === '\'' || c === '"') {
                quoted(c);
            } else if (c === '`') {
                template();
            } else if (c === '/' && regexMayFollow(out)) {
                regex();
            } else if (c === '{') {
                depth += 1;
                out += c;
                i += 1;
            } else if (c === '}') {
                if (inTemplate && depth === 0) { out += c; i += 1; return; }
                depth -= 1;
                out += c;
                i += 1;
            } else {
                out += c;
                i += 1;
            }
        }
    };
    code();
    return out;
}

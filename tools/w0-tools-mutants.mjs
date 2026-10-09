#!/usr/bin/env node
// tools/w0-tools-mutants.mjs — hand-written mutants of tools/capture-names.mjs (N..) and tools/with-identity.mjs (W..), and the runner that applies them one at a time to scratch copies.
//
//   node tools/w0-tools-mutants.mjs                       run every mutant (3 at a time)
//   node tools/w0-tools-mutants.mjs --only N01,W05        some of them
//   node tools/w0-tools-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/w0-tools-mutants.mjs --list                the table, nothing is run
//   node tools/w0-tools-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// A mutant is a change of ONE exact piece of one tool (`find` must occur exactly once in the file, else the mutant is BAD and nothing is run). It is applied to a scratch copy of this working tree — in a
// directory under the temporary folder, never in the working tree — and the test file(s) of that tool are run against it with the hermetic loader; a failing run (or a timeout) means the mutant was KILLED.
// A mutant that SURVIVES must carry `explained` (why the change cannot be seen by a test: an equivalent change, or a second layer that holds) — a survivor without one is reported as UNEXPLAINED and the run
// ends with exit 1, and so does an explained mutant that gets killed (the explanation is stale). Every run of a test uses an environment that cannot reach the debugging port of Chrome or a session.
// Run it under `nice -n 15`. Documented in docs/VALIDATION.md section 26.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = 'tools/capture-names.mjs';
const IDENT = 'tools/with-identity.mjs';
const NAMES_TESTS = ['test/capture-names.test.mjs'];
const IDENT_TESTS = ['test/with-identity.test.mjs'];

/** [id, what the change does, find, replace, explained?] */
const N = (id, what, find, replace, explained) => ({ id, file: NAMES, tests: NAMES_TESTS, what, find, replace, explained });
const W = (id, what, find, replace, explained) => ({ id, file: IDENT, tests: IDENT_TESTS, what, find, replace, explained });

export const MUTANTS = [
    // ---- tools/capture-names.mjs: the masking
    N('N01', 'a digit run needs 7 digits, not 6', `masked.replace(/\\d{6,}/g, '<digits>')`, `masked.replace(/\\d{7,}/g, '<digits>')`),
    N('N02', 'digit runs are not masked', `masked = masked.replace(/\\d{6,}/g, '<digits>');`, ``),
    N('N03', 'the eight-digits-in-all rule needs nine', `(masked.match(/\\d/g) ?? []).length >= 8`, `(masked.match(/\\d/g) ?? []).length >= 9`),
    N('N04', 'the eight-digits-in-all rule is off', `(masked.match(/\\d/g) ?? []).length >= 8`, `false`),
    N('N05', 'a word of letters only is a token from 32 characters on (the first version)', `    if (text.length >= 16 && /\\d/.test(text) && /[A-Za-z]/.test(text) && !identifierLike(text)) return true;\n`, `    if (text.length >= 32) return true;\n    if (text.length >= 16 && /\\d/.test(text) && /[A-Za-z]/.test(text) && !identifierLike(text)) return true;\n`),
    N('N06', 'a mixed letters-and-digits token needs 17, not 16', `text.length >= 16 && /\\d/.test(text)`, `text.length >= 17 && /\\d/.test(text)`),
    N('N07', 'a hex-like token needs 13, not 12', `text.length >= 12 && /^[0-9a-fA-F]+$/.test(text)`, `text.length >= 13 && /^[0-9a-fA-F]+$/.test(text)`),
    N('N08', 'the exemption of identifier-shaped words is off: every word of 16 with a digit is a token', `&& /[A-Za-z]/.test(text) && !identifierLike(text)) return true;`, `&& /[A-Za-z]/.test(text)) return true;`),
    N('N09', 'the name cap is one more', `value.length > NAME_CAP ||`, `value.length > NAME_CAP + 1 ||`),
    N('N10', 'the alphabet is not checked', `|| !ALPHABETS[label].test(value))`, `|| false)`),
    N('N11', 'a space is in the alphabet of keys', `key: /^[A-Za-z0-9_.:\\-[\\]]+$/,`, `key: /^[A-Za-z0-9_.:\\- [\\]]+$/,`),
    N('N12', 'the placeholder of a masked name carries the first four characters', `return \`<\${label}:\${countText(value.length)} chars>\`;\n    if (/^[0-9a-f]{8}`, `return \`<\${label}:\${value.slice(0, 4)}>\`;\n    if (/^[0-9a-f]{8}`),
    N('N13', 'the segments of a path are not masked', `(s === '' ? '' : maskName(s, 'segment'))`, `s`),
    N('N14', 'a path has no cap on its segments', `parts.slice(0, SEGMENT_CAP)`, `parts`),
    N('N15', 'a port may have six digits', `/^(.*):(\\d{1,5})$/.exec(value)`, `/^(.*):(\\d{1,6})$/.exec(value)`),
    N('N16', 'a host is printed as it is', `\${maskName(m[1], 'host')}:\${m[2]}`, `\${m[1]}:\${m[2]}`),
    N('N17', 'a big number is printed', `    return countText(value);\n}\nconst numOrDash`, `    return String(value);\n}\nconst numOrDash`),
    N('N18', 'a fraction or a negative number is printed', `if (!Number.isInteger(value) || value < 0) return '<number>';`, ``),
    N('N19', 'a value that is no boolean is printed', `return value === null || value === undefined ? '-' : '<not a boolean>';`, `return value === null || value === undefined ? '-' : String(value);`),
    N('N20', 'a word outside the vocabulary is printed', `return vocabulary.has(value) ? value : '<other>';`, `return value;`),
    // ---- the shapes
    N('N21', 'a dropped credential value is a string', `if (/^<dropped, \\d{1,9} chars>$/.test(value)) return 'dropped';`, ``),
    N('N22', 'a shape goes ten times deeper', `export const SHAPE_DEPTH = 4;`, `export const SHAPE_DEPTH = 40;`),
    N('N23', 'an object shape has no cap on its keys', `keys.slice(0, SHAPE_KEYS)`, `keys`),
    N('N24', 'an array of mixed elements is shown as its first element', `\${shapes.size === 1 ? [...shapes][0] : 'mixed'}`, `\${[...shapes][0]}`),
    N('N25', 'a string in a JSON body is printed', `if (typeof value === 'string') return 'str';`, `if (typeof value === 'string') return value;`),
    N('N26', 'a number in a JSON body is printed', `if (typeof value === 'number') return 'num';`, `if (typeof value === 'number') return String(value);`),
    N('N27', 'the value of a query parameter is printed instead of its type', `type: valueType(at < 0 ? '' : decodePart(part.slice(at + 1))) }`, `type: (at < 0 ? '' : decodePart(part.slice(at + 1))) }`),
    N('N28', 'the keys of a query are not decoded', `key: decodePart(at < 0 ? part : part.slice(0, at)),`, `key: (at < 0 ? part : part.slice(0, at)),`),
    N('N29', 'a file part of a multipart body is typed by its content', `type: /(?:^|[;\\s])filename\\*?=/i.test(head) ? 'file' : valueType(value) }`, `type: valueType(value) }`),
    N('N30', 'a binary body is printed as its base64', `text: Number.isInteger(entry.postDataBytes) && entry.postDataBytes >= 0 ? \`binary \${num(entry.postDataBytes)} bytes\` : 'binary' }`, `text: \`binary \${entry.postDataBase64}\` }`),
    N('N31', 'a text body is printed', `text: \`text \${num(text.length)} chars\` }`, `text: \`text \${text}\` }`),
    // ---- reading the file
    N('N32', 'a symbolic link is read', `if (link.isSymbolicLink()) return refuse('the file is a symbolic link (not followed)');`, ``),
    N('N33', 'the mode is not looked at', `if ((link.mode & 0o077) !== 0) return refuse(`, `if (false) return refuse(`),
    N('N34', 'only the "others" bits of the mode count', `(link.mode & 0o077) !== 0`, `(link.mode & 0o007) !== 0`),
    N('N35', 'a file inside the repository or a git tree is read', `if (where !== null) return refuse(\`the file \${where}\`);`, ``),
    N('N36', 'a git working tree other than the repository is not looked for', `if (fs.existsSync(path.join(at, '.git'))) return 'lies inside a git working tree';`, ``),
    N('N37', 'the place of a file is judged by the path as typed, not by the real path', `try { dir = fs.realpathSync(path.dirname(absolute)); } catch { return null; }`, `dir = path.dirname(absolute);`),
    N('N38', 'there is no cap on the size (the check before opening; the one after opening holds)', `if (link.size > maxBytes) return refuse('the file is larger than the cap');\n    let fd;`, `let fd;`,
        'the size is checked twice, before the file is opened and again on the opened file; with the first gone the second refuses the same file with the same words'),
    N('N39', 'an empty file is not said to be empty', `if (link.size === 0) return refuse('the file is empty');`, ``),
    N('N40', 'the file is opened without O_NONBLOCK', `| (fs.constants.O_NONBLOCK ?? 0)`, ``),
    N('N41', 'the file is opened without O_NOFOLLOW', `| (fs.constants.O_NOFOLLOW ?? 0)`, ``),
    N('N42', 'the message of the JSON parser is passed on', `try { parsed = JSON.parse(text); } catch { return refuse('the file is not JSON'); }`, `try { parsed = JSON.parse(text); } catch (error) { return refuse(String(error.message)); }`),
    N('N43', 'invalid UTF-8 is read with replacement characters', `new TextDecoder('utf-8', { fatal: true })`, `new TextDecoder('utf-8')`),
    N('N44', 'blockWrites.complete is not required', `['blockWrites.complete', 'boolean'], `, ``),
    N('N45', 'the placeholder of an unfinished run is not recognised', `if (parsed.status === 'running' && !Array.isArray(parsed.blockedRaw)) return refuse(`, `if (false) return refuse(`),
    N('N46', 'an array is taken for an object', `const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);`, `const isObject = (value) => value !== null && typeof value === 'object';`),
    // ---- the digest and the text
    N('N47', 'header values are printed with the names', `g.headers.add(maskName(name, 'header'));`, `g.headers.add(\`\${name}=\${e.headers[name]}\`);`),
    N('N48', 'the matched --block text is printed as it is', `g.patterns.add(maskName(e.pattern, 'key'));`, `g.patterns.add(String(e.pattern));`),
    N('N49', 'a notCovered entry is printed as it is', `bump(notCovered, notCoveredLabel(item));`, `bump(notCovered, String(item));`),
    N('N50', 'the free text of the "run failed" sentence is printed', `[/^the run failed \\([\\s\\S]*\\): what happened after that is not known$/, () => 'the run failed (text omitted): what happened after that is not known'],`, `[/^the run failed \\([\\s\\S]*\\): what happened after that is not known$/, (m) => m[0]],`),
    N('N51', 'the kind of an uncovered item is printed as it is', `const kind = typeof u.kind === 'string' ? (UNCOVERED_KINDS.has(u.kind) ? u.kind : '<other kind>') : '<not a string>';`, `const kind = String(u.kind);`),
    N('N52', 'the query of an uncovered address is part of the path', `return \`\${maskHost(u.host)} \${maskPath(u.pathname)}\`; } catch { return \`<url:`, `return \`\${maskHost(u.host)} \${maskPath(u.pathname + u.search)}\`; } catch { return \`<url:`),
    N('N53', 'the error of leftPage is printed', `error \${bw.leftPage.error === null || bw.leftPage.error === undefined ? 'no' : 'yes'}`, `error \${bw.leftPage.error}`),
    N('N54', 'the error text of a request that could not be failed is printed', `\${maskPath(item.path)}\` : '<not an object>');`, `\${maskPath(item.path)} \${item.error}\` : '<not an object>');`),
    N('N55', 'the groups of beforeArming, notBlocked, escaped are not sorted', `const groups = [...by.values()].sort((a, b) => cmp(a.path, b.path) || cmp(a.method, b.method))\n        .map((e) =>`, `const groups = [...by.values()]\n        .map((e) =>`),
    N('N56', 'the group of a request ignores the method', `const key = \`\${method}\\u0000\${pathText}\`;`, `const key = \`\${pathText}\`;`),
    N('N57', 'answered true and false are swapped', `e.answered === true ? 'yes' : e.answered === false ? 'no' : 'unconfirmed'`, `e.answered === true ? 'no' : e.answered === false ? 'yes' : 'unconfirmed'`),
    N('N58', 'the number of requests of a group is printed as it is', `const parts = [\`\${g.method} \${g.path} x\${num(g.count)}\``, `const parts = [\`\${g.method} \${g.path} x\${g.count}\``),
    N('N59', 'the notFailed count is printed as it is', `notFailed: num(list(bw.notFailed).length),`, `notFailed: String(bw.notFailed?.length),`),
    // ---- the command line
    N('N60', '--help is not recognised', `if (argv.some((arg) => arg === '-h' || arg === '--help')) { say(out, HELP); return 0; }`, ``),
    N('N61', 'two files are taken', `if (argv.length > 1) return usage('one file at a time');`, ``),
    N('N62', 'an unknown option is repeated in the message', `return usage('unknown option');`, `return usage(\`unknown option \${argv.find((arg) => String(arg).startsWith('-'))}\`);`),
    N('N63', 'the message of an exception is printed', `catch { say(err, 'capture-names: the file could not be summarised\\n'); return 3; }`, `catch (error) { say(err, \`capture-names: \${error?.message ?? error}\\n\`); return 3; }`),
    N('N64', 'the command line runs when the file is imported', `if (entry !== '' && import.meta.url === pathToFileURL(entry).href) process.exitCode = main(process.argv.slice(2));`, `process.exitCode = main(process.argv.slice(2));`),
    N('N65', 'a refused file exits 1', `say(err, \`capture-names: \${loaded.reason}\\n\`); return 3; }`, `say(err, \`capture-names: \${loaded.reason}\\n\`); return 1; }`),
    N('N66', 'the exit code of the command line is not set', `process.exitCode = main(process.argv.slice(2));\n`, `main(process.argv.slice(2));\n`),
    // ---- the second round (the findings of the two reviewers of a695c8e): what a word of a name is, a token cut by - or _, the place of a file, the file that was opened, the lines of the output
    N('N67', 'an identifier-shaped word may have three digits', `(body.match(/\\d/g) ?? []).length <= 2;`, `(body.match(/\\d/g) ?? []).length <= 3;`),
    N('N68', 'an identifier-shaped word needs no capital letter', `return /[A-Z]/.test(body) && IDENTIFIER.test(body) &&`, `return IDENTIFIER.test(body) &&`),
    N('N69', 'in an identifier capitals may stand side by side', `const IDENTIFIER = /^(?:[A-Z](?=[a-z])|[a-z])(?:[a-z]|[A-Z](?=[a-z])|\\d)*$/;`, `const IDENTIFIER = /^(?:[A-Z]|[a-z])(?:[a-z]|[A-Z]|\\d)*$/;`),
    N('N70', 'an identifier may begin with a digit', `const IDENTIFIER = /^(?:[A-Z](?=[a-z])|[a-z])(?:`, `const IDENTIFIER = /^(?:[A-Z](?=[a-z])|[a-z]|\\d)(?:`),
    N('N71', 'an identifier may end in a capital', `(?:[a-z]|[A-Z](?=[a-z])|\\d)*$/;`, `(?:[a-z]|[A-Z](?=[a-z]|$)|\\d)*$/;`),
    N('N72', 'in an identifier a digit may follow a capital', `(?:[a-z]|[A-Z](?=[a-z])|\\d)*$/;`, `(?:[a-z]|[A-Z](?=[a-z0-9])|\\d)*$/;`),
    N('N73', 'the hex rule is off', `    if (text.length >= 12 && /^[0-9a-fA-F]+$/.test(text) && /[a-fA-F]/.test(text)) return true;\n`, ``),
    N('N74', 'a token cut by - or _ is not looked for', `    if (cutToken(value)) return '<id>';\n`, ``),
    N('N75', 'a cut token needs 17 letters and digits, not 16', `compact.length >= 16 &&`, `compact.length >= 17 &&`),
    N('N76', 'a cut token needs no digit', `compact.length >= 16 && /\\d/.test(compact) && /[A-Z]/`, `compact.length >= 16 && /[A-Z]/`),
    N('N77', 'a cut token needs no capital letter', `&& /[A-Z]/.test(compact) && /[a-z]/.test(compact)`, `&& /[a-z]/.test(compact)`),
    N('N78', 'a cut token needs no small letter', `/[A-Z]/.test(compact) && /[a-z]/.test(compact) && !identifierLike(compact)`, `/[A-Z]/.test(compact) && !identifierLike(compact)`),
    N('N79', 'a cut token is not exempted when it is built like an identifier', `&& /[a-z]/.test(compact) && !identifierLike(compact)`, `&& /[a-z]/.test(compact)`),
    N('N80', 'a token cut by - or _ is also looked for in a name that has neither', `    if (!/[-_]/.test(value)) return false;\n`, ``),
    N('N81', 'the letters and digits of a cut token keep the dots', `value.replace(/[^A-Za-z0-9]/g, '')`, `value.replace(/[-_]/g, '')`),
    N('N82', 'the repository is not recognised by what the file system says', `if (st.dev === repo.dev && st.ino === repo.ino) return 'lies inside the repository of this tool';`, `if (false) return 'lies inside the repository of this tool';`),
    N('N83', 'only the directory of the file is compared with the repository, not the ones above it', `        const up = path.dirname(at);\n        if (up === at) break;\n        at = up;\n    }\n    for (let at = dir; ;) {`, `        break;\n    }\n    for (let at = dir; ;) {`),
    N('N84', 'the mode of the file that was opened is not looked at again', `        if ((opened.mode & 0o077) !== 0) return refuse('the file must not be accessible by group or others (chmod 600)');\n`, ``),
    N('N85', 'on the file that was opened only the "others" bits count', `(opened.mode & 0o077) !== 0`, `(opened.mode & 0o007) !== 0`),
    N('N86', 'a file that was swapped for another between the check and the open is read', `|| opened.ino !== link.ino || opened.dev !== link.dev) return refuse('the file changed while it was being opened');`, `) return refuse('the file changed while it was being opened');`),
    N('N87', 'the host of an uncovered address is printed as it is', `return \`\${maskHost(u.host)} \${maskPath(u.pathname)}\`; }`, `return \`\${u.host} \${maskPath(u.pathname)}\`; }`),
    N('N88', 'the strings of an array in a JSON body are printed', `shapes.add(shapeInner(value[i], depth + 1));`, `shapes.add(typeof value[i] === 'string' ? value[i] : shapeInner(value[i], depth + 1));`),
    N('N89', 'the recap counts the connections as the frames', `websocketFrames: num(frames), leftPage`, `websocketFrames: num(sockets.length), leftPage`),
    N('N90', 'the recap counts the groups that escaped, not the requests', `escaped \${num(gl.escaped.requests)}`, `escaped \${num(gl.escaped.groups.length)}`),
    N('N91', 'the recap counts the groups after the window, not the requests', `afterWindow \${num(gl.afterWindow.requests)} | connectionLost`, `afterWindow \${num(gl.afterWindow.groups.length)} | connectionLost`),
    N('N92', 'the note is not printed', `    lines.push(NOTE);\n`, ``),
    N('N93', 'the recap is not printed', `lines.push(\`recap: complete`, `void (\`recap: complete`),
    N('N94', 'a pair is printed the wrong way round', `\${num(value.in ?? value.navigated)} of \${num(value.of)}`, `\${num(value.of)} of \${num(value.in ?? value.navigated)}`),
    N('N95', 'uncovered items alike are counted once', `bump(by, \`\${kind}\\u0000\${whereOf(u.url)}\`);`, `by.set(\`\${kind}\\u0000\${whereOf(u.url)}\`, 1);`),
    N('N96', 'groups are put in the order of method and then path', `const groups = [...by.values()].sort((a, b) => cmp(a.path, b.path) || cmp(a.method, b.method))\n        .map((e) =>`, `const groups = [...by.values()].sort((a, b) => cmp(a.method, b.method) || cmp(a.path, b.path))\n        .map((e) =>`),
    N('N97', 'an answer that never came is "no"', `e.answered === true ? 'yes' : e.answered === false ? 'no' : 'unconfirmed'`, `e.answered === true ? 'yes' : 'no'`),
    N('N98', 'notFailed counts its different entries', `notFailed: num(list(bw.notFailed).length),`, `notFailed: num(notFailed.size),`),
    N('N99', 'attached counts its different kinds', `attached: \`\${num(list(bw.attached).length)}`, `attached: \`\${num(attached.size)}`),
    N('N100', 'the missing parts of bodies are counted by body', `g.partsMissing += Math.min(e.postDataPartsMissing, 1e6);`, `g.partsMissing += 1;`),
    N('N101', 'the requests of the groups that are cut are counted by group', `total += g.count; }`, `total += 1; }`),
    N('N102', 'the groups that are cut are tallied by the last count of each method', `by.set(g[key], (by.get(g[key]) ?? 0) + g.count);`, `by.set(g[key], g.count);`),
    N('N103', 'the cut of a list says the number of all its groups, not of the cut ones', `... and \${num(groups.length - GROUP_CAP)} more`, `... and \${num(groups.length)} more`),
    N('N104', 'the cut of the uncovered items is tallied by method', `{ key: 'kind', noun: 'item', more: 'line' }`, `{}`),
    N('N105', 'the cut of a list of names says the number of all the names', `, …+\${num(items.length - LIST_CAP)}`, `, …+\${num(items.length)}`),
    N('N106', 'the cut of a list of shapes says the number of all the shapes', `…+\${num(ranked.length - SHAPES_PER_GROUP)} more shape(s)`, `…+\${num(ranked.length)} more shape(s)`),
    N('N107', 'one group more is printed', `export const GROUP_CAP = 80;`, `export const GROUP_CAP = 81;`),
    N('N108', 'one name more is printed in a list', `export const LIST_CAP = 24;`, `export const LIST_CAP = 25;`),
    N('N109', 'one shape more is printed per group', `const SHAPES_PER_GROUP = 5;`, `const SHAPES_PER_GROUP = 6;`),
    N('N110', 'the head line of the uncovered list counts its lines, not its items', `== uncovered: \${num(gl.uncovered.total)} item(s)`, `== uncovered: \${num(gl.uncovered.items.length)} item(s)`),
    N('N111', 'the recap counts the lines of the uncovered list, not its items', `uncovered \${num(gl.uncovered.total)} | websocketFrames`, `uncovered \${num(gl.uncovered.items.length)} | websocketFrames`),
    N('N112', 'a notCovered sentence that is there twice is said once, without its count', `notCovered: [...notCovered].sort(([a], [b]) => cmp(a, b)).map(([label, n]) => (n > 1 ? \`\${label} x\${num(n)}\` : label)),`, `notCovered: [...notCovered].sort(([a], [b]) => cmp(a, b)).map(([label]) => label),`),
    N('N113', 'a version suffix (V2, V10) is not set apart: a versioned endpoint name becomes <id>', `const body = text.replace(/V\\d{1,2}$/, '');`, `const body = text;`),
    N('N114', 'a UUID is judged word by word (its letters printed, its last group an <id>)', `if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return '<id>'; // a UUID: one id, not five words\n`, ``),
    N('N115', 'nobody listens for an error on stdout: a reader that goes away ends the tool with a stack and exit 1', `if (deps.stdout === undefined) process.stdout.on('error', () => {});\n    if (deps.stderr === undefined) process.stderr.on('error', () => {});\n    const usage`, `const usage`),
    N('N116', 'the reason "failed by this run" of a notSent request (a --block text failed its preflight) is not recognised', `    [/^its CORS preflight was failed by this run \\(net::ERR_[A-Z0-9_]{1,60}(?:\\.[A-Za-z]{1,30})?\\)$/, 'preflight failed by the run'],\n`, ``),
    N('N117', 'the notSent line does not say that the file is not re-checked', `; not re-checked here)`, `)`),

    // ---- tools/with-identity.mjs: the command line
    W('W01', '--help after -- is taken for the tool\'s', `if (own.some((arg) => arg === '-h' || arg === '--help')) return { help: true };`, `if (argv.some((arg) => arg === '-h' || arg === '--help')) return { help: true };`),
    W('W02', 'an option may be given twice', `if (Object.hasOwn(opts, m[1])) return { error: \`--\${m[1]} given twice\` };`, ``),
    W('W03', 'any --site is taken', `if (!SITES.includes(opts.site))`, `if (false)`),
    W('W04', 'no arguments for dy are accepted', `if (dyArgs.length === 0) return { error: 'there are no arguments for dy after --' };`, ``),
    W('W05', 'only --expect-shop-id is refused', `arg.startsWith('--expect-')`, `arg === '--expect-shop-id'`),
    W('W06', 'an --expect-* option is never refused', `return args.some((arg) => typeof arg === 'string' && arg.startsWith('--expect-'));`, `return false;`),
    W('W07', 'a variable set to an empty string is not "set"', `Object.hasOwn(env, name) && env[name] !== undefined`, `Object.hasOwn(env, name) && env[name]`),
    W('W08', 'only the shop variable is looked for', `Object.values(EXPECT_VARS).filter(`, `[EXPECT_VARS.shopId].filter(`),
    W('W09', 'the aavid is handed over for every site', `if (site === 'qianchuan') env[EXPECT_VARS.aavid] = baseline.aavid;`, `env[EXPECT_VARS.aavid] = baseline.aavid;`),
    W('W10', 'the environment it was given is changed', `const env = { ...base, [EXPECT_VARS.shopId]: baseline.shopId };`, `const env = base; env[EXPECT_VARS.shopId] = baseline.shopId;`),
    W('W11', 'the shop variable carries the aavid', `[EXPECT_VARS.shopId]: baseline.shopId }`, `[EXPECT_VARS.shopId]: baseline.aavid }`),
    // ---- the baseline file
    W('W12', 'a symbolic link is read', `if (link.isSymbolicLink()) return refuse('the baseline file is a symbolic link (not followed)');`, ``),
    W('W13', 'a directory is not refused as not regular', `if (!link.isFile()) return refuse('the baseline file is not a regular file');`, ``),
    W('W14', 'a file inside the repository or a git tree is read', `if (where !== null) return refuse(\`the baseline file \${where}\`);`, ``),
    W('W15', 'the mode is not looked at', `if ((link.mode & 0o077) !== 0) return refuse('the baseline file must not be accessible by group or others (chmod 600)');`, ``),
    W('W16', 'only the "others" bits of the mode count', `(link.mode & 0o077) !== 0`, `(link.mode & 0o007) !== 0`),
    W('W17', 'the size cap is a megabyte', `export const MAX_BASELINE_BYTES = 8192;`, `export const MAX_BASELINE_BYTES = 1048576;`),
    W('W18', 'a number that is not exact is taken', `if (!Number.isSafeInteger(value)) return { problem: 'is a number that cannot be read exactly (write it as a string of digits)' };`, ``),
    W('W19', 'white space around the digits is trimmed', `    } else if (typeof value === 'string') {\n        text = value;`, `    } else if (typeof value === 'string') {\n        text = value.trim();`),
    W('W20', 'five digits are enough', `text.length < 6`, `text.length < 5`),
    W('W21', 'a shopId may have 21 digits', `identifier(parsed.shopId, 20)`, `identifier(parsed.shopId, 21)`),
    W('W22', 'an aavid may have 26 digits', `identifier(parsed.aavid, 25)`, `identifier(parsed.aavid, 26)`),
    W('W23', 'an id of zeros is taken', ` || /^0+$/.test(text)`, ``),
    W('W24', 'the message of the JSON parser is passed on', `try { parsed = JSON.parse(text); } catch { return refuse('the baseline file is not JSON'); }`, `try { parsed = JSON.parse(text); } catch (error) { return refuse(String(error.message)); }`),
    W('W25', 'the message about a field carries the value', `return refuse(\`the baseline file: field shopId \${shop.problem}\`);`, `return refuse(\`the baseline file: field shopId \${shop.problem} (\${parsed.shopId})\`);`),
    W('W26', 'a git working tree other than the repository is not looked for', `if (fs.existsSync(path.join(at, '.git'))) return 'lies inside a git working tree';`, ``),
    W('W27', 'the baseline file is opened without O_NONBLOCK', `| (fs.constants.O_NONBLOCK ?? 0)`, ``),
    W('W28', 'the baseline file is opened without O_NOFOLLOW', `| (fs.constants.O_NOFOLLOW ?? 0)`, ``),
    W('W29', 'the baseline file is not read as strict UTF-8', `new TextDecoder('utf-8', { fatal: true })`, `new TextDecoder('utf-8')`),
    // ---- the scrubber
    W('W30', 'two occurrences that touch are two runs', `if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end); else runs.push([start, end]);`, `if (last !== undefined && start < last[1]) last[1] = Math.max(last[1], end); else runs.push([start, end]);`),
    W('W31', 'a run that touches the held part is not held', `if (start < hold && end >= hold) hold = start;`, `if (start < hold && end > hold) hold = start;`),
    W('W32', 'the start of a value at the end of a chunk is not held', `data.subarray(data.length - length).equals(needle.subarray(0, length))`, `false`),
    W('W33', 'only the first value\'s start is looked for at the end of a chunk', `            for (const needle of needles) {\n                for (let length`, `            for (const needle of needles.slice(0, 1)) {\n                for (let length`),
    W('W34', 'the held part is dropped at the end', `return redact(data, data.length, runsOf(data));\n        },`, `return Buffer.alloc(0);\n        },`),
    W('W35', 'the held part is not put in front of the next chunk', `const data = Buffer.concat([carry, typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk]);`, `const data = Buffer.concat([typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk]);`),
    W('W36', 'a string chunk is taken as latin1', `Buffer.from(chunk, 'utf8') : chunk]);`, `Buffer.from(chunk, 'latin1') : chunk]);`),
    W('W37', 'only the first occurrence of a value in a chunk is found', `for (let at = buffer.indexOf(needle); at !== -1; at = buffer.indexOf(needle, at + 1))`, `for (let at = buffer.indexOf(needle); at !== -1; at = -1)`),
    W('W38', 'the search for the next occurrence skips a whole value', `at = buffer.indexOf(needle, at + 1))`, `at = buffer.indexOf(needle, at + needle.length))`),
    W('W39', 'the replacement is empty', `export const REDACTION = '<redacted>';`, `export const REDACTION = '';`),
    // ---- running dy
    W('W40', 'the child is in the group of this tool', `{ env, stdio: ['inherit', 'pipe', 'pipe'], detached: true }`, `{ env, stdio: ['inherit', 'pipe', 'pipe'] }`),
    W('W41', 'the output of the child goes straight to the terminal', `stdio: ['inherit', 'pipe', 'pipe']`, `stdio: ['inherit', 'inherit', 'pipe']`),
    W('W42', 'the shop id is on the command line of the child', `args: [deps.dyEntry ?? DY_ENTRY, ...parsed.dyArgs],`, `args: [deps.dyEntry ?? DY_ENTRY, ...parsed.dyArgs, '--expect-shop-id', baseline.shopId],`),
    W('W43', 'the shop id is put in the environment of this process', `if (!baseline.ok) return refused(baseline.reason);\n`, `if (!baseline.ok) return refused(baseline.reason);\n    process.env[EXPECT_VARS.shopId] = baseline.shopId;\n`),
    W('W44', 'signals are not passed on', `for (const [name, handler] of handlers) signals.on(name, handler);`, ``),
    W('W45', 'only SIGINT is passed on', `const handlers = INTERRUPTS.map(`, `const handlers = INTERRUPTS.slice(0, 1).map(`),
    W('W46', 'a signal is passed on twice', `() => { try { child.kill(name); } catch { /* the child is gone */ } }`, `() => { try { child.kill(name); child.kill(name); } catch { /* the child is gone */ } }`),
    W('W47', 'the listeners are not removed', `for (const [name, handler] of handlers) signals.off(name, handler);`, ``),
    W('W48', 'a child ended by an unhandled signal exits 128 plus nothing', `return typeof number === 'number' ? 128 + number : 1;`, `return typeof number === 'number' ? number : 1;`),
    W('W49', 'a child ended by an interrupt signal exits 1', `if (INTERRUPTS.includes(signal)) return 130;`, `if (INTERRUPTS.includes(signal)) return 1;`),
    W('W50', 'the exit code of the child is ignored', `finish(typeof code === 'number' ? code : signalExit(signal))`, `finish(0)`),
    W('W51', 'stdout is not scrubbed', `pump(child.stdout, createScrubber(values), stdout)`, `pump(child.stdout, createScrubber([]), stdout)`),
    W('W52', 'stderr is not scrubbed', `pump(child.stderr, createScrubber(values), stderr)`, `pump(child.stderr, createScrubber([]), stderr)`),
    W('W53', 'the held part is not let go when the output ends', `const end = () => { if (ended) return; ended = true; put(scrubber.end()); resolve(); };`, `const end = () => { if (ended) return; ended = true; resolve(); };`),
    W('W54', 'the exit code is given before the output is complete', `Promise.all(drains).then(() => finish(`, `Promise.resolve().then(() => finish(`),
    W('W55', 'a child that cannot be started exits 1', `START: 70`, `START: 1`),
    W('W56', 'the error code of a failed start is not checked', `const codeOf = (error) => (/^E[A-Z0-9]+$/.test(String(error?.code)) ? error.code : 'error');`, `const codeOf = (error) => String(error?.message ?? error?.code);`),
    // ---- main
    W('W57', 'DY_EXPECT_* variables already set are not refused', `if (preset.length > 0) return refused(`, `if (false) return refused(`),
    W('W58', 'an --expect-* option among the arguments is not refused', `if (expectInArguments(parsed.dyArgs)) return refused(`, `if (false) return refused(`),
    W('W59', 'a refusal exits with the usage code', `say(err, \`with-identity: refused: \${reason}\\n\`); return EXIT.REFUSED; };`, `say(err, \`with-identity: refused: \${reason}\\n\`); return EXIT.USAGE; };`),
    W('W60', 'a usage message repeats the arguments', `say(err, \`with-identity: \${parsed.error}\\n\${USAGE}\\n\`)`, `say(err, \`with-identity: \${parsed.error} (\${argv.join(' ')})\\n\${USAGE}\\n\`)`),
    W('W61', 'the environment of this process is used, not the one handed over', `const env = deps.env ?? process.env;`, `const env = process.env;`),
    W('W62', 'the exit code of the command line is not set', `process.exitCode = await main(process.argv.slice(2));`, `await main(process.argv.slice(2));`),
    W('W63', 'the program it starts is not bin/dy.mjs', `export const DY_ENTRY = path.join(REPO_ROOT, 'bin/dy.mjs');`, `export const DY_ENTRY = path.join(REPO_ROOT, 'bin/dy.mjs.old');`),
    W('W64', 'the child is started with a shell', `{ env, stdio: ['inherit', 'pipe', 'pipe'], detached: true }`, `{ env, stdio: ['inherit', 'pipe', 'pipe'], detached: true, shell: true }`),
    W('W65', 'a vanished reader of stdout is an unhandled error', `if (deps.stdout === undefined) process.stdout.on('error', () => {});`, ``),
    W('W66', 'a vanished reader of stderr is an unhandled error', `if (deps.stderr === undefined) process.stderr.on('error', () => {});`, ``),
    // ---- the second round (the findings of the two reviewers of a695c8e): a reader that has gone, the place of a file, the file that was opened, the commands that are not checked
    W('W67', 'a reader that has gone is written to all the same: the child is paused for a drain that never comes', `if (piece.length === 0 || gone()) return;`, `if (piece.length === 0) return;`),
    W('W68', 'a reader that dies while it is waited for does not free the child (only "drain" resumes it)', `for (const event of ['drain', 'close']) dest.once(event, resume);`, `dest.once('drain', resume);`),
    W('W69', 'a slow reader does not free the child when it drains (only "close" resumes it)', `for (const event of ['drain', 'close']) dest.once(event, resume);`, `dest.once('close', resume);`),
    W('W70', 'the listeners of a wait are not removed when it is over', `dest.off?.(event, resume)`, `undefined`),
    W('W71', 'a reader that is no stream is waited for as one', `if (ok || typeof dest.once !== 'function') return;`, `if (ok) return;`),
    W('W72', 'the child is not paused for a slow reader', `    source.pause();\n`, ``),
    W('W73', 'the repository is not recognised by what the file system says', `if (st.dev === repo.dev && st.ino === repo.ino) return 'lies inside the repository of this tool';`, `if (false) return 'lies inside the repository of this tool';`),
    W('W74', 'only the directory of the file is compared with the repository, not the ones above it', `        const up = path.dirname(at);\n        if (up === at) break;\n        at = up;\n    }\n    for (let at = dir; ;) {`, `        break;\n    }\n    for (let at = dir; ;) {`),
    W('W75', 'the mode of the baseline file that was opened is not looked at again', `        if ((opened.mode & 0o077) !== 0) return refuse('the baseline file must not be accessible by group or others (chmod 600)');\n`, ``),
    W('W76', 'on the baseline file that was opened only the "others" bits count', `(opened.mode & 0o077) !== 0`, `(opened.mode & 0o007) !== 0`),
    W('W77', 'a baseline file that was swapped for another between the check and the open is read', `|| opened.ino !== link.ino || opened.dev !== link.dev) return refuse('the baseline file changed while it was being opened');`, `) return refuse('the baseline file changed while it was being opened');`),
    W('W78', 'a dy command that never asks who the session is is started without a word', `    if (unchecked !== null) say(err,`, `    if (false) say(err,`),
    W('W79', 'session identity is said not to check who the session is', `session: Object.freeze(['export', 'status'])`, `session: Object.freeze(['export', 'status', 'identity'])`),
    W('W80', 'the note repeats the arguments that were typed', `does not check who the session is, so the baseline is not applied to it\\n\`);`, `does not check who the session is, so the baseline is not applied to it (\${parsed.dyArgs.join(' ')})\\n\`);`),
    W('W81', 'the name of a property of every object counts as a dy command', `!Object.hasOwn(WITHOUT_IDENTITY_CHECK, first)`, `!(first in WITHOUT_IDENTITY_CHECK)`),
    W('W82', 'any subcommand of session is said not to check', `    return sub === undefined ? null : \`\${first} \${sub}\`;`, `    return \`\${first} \${second}\`;`),
    W('W83', 'a baseline file of exactly 8 KiB is too large (the check on the path)', `if (link.size > MAX_BASELINE_BYTES)`, `if (link.size >= MAX_BASELINE_BYTES)`),
    W('W84', 'a baseline file of exactly 8 KiB is too large (the check on the file that was opened)', `if (opened.size > MAX_BASELINE_BYTES)`, `if (opened.size >= MAX_BASELINE_BYTES)`),
    W('W85', 'the place of a baseline file is judged by the path as typed, not by the real path', `try { dir = fs.realpathSync(path.dirname(absolute)); } catch { return null; }`, `dir = path.dirname(absolute);`),
];

// ---- the runner

function parse(argv) {
    const opts = { jobs: 3, timeout: 180000, only: null, scratch: null, list: false, check: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--jobs') opts.jobs = Number(argv[++i]);
        else if (a === '--timeout') opts.timeout = Number(argv[++i]);
        else if (a === '--only') opts.only = String(argv[++i]).split(',');
        else if (a === '--scratch') opts.scratch = argv[++i];
        else if (a === '--list') opts.list = true;
        else if (a === '--check') opts.check = true;
        else throw new Error(`unknown argument ${a}`);
    }
    if (!(Number.isInteger(opts.jobs) && opts.jobs >= 1 && opts.jobs <= 6)) throw new Error('--jobs is 1 to 6');
    return opts;
}

/** The environment a test run gets: nothing of it reaches the debugging port of Chrome, a session file or the home directory. */
const safeEnv = (home) => {
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (name.startsWith('DY_')) delete env[name];
    // (the runner of tests sets this in every test process; a `node --test` that finds it takes itself for one of those and runs its files without a runner: every mutant would "survive")
    delete env.NODE_TEST_CONTEXT;
    return { ...env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'no-session.json'), HOME: home, USERPROFILE: home };
};

/** The process groups of the test runs under way: a mutant that makes a test hang is killed with everything the run started, and so are they all when this runner is stopped. */
const running = new Set();
const killGroup = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } };
const stopAll = () => { for (const pid of running) killGroup(pid); process.exit(130); };

function runTests(cwd, tests, timeout, home) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, ['--import', './test/hermetic.mjs', '--test', ...tests], { cwd, env: safeEnv(home), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
        running.add(child.pid);
        let out = '';
        child.stdout.on('data', (b) => { out += b; });
        child.stderr.on('data', (b) => { out += b; });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; killGroup(child.pid); }, timeout);
        child.on('close', (code) => {
            clearTimeout(timer);
            killGroup(child.pid);
            running.delete(child.pid);
            const failed = /^ℹ fail (\d+)$/m.exec(out);
            const first = /^✖ (.+?) \(\d/m.exec(out);
            resolve({ code, timedOut, fails: failed ? Number(failed[1]) : null, firstFailure: first ? first[1].slice(0, 110) : null });
        });
    });
}

/** The real path of `p`, also when it does not exist yet (the real path of the nearest directory that does, plus the rest). */
function realish(p) {
    const rest = [];
    for (let at = path.resolve(p); ;) {
        try { return path.join(fs.realpathSync(at), ...rest); } catch { /* not there yet */ }
        const up = path.dirname(at);
        if (up === at) return path.resolve(p);
        rest.unshift(path.basename(at));
        at = up;
    }
}
/** Is `dir` the directory `root` or somewhere below it (the real paths, so a link into it counts)? */
export function isInside(dir, root) {
    const at = realish(dir);
    const top = realish(root);
    return at === top || at.startsWith(`${top}${path.sep}`);
}

const occurrences = (text, piece) => { let n = 0; for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) n += 1; return n; };

/**
 * @param {string[]} argv
 * @param {{ mutants?: object[] }} [deps] another table (tests); the command line passes none
 * @returns {Promise<number>} 0 when every mutant was killed or is an explained survivor, else 1
 */
export async function main(argv, deps = {}) {
    const table = deps.mutants ?? MUTANTS;
    const opts = parse(argv);
    const chosen = table.filter((m) => opts.only === null || opts.only.includes(m.id));
    if (opts.only !== null && chosen.length !== opts.only.length) throw new Error('--only names a mutant that is not in the table');
    if (new Set(table.map((m) => m.id)).size !== table.length) throw new Error('two mutants have one id');
    if (opts.list) {
        for (const m of table) console.log(`${m.id}  ${m.file.replace('tools/', '')}  ${m.what}${m.explained ? '  [explained survivor]' : ''}`);
        return 0;
    }
    if (opts.check) {
        let bad = 0;
        for (const m of chosen) {
            const n = occurrences(fs.readFileSync(path.join(ROOT, m.file), 'utf8'), m.find);
            if (n !== 1) { bad += 1; console.log(`${m.id} BAD: the piece to change occurs ${n} times`); }
        }
        console.log(`${chosen.length} mutants checked, ${bad} bad`);
        return bad === 0 ? 0 : 1;
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stopAll);
    try { return await runAll(opts, chosen, table); } finally { for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stopAll); }
}

async function runAll(opts, chosen, table) {
    const scratch = opts.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dy-w0t-mutants-'));
    if (isInside(scratch, ROOT)) throw new Error('the scratch directory is inside the working tree');
    fs.mkdirSync(scratch, { recursive: true });
    const slots = [];
    for (let k = 0; k < Math.min(opts.jobs, chosen.length); k += 1) {
        const slot = path.join(scratch, `slot-${k}`);
        fs.rmSync(slot, { recursive: true, force: true });
        fs.cpSync(ROOT, slot, { recursive: true, filter: (src) => !/(^|\/)(\.git|node_modules|\.claude)(\/|$)/.test(src) });
        fs.mkdirSync(path.join(slot, 'home'), { recursive: true });
        slots.push(slot);
    }
    const results = [];
    const queue = [...chosen];
    const started = Date.now();
    await Promise.all(slots.map(async (slot) => {
        for (let m = queue.shift(); m !== undefined; m = queue.shift()) {
            const file = path.join(slot, m.file);
            const pristine = fs.readFileSync(file, 'utf8');
            const count = occurrences(pristine, m.find);
            let result;
            if (count !== 1) {
                result = { id: m.id, status: 'BAD', note: `the piece to change occurs ${count} times, not once` };
            } else {
                fs.writeFileSync(file, pristine.replace(m.find, () => m.replace));
                try {
                    const r = await runTests(slot, m.tests, opts.timeout, path.join(slot, 'home'));
                    const killed = r.timedOut || r.code !== 0 || (r.fails ?? 0) > 0;
                    result = { id: m.id, status: killed ? 'KILLED' : 'SURVIVED', by: r.timedOut ? 'timeout' : r.firstFailure, fails: r.fails, explained: m.explained };
                } finally { fs.writeFileSync(file, pristine); }
            }
            results.push(result);
            const tag = result.status === 'SURVIVED' ? (m.explained ? 'SURVIVED (explained)' : 'SURVIVED (UNEXPLAINED)') : result.status;
            console.log(`${m.id.padEnd(4)} ${tag.padEnd(24)} ${result.by ?? result.note ?? ''}`);
        }
    }));
    results.sort((a, b) => a.id.localeCompare(b.id));
    const count = (s) => results.filter((r) => r.status === s).length;
    const unexplained = results.filter((r) => r.status === 'SURVIVED' && !r.explained);
    const stale = results.filter((r) => r.status === 'KILLED' && table.find((m) => m.id === r.id).explained);
    const bad = results.filter((r) => r.status === 'BAD');
    console.log(`\n${results.length} mutants: ${count('KILLED')} killed, ${count('SURVIVED')} survived (${count('SURVIVED') - unexplained.length} explained, ${unexplained.length} not), ${bad.length} could not be applied; ${Math.round((Date.now() - started) / 1000)} s`);
    if (unexplained.length) console.log(`UNEXPLAINED survivors: ${unexplained.map((r) => r.id).join(', ')}`);
    if (stale.length) console.log(`explained mutants that were killed (the explanation is stale): ${stale.map((r) => r.id).join(', ')}`);
    if (bad.length) console.log(`BAD: ${bad.map((r) => r.id).join(', ')}`);
    fs.writeFileSync(path.join(scratch, 'results.json'), JSON.stringify(results, null, 1));
    console.log(`results: ${path.join(scratch, 'results.json')}`);
    return unexplained.length || stale.length || bad.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}

// Shared by test/capture-names.test.mjs (not a test file: no ".test." in the name). Everything here is made up: no real value, no copied capture.
//
// A CANARY is a string that is obviously fake and unique, planted in one slot of a capture result file. The reader (tools/capture-names.mjs) must print none of it — not the whole string, not a digit run of six
// or more from it, not its first or last four characters — wherever it sits. Four kinds, by what the reader is expected to do with the slot:
//   value  a slot whose content the reader never prints (a query / body / header value, a cookie, an error text, page text, an answer): any text is allowed
//   id     a slot whose content is a NAME the reader may print after masking (a key, a path segment, a host label): only text that the masking must hide completely is planted there — digits
//          — because a name made of ordinary letters is printed on purpose (that is what the reader is for)
//   token  the same, a long base64-like word
//   weird  the same, a name with characters outside the alphabet of names ('=', a space, a non-ASCII letter): printed as <key:N chars> only
// `expect` says what the REAL writer does with the slot: 'file' (it is in the result file), 'dropped' (the writer keeps only its length), null (not asserted).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TAB, URL_, miniChrome, runCapture } from './capture-helpers.mjs';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const toLetters = (n, width = 3) => { let s = ''; let v = n; for (let i = 0; i < width; i += 1) { s = LETTERS[v % LETTERS.length] + s; v = Math.floor(v / LETTERS.length); } return s; };

/** A registry of canaries. `plant(slot, kind, expect)` returns a fresh canary and remembers it; `leaks(text)` lists what of them shows in `text`. */
export function canaryRegistry() {
    const items = [];
    let n = 0;
    // a pseudo-random run of 10 to 15 digits, never starting with 0, different for every canary (a counter through a small generator: the same every run)
    const digitRun = () => {
        let h = (n * 2654435761) % 4294967296;
        let digits = '';
        while (digits.length < 16) { h = (h * 1664525 + 1013904223) % 4294967296; digits += String(h).padStart(10, '0'); }
        return `${1 + (h % 9)}${digits.slice(0, 9 + (n % 6))}`;
    };
    const seen = new Set();
    const plant = (slot, kind = 'value', expect = null) => {
        n += 1;
        const tag = `Q${toLetters(n)}`;
        let text;
        if (kind === 'value') text = `${tag}-${digitRun()}-${tag}Z`;
        else if (kind === 'id') text = digitRun();
        else if (kind === 'token') text = `${tag}x8${toLetters(n * 7, 4)}k2J9${toLetters(n * 3, 5)}q7Pm4${toLetters(n * 11, 4)}z`.padEnd(32, 'a1');
        else if (kind === 'weird') text = `${tag}=${digitRun()} é${tag}`;
        else throw new Error(`unknown canary kind ${kind}`);
        if (seen.has(text)) throw new Error(`the canary for ${slot} is not unique`);
        seen.add(text);
        items.push({ slot, kind, text, expect });
        return text;
    };
    /** Every string that must be absent from an output: the canary, each digit run of six or more in it, its first and its last four characters. */
    const needles = () => {
        const out = new Map();
        for (const { slot, text } of items) {
            out.set(text, `${slot}: the whole canary`);
            for (const run of text.match(/\d{6,}/g) ?? []) out.set(run, `${slot}: a digit run`);
            if (text.length >= 8) {
                out.set(text.slice(0, 4), `${slot}: the first four characters`);
                out.set(text.slice(-4), `${slot}: the last four characters`);
            }
        }
        return out;
    };
    const leaks = (text) => [...needles()].filter(([needle]) => text.includes(needle)).map(([needle, why]) => `${why} (${JSON.stringify(needle)})`);
    return { plant, needles, leaks, items };
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
export const RUN0_PAGE = '/tools/audience-package/package-manage/pkg-manage';
/** The command of run 0 (docs/EVIDENCE-CAMPAIGN.md section 5, 0.1), without `--site` and `--out`, which runCapture supplies. */
export const RUN0_ARGV = ['--url', RUN0_PAGE, '--block-writes', '--block', 'send-self-customer-award', '--arm-after', '20', '--seconds', '50'];

/** A JSON value `depth` levels deep (objects and arrays by turns), a canary at the bottom (as a value) and one as a key on the way down. */
export function deepBody(depth, valueCanary, keyCanary) {
    let node = { leaf: valueCanary };
    for (let i = 0; i < depth; i += 1) node = i % 2 === 0 ? { [i === 10 ? keyCanary : `level${i}`]: node } : [node];
    return node;
}

/**
 * A capture result written by the REAL writer — the `capture` command with the arguments of run 0, run against the model of Chrome in capture-helpers.mjs — every request carrying canaries in the slots a page
 * fills: query values, header values, body values and keys, hosts, path ids. Returns { result, file, canaries, err, code }. The slots the writer keeps are listed in `canaries.items` with expect: 'file'; a
 * cookie or a credential-named query value is dropped by the writer itself (expect: 'dropped').
 */
export async function realRun0({ canaries = canaryRegistry() } = {}) {
    const c = canaries;
    const hostLabel = c.plant('host label of another site', 'id', 'file');
    const otherHost = `h${hostLabel}.example.test`;
    const idKey = c.plant('json body key that is an id', 'id', 'file');
    const tokenKey = c.plant('json body key that is a token', 'token', 'file');
    const weirdKey = c.plant('json body key with = and a space and a non-ASCII letter', 'weird', 'file');
    const formIdKey = c.plant('form key that is an id', 'id', 'file');
    const pathId = c.plant('path id', 'id', 'file');
    const pathToken = c.plant('path token', 'token', 'file');
    const queryIdKey = c.plant('query key that is an id', 'id', 'file');
    // `recorded`: the request is one the interception stopped, so the file holds it whole; a request that went out unstopped leaves only its names (path, query keys) in the file
    const body = (tag, recorded) => JSON.stringify({
        plan_id: c.plant(`${tag}: json value`, 'value', recorded ? 'file' : null), [idKey]: c.plant(`${tag}: json value under an id key`, 'value', recorded ? 'file' : null),
        [tokenKey]: c.plant(`${tag}: json value under a token key`, 'value', recorded ? 'file' : null), [weirdKey]: c.plant(`${tag}: json value under a weird key`, 'value', recorded ? 'file' : null),
        nested: { budget: 25, list: [{ id: c.plant(`${tag}: json value in an array`, 'value', recorded ? 'file' : null) }, { id: 2 }], ok: true, none: null },
        // (an array of plain strings, which is what a list of ids or tags is: the elements are values, and the shape says only "str" and how many)
        tags: [c.plant(`${tag}: json string in an array`, 'value', recorded ? 'file' : null), c.plant(`${tag}: another json string in an array`, 'value', recorded ? 'file' : null)],
        advertiser_number: 6100000000000777, long: 'x'.repeat(20000),
    });
    const headers = (tag, recorded) => ({
        'Content-Type': 'application/json', 'X-Request-Id': c.plant(`${tag}: header value`, 'value', recorded ? 'file' : null), 'X-Trace': c.plant(`${tag}: another header value`, 'value', recorded ? 'file' : null),
        Cookie: c.plant(`${tag}: cookie value`, 'value', recorded ? 'dropped' : null), Authorization: c.plant(`${tag}: authorization value`, 'value', recorded ? 'dropped' : null),
    });
    const targetInfos = [
        { targetId: TAB, type: 'page', url: URL_(`${RUN0_PAGE}?aavid=${c.plant('tab url query value')}`) },
        { targetId: 'P-OTHER', type: 'page', url: URL_(`/tools/other/${pathId}`) },
        { targetId: 'W-SHARED', type: 'shared_worker', url: URL_('/sw.js') },
    ];
    const page = miniChrome({ targetInfos, tab: { targetId: TAB, href: URL_(RUN0_PAGE) } });
    let frame;
    const r = await runCapture(RUN0_ARGV, [
        // before the window is armed: the page's own tracking (reaches the platform: only its names are recorded), one write matching the path net (stopped from the first second, recorded in full),
        // one more tracking request to another site
        async (p) => {
            frame = p.attachChild({ sessionId: 'S1', kind: 'iframe', url: `https://${otherHost}/frame?t=${c.plant('frame url query value')}`, waiting: false });
            await frame.ready();
            p.pageSends('b1', 'POST', URL_(`/ad/api/track/${pathId}?${queryIdKey}=1&cb=${c.plant('before arming: query value')}`), { extra: { headers: headers('before arming', false), postData: body('before arming', false) }, noPause: true });
            p.pageSends('b2', 'POST', URL_(`/ad/api/send-self-customer-award?aavid=${c.plant('path net: query value', 'value', 'file')}&a_bogus=${c.plant('path net: a_bogus value', 'value', 'dropped')}`), { extra: { headers: headers('path net', true), postData: body('path net', true) } });
            p.pageSends('b3', 'POST', `https://${otherHost}/collect/${pathToken}?x=${c.plant('other host: query value')}`, { extra: { headers: headers('other host', false), postData: `${formIdKey}=${c.plant('other host: form value')}&b=2` }, noPause: true });
            await p.wait(60);
        },
        // after arming: writes the interception stops (JSON, form, multipart, 50 deep, PUT), one it does not stop (escaped), one in a frame of another site
        async (p) => {
            p.pageSends('w1', 'POST', URL_(`/ad/api/plan/update?plan=${c.plant('write: query value', 'value', 'file')}`), { extra: { headers: headers('write', true), postData: body('write', true) } });
            p.pageSends('w2', 'POST', URL_('/ad/api/pkg/save'), {
                extra: { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Form': c.plant('form write: header value', 'value', 'file') },
                    postData: `name=${c.plant('form write: value', 'value', 'file')}&${formIdKey}=${c.plant('form write: value under an id key', 'value', 'file')}&ids[]=1&ids[]=2&flag=true` },
            });
            const boundary = '----WebKitFormBoundaryQ0';
            const multipart = [
                `--${boundary}`, 'Content-Disposition: form-data; name="title"', '', c.plant('multipart: value', 'value', 'file'),
                `--${boundary}`, `Content-Disposition: form-data; name="${formIdKey}"`, '', c.plant('multipart: value under an id key', 'value', 'file'),
                `--${boundary}`, `Content-Disposition: form-data; name="file"; filename="${c.plant('multipart: file name', 'value', 'file')}.png"`, 'Content-Type: image/png', '', c.plant('multipart: file bytes', 'value', 'file'),
                `--${boundary}--`, '',
            ].join('\r\n');
            p.pageSends('w3', 'POST', URL_('/ad/api/upload'), { extra: { headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, postDataEntries: [{ bytes: b64(multipart) }] } });
            p.pageSends('w4', 'POST', URL_('/ad/api/deep'), { extra: { headers: headers('deep', true), postData: JSON.stringify(deepBody(50, c.plant('deep body: leaf value', 'value', 'file'), c.plant('deep body: key that is an id', 'id', 'file'))) } });
            p.pageSends('w5', 'PUT', URL_(`/ad/api/plan/${pathId}`), { extra: { headers: headers('put', true), postData: body('put', true) } });
            p.pageSends('e1', 'POST', URL_(`/ad/api/escaped?q=${c.plant('escaped: query value')}`), { extra: { headers: headers('escaped', false), postData: body('escaped', false) }, noPause: true });
            frame.pageSends('f1', 'POST', `https://${otherHost}/frame/save?t=${c.plant('frame write: query value', 'value', 'file')}`, { extra: { headers: headers('frame', true), postData: body('frame', true) } });
            await p.wait(120);
        },
    ], { page });
    return { result: r.result, file: r.file, canaries: c, err: r.err, code: r.code };
}

/**
 * Slots that the real writer does not fill but a file can hold (a hand-edited file, a newer or older writer): error texts, page text, an answer, a cookie that kept its value, numbers that are ids, an
 * unknown sentence in `notCovered`. Returns the same object, changed.
 */
export function plantExtras(result, canaries) {
    const c = canaries;
    const bw = result.blockWrites;
    result.sensitive = c.plant('sensitive text');
    result.filter = c.plant('filter text');
    result.landing = { page: URL_(`/tools/${c.plant('landing path id', 'id')}`), title: c.plant('page title text'), onLoginPage: false, sdk: { text: c.plant('sdk text') } };
    result.logoutCalls = [`fxg.jinritemai.com/logout/${c.plant('logout path token', 'token')}`];
    result.block = [...(result.block ?? []), c.plant('block text that is an id', 'id'), c.plant('block text with = and a space', 'weird')];
    result.driver = { ran: true, ok: true, steps: [{ do: 'click', detail: { text: c.plant('driver page text') } }], page: { title: c.plant('driver page title') } };
    result.raw = [{ type: 'XHR', method: 'POST', url: URL_(`/ad/api/read?x=${c.plant('raw: url query value')}`), status: 200, requestHeaders: { Cookie: c.plant('raw: cookie value') }, requestBody: c.plant('raw: request body'), responseBody: JSON.stringify({ [c.plant('raw: answer key that is an id', 'id')]: c.plant('raw: answer value') }) }];
    result.rawIncomplete = c.plant('raw incomplete text');
    bw.notFailed = [{ method: 'POST', host: `h${c.plant('notFailed host label', 'id')}.example.test`, path: `/ad/${c.plant('notFailed path id', 'id')}`, error: c.plant('notFailed error text') }];
    bw.leftPage = { navigated: false, scriptsOff: 0, frames: 0, intercepted: 0, error: c.plant('leftPage error text') };
    bw.logoutGuard = { active: true, intercepted: 0 };
    bw.uncovered.push({ kind: 'other tab of the site', reason: c.plant('uncovered reason text'), targetId: c.plant('uncovered target id', 'token'), url: `https://x.example.test/p/${c.plant('uncovered path id', 'id')}?q=${c.plant('uncovered query value')}` });
    bw.uncovered.push({ kind: c.plant('uncovered kind that is free text'), reason: 'r', targetId: null, url: '' });
    bw.notCovered.push(`the run failed (${c.plant('notCovered: failure text')}): what happened after that is not known`);
    bw.notCovered.push(`the tab this run opened was closed without having been left under the interception (${c.plant('notCovered: leave error text')}): what its pagehide / unload handlers sent as it closed was not stopped`);
    bw.notCovered.push(c.plant('notCovered: an unknown sentence'));
    bw.attached.push({ kind: 'iframe', url: `https://x.example.test/${c.plant('attached path id', 'id')}?t=${c.plant('attached query value')}` });
    bw.websocketFrames = [{ url: `wss://x.example.test/${c.plant('websocket path token', 'token')}`, frames: 7, bytes: Number(c.plant('websocket bytes that is an id', 'id')) }];
    bw.note = c.plant('note text');
    bw.autoAttach = { on: false, error: c.plant('autoAttach error text') };
    result.blockedRaw[0].answerError = c.plant('answerError text');
    result.blockedRaw[0].headers.Cookie = c.plant('cookie with its value (not dropped: a hand-edited file)');
    result.blockedRaw[0].pattern = c.plant('pattern that is an id', 'id');
    result.blockedRaw[1].postData = c.plant('post data that is plain text');
    result.blockedRaw[2].postDataBytes = Number(c.plant('postDataBytes that is an id', 'id'));
    result.blockedRaw[3].context = { kind: 'iframe', url: `https://x.example.test/${c.plant('context path id', 'id')}?t=${c.plant('context query value')}` };
    // what the network layer said of a request (statuses, failures) and why one was not sent: a status that is an id, failure and reason texts that are no words of Chrome or of the writer
    result.notSent = [{ method: 'POST', host: 'mcs.example.test', path: '/list', type: 'XHR', count: 1, statuses: [Number(c.plant('notSent status that is an id', 'id'))], queryKeys: [], bodyKinds: [], bodyKeys: [], headerNames: [], via: ['page'],
        failures: [c.plant('notSent failure text'), `net::ERR_FAILED (${c.plant('notSent CORS error that is an id', 'id')})`], why: [c.plant('notSent reason text'), `its CORS preflight was refused (${c.plant('notSent reason that is an id', 'id')})`] }];
    if (bw.escaped?.[0]) bw.escaped[0].failures = [c.plant('escaped failure text')];
    return result;
}

/** A file with the mode `capture --out` gives it (0600) unless told otherwise, whatever the umask. */
export function privateFile(dir, name, content, mode = 0o600) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content), { mode });
    fs.chmodSync(file, mode);
    return file;
}

/** A temporary directory the hermetic guard removes when the test process ends (its name starts with "dy-"). */
export const scratchDir = (label = 'capnames') => fs.mkdtempSync(path.join(os.tmpdir(), `dy-${label}-`));

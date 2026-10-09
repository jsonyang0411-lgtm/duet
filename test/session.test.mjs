import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    SESSION_FORMAT, checkSessionFile, defaultSessionPath, describeEntry, entryFor, normalizeSession,
    readSessionFile, readSessionFileIfPresent, writeSessionFile,
} from '../src/session.mjs';
import { SITES } from '../src/sites.mjs';

// Every cookie value here is made up.
function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'dy-session-test-'));
}

const NOW = Date.parse('2026-09-29T02:00:00Z');
const entry = (over = {}) => ({
    source: 'chrome-cdp', exportedAt: '2026-09-29T01:00:00.000Z', browser: 'Chrome/153.0.0.0', userAgent: 'UA-TEST/1',
    context: { aavid: '123456' },
    cookies: [
        { name: 'sid', value: 'FAKE-SESSION-VALUE', domain: 'jinritemai.com', path: '/', hostOnly: false, secure: true, httpOnly: true, sameSite: 'Lax', expires: null },
        { name: 'tok', value: 'FAKE-TOKEN-VALUE', domain: 'fxg.jinritemai.com', path: '/', hostOnly: true, secure: false, httpOnly: false, sameSite: null, expires: NOW / 1000 + 7200 },
        { name: 'old', value: 'FAKE-OLD-VALUE', domain: 'fxg.jinritemai.com', path: '/', hostOnly: true, secure: false, httpOnly: false, sameSite: null, expires: NOW / 1000 - 60 },
    ],
    ...over,
});

test('a written session file is 0600 in a 0700 directory, and reads back as it was', () => {
    const dir = path.join(tmpDir(), 'nested', 'dy');
    const file = path.join(dir, 'session.json');
    writeSessionFile(file, { sites: { fxg: entry() } });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.deepEqual(fs.readdirSync(dir), ['session.json'], 'no temporary file is left behind');
    const back = readSessionFile(file);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).format, SESSION_FORMAT);
    assert.deepEqual(back.sites.fxg.cookies.map((c) => [c.name, c.value, c.domain, c.hostOnly, c.secure, c.expires === null]), [
        ['sid', 'FAKE-SESSION-VALUE', 'jinritemai.com', false, true, true],
        ['tok', 'FAKE-TOKEN-VALUE', 'fxg.jinritemai.com', true, false, false],
        ['old', 'FAKE-OLD-VALUE', 'fxg.jinritemai.com', true, false, false],
    ]);
    assert.equal(back.sites.fxg.userAgent, 'UA-TEST/1');
    assert.deepEqual(back.sites.fxg.context, { aavid: '123456' });
    assert.equal(entryFor(back, SITES.fxg), back.sites.fxg);
    assert.equal(entryFor(back, SITES.compass), null);
});

test('rewriting keeps the mode; other sites already in the file survive a merge done by the caller', () => {
    const file = path.join(tmpDir(), 'session.json');
    writeSessionFile(file, { sites: { fxg: entry() } });
    const first = readSessionFileIfPresent(file);
    writeSessionFile(file, { sites: { ...first.sites, compass: entry({ context: {} }) } });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(Object.keys(readSessionFile(file).sites).sort(), ['compass', 'fxg']);
    assert.deepEqual(readSessionFileIfPresent(path.join(tmpDir(), 'none.json')).sites, {});
});

test('a session file other users can open is refused, and the error carries no cookie value', () => {
    const file = path.join(tmpDir(), 'session.json');
    writeSessionFile(file, { sites: { fxg: entry() } });
    fs.chmodSync(file, 0o644);
    assert.throws(() => readSessionFile(file), (err) => {
        assert.equal(err.code, 'SESSION_FILE_PERMISSIONS');
        assert.equal(err.exitCode, 2);
        assert.match(err.hint, /chmod 600/);
        assert.doesNotMatch(`${err.message}${err.hint}`, /FAKE-/);
        return true;
    });
    fs.chmodSync(file, 0o640);
    assert.throws(() => checkSessionFile(file), /SESSION_FILE_PERMISSIONS/);
    fs.chmodSync(file, 0o600);
    assert.ok(checkSessionFile(file));
});

test('a symbolic link is neither read nor written through', () => {
    const dir = tmpDir();
    const real = path.join(dir, 'real.json');
    writeSessionFile(real, { sites: { fxg: entry() } });
    const link = path.join(dir, 'link.json');
    fs.symlinkSync(real, link);
    assert.throws(() => readSessionFile(link), /SESSION_FILE_UNSAFE/);
    assert.throws(() => writeSessionFile(link, { sites: {} }), /SESSION_FILE_UNSAFE/);
    assert.equal(readSessionFile(real).sites.fxg.cookies.length, 3, 'the target was left alone');
});

test('a file that is not JSON is refused without quoting its content', () => {
    const file = path.join(tmpDir(), 'session.json');
    fs.writeFileSync(file, 'sid=FAKE-RAW-COOKIE-VALUE; other=2', { mode: 0o600 });
    assert.throws(() => readSessionFile(file), (err) => {
        assert.equal(err.code, 'SESSION_FILE_INVALID');
        assert.doesNotMatch(err.message, /FAKE-RAW/);
        return true;
    });
    fs.writeFileSync(file, '{"format":"other"}', { mode: 0o600 });
    assert.throws(() => readSessionFile(file), /unrecognised session file/);
});

test('a missing file says how to get one', () => {
    assert.throws(() => readSessionFile(path.join(tmpDir(), 'absent.json')), (err) => {
        assert.equal(err.code, 'NO_SESSION_FILE');
        assert.equal(err.exitCode, 2);
        assert.match(err.hint, /session export/);
        return true;
    });
});

test('foreign cookie exports are read, keeping only what applies to each site; session and ms expiries are understood', () => {
    const list = [
        { name: 'sid', value: 'v1', domain: '.jinritemai.com', path: '/', expires: -1, secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'fx', value: 'v2', domain: 'fxg.jinritemai.com', expirationDate: NOW / 1000 + 100, hostOnly: true, sameSite: 'no_restriction' },
        { name: 'ms', value: 'v3', domain: '.compass.jinritemai.com', expires: NOW + 100_000 },
        { name: 'foreign', value: 'v4', domain: '.example.com' },
        { name: 'broken', domain: '.jinritemai.com' },
    ];
    for (const json of [list, { cookies: list }]) {
        const { sites, warnings } = normalizeSession(json);
        assert.deepEqual(warnings, ['1 malformed cookie entries were dropped']);
        assert.deepEqual(sites.fxg.cookies.map((c) => c.name), ['sid', 'fx']);
        assert.deepEqual(sites.compass.cookies.map((c) => c.name), ['sid', 'ms']);
        assert.deepEqual(sites.qianchuan.cookies.map((c) => c.name), ['sid']);
        assert.equal(sites.fxg.source, 'file-import');
        assert.equal(sites.fxg.userAgent, null);
        assert.equal(sites.fxg.cookies[0].expires, null, 'expires -1 is a session cookie');
        assert.equal(sites.fxg.cookies[1].sameSite, 'None');
        assert.equal(sites.compass.cookies[1].expires, (NOW + 100_000) / 1000, 'a millisecond timestamp is converted to seconds');
        assert.ok(!Object.values(sites).some((e) => e.cookies.some((c) => c.name === 'foreign')));
    }
});

test('context keeps only an account id of digits and a plain version string', () => {
    const json = { format: SESSION_FORMAT, sites: { qianchuan: { cookies: [], context: { aavid: '12ab', gfversion: '1.2.3; drop' } } } };
    assert.deepEqual(normalizeSession(json).sites.qianchuan.context, {});
    const ok = { format: SESSION_FORMAT, sites: { qianchuan: { cookies: [], context: { aavid: '9988', gfversion: '1.0.0.123', extra: 'x' } } } };
    assert.deepEqual(normalizeSession(ok).sites.qianchuan.context, { aavid: '9988', gfversion: '1.0.0.123' });
    assert.deepEqual(normalizeSession({ format: SESSION_FORMAT, sites: { nosuchsite: { cookies: [] } } }).warnings, ['ignored an entry for the unknown site "nosuchsite"']);
});

test('a summary counts and names things but never shows a value', () => {
    const d = describeEntry(entry(), NOW);
    assert.deepEqual(d, {
        source: 'chrome-cdp', browser: 'Chrome/153.0.0.0', exportedAt: '2026-09-29T01:00:00.000Z', ageMinutes: 60,
        cookies: 3, expired: 1, sessionCookies: 1, timedCookies: 1, earliestExpiry: '2026-09-29T04:00:00.000Z',
        userAgent: true, contextKeys: ['aavid'],
    });
    assert.doesNotMatch(JSON.stringify(d), /FAKE-|123456|UA-TEST/);
});

test('the default location is under the home directory unless DY_SESSION_FILE says otherwise', () => {
    assert.equal(defaultSessionPath({}), path.join(os.homedir(), '.douyin-engineering', 'session.json'));
    assert.equal(defaultSessionPath({ DY_SESSION_FILE: '/tmp/x/s.json' }), '/tmp/x/s.json');
});

test('a site entry that is not an object is dropped with a warning; a "sites" that is not an object is refused', () => {
    const r = normalizeSession({ format: SESSION_FORMAT, sites: { fxg: null, compass: 'x', qianchuan: [], buyin: { cookies: [] } } });
    assert.deepEqual(Object.keys(r.sites), ['buyin']);
    assert.deepEqual(r.warnings, ['fxg: the entry is not an object and was dropped', 'compass: the entry is not an object and was dropped', 'qianchuan: the entry is not an object and was dropped']);
    for (const sites of [[], 'fxg', 5]) {
        assert.throws(() => normalizeSession({ format: SESSION_FORMAT, sites }), (err) => err.code === 'SESSION_FILE_INVALID' && err.exitCode === 2);
    }
});

test('reading reports the mode from the descriptor that was checked, and an absent file as not existing', () => {
    const file = path.join(tmpDir(), 'session.json');
    assert.deepEqual(readSessionFileIfPresent(file), { file, exists: false, mode: null, sites: {}, warnings: [] });
    writeSessionFile(file, { sites: { fxg: entry() } });
    const s = readSessionFileIfPresent(file);
    assert.equal(s.exists, true);
    assert.equal(s.mode, 0o600);
    assert.deepEqual(Object.keys(s.sites), ['fxg']);
});

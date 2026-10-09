import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// tools/start-debug-chrome.sh starts a Chrome with a debugging port and a profile folder of its own. Most of these tests run it with --print (the rehearsal), or with arguments, or in a state,
// that it refuses — in a way that starts nothing: they start no browser and connect to no port. The "Chrome" they hand it is a program that would write a marker file if it were ever run; the
// tests assert that it never is. The last group runs the REAL start path, with STAND-IN programs instead of a browser: a few lines of node that write down the arguments they were given and
// then open the port they were told, stay alive and open nothing, or end at once, and that end when the test says so (or after a minute). They test the script's own start, its wait and its
// exit statuses; a stand-in is not Chrome, and nothing here says what a real Chrome does with those arguments.
// What the script asks about the port (lsof, ss, node) is a stub in a folder the test puts first on a PATH that holds nothing else but the few plain tools the script needs, so what a
// test sees does not depend on what is listening on the machine (the operator's own debug Chrome may hold 9222) or on which of those programs the machine has. The same folder can hold a stub
// `uname`, so that the macOS and Linux parts of the script run on whichever machine the tests are on. Every child gets a scratch HOME and the DY_ variables pointed at nothing, as the other
// tests do.

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'tools', 'start-debug-chrome.sh');
const WORK = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-chrome-')));
const HOME = path.join(WORK, 'home');
fs.mkdirSync(HOME);
const MARK = path.join(WORK, 'chrome-ran.txt');
const FAKE_CHROME = path.join(WORK, 'fake-chrome');
fs.writeFileSync(FAKE_CHROME, `#!/bin/bash\necho "$@" >> '${MARK}'\n`);
fs.chmodSync(FAKE_CHROME, 0o755);
const DARWIN = process.platform === 'darwin';

after(() => {
    assert.equal(fs.existsSync(MARK), false, 'the stand-in for Chrome was never run');
});

/** The environment of every child process of this file: a scratch HOME and the DY_ variables pointed at nothing (and nothing else of the operator's). */
const childEnv = (extra = {}) => ({ HOME, TMPDIR: WORK, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(WORK, 'no-session.json'), ...extra });

/** Where `command -v name` finds a program on the PATH this process has (plus the system folders), or null. */
function find(name) {
    const r = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8', env: childEnv({ PATH: `${process.env.PATH}:/usr/sbin:/usr/bin:/sbin:/bin` }) });
    const found = r.stdout.trim();
    return r.status === 0 && found.startsWith('/') ? found : null;
}

const PLAIN_TOOLS = ['uname', 'dirname', 'basename', 'ps', 'readlink', 'cat', 'mkdir', 'chmod', 'sleep', 'nohup', 'tr'];
let counter = 0;

/** A fresh folder of links to the plain tools, plus the given stubs (name -> script body) and the given real programs (name -> path). It is the whole PATH of a run. A stub takes the place of the
 *  plain tool of its name (it is written as a file of its own: writing through a link would overwrite the real program). */
function toolbox({ stubs = {}, real = {} } = {}) {
    const dir = path.join(WORK, `tools-${counter++}`);
    fs.mkdirSync(dir);
    for (const name of PLAIN_TOOLS) {
        if (Object.hasOwn(stubs, name)) continue;
        const where = find(name);
        assert.ok(where, `${name} is on this machine`);
        fs.symlinkSync(where, path.join(dir, name));
    }
    for (const [name, body] of Object.entries(stubs)) {
        fs.writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`);
        fs.chmodSync(path.join(dir, name), 0o755);
    }
    for (const [name, where] of Object.entries(real)) fs.symlinkSync(where, path.join(dir, name));
    return dir;
}

const NOBODY = 'exit 1';
const holder = (pid, command, user) => `printf 'p${pid}\\nc${command}\\nL${user}\\nf12\\n'`;

function run(args, { tools = toolbox({ stubs: { lsof: NOBODY } }), env = {}, timeout = 30000, umask = null } = {}) {
    // with `umask`, the script is started by a shell that has set it (so that a test does not depend on the umask of whoever runs the suite)
    const [program, argv] = umask === null ? [SCRIPT, args] : ['/bin/sh', ['-c', `umask ${umask}; exec "$0" "$@"`, SCRIPT, ...args]];
    const r = spawnSync(program, argv, {
        encoding: 'utf8', timeout,
        env: childEnv({ PATH: tools, ...env }),
    });
    assert.equal(r.error, undefined, String(r.error));
    return { status: r.status, out: r.stdout, err: r.stderr };
}

const withChrome = (...args) => ['--chrome', FAKE_CHROME, ...args];
const home = (...parts) => path.join(HOME, ...parts);
const DEFAULT_PROFILE = DARWIN ? home('Library', 'Application Support', 'Google', 'Chrome-Debug') : home('.config', 'google-chrome-debug');
/** Chrome's own data folders on this platform, inside the scratch HOME. */
const OWN_DATA = DARWIN
    ? [home('Library', 'Application Support', 'Google', 'Chrome'), home('Library', 'Application Support', 'Google', 'Chrome Beta'), home('Library', 'Application Support', 'Chromium')]
    : [home('.config', 'google-chrome'), home('.config', 'google-chrome-beta'), home('.config', 'chromium')];

test('the script is an executable bash script for bash 3.2, and its code holds no command that stops, closes, copies, deletes, opens through the system or connects', () => {
    const text = fs.readFileSync(SCRIPT, 'utf8');
    assert.equal(text.split('\n')[0], '#!/bin/bash');
    assert.ok((fs.statSync(SCRIPT).mode & 0o111) === 0o111, 'executable by everyone who can read it');
    const code = text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
    const banned = [
        [/\bkill\b|\bpkill\b|\bkillall\b/, 'stops a process'],
        [/\brm\s|\brmdir\b|\bunlink\b/, 'deletes'],
        [/\bcp\s|\bmv\s|\brsync\b|\bditto\b|\btar\s|\bzip\b/, 'copies or moves'],
        [/\bopen\s+-|\bosascript\b|\bxdg-open\b/, 'hands the work to the system instead of starting the program it was given'],
        [/\bcurl\b|\bwget\b|\bnc\s|\bncat\b|\/dev\/tcp|\/dev\/udp/, 'connects to something'],
        [/\bsqlite3\b|\bsecurity\s|\bCookies\b|\bLogin Data\b|\bWeb Data\b/, 'reads a store of the browser'],
        [/declare -A|\bmapfile\b|\breadarray\b|\$\{[^}]*(,,|\^\^)[^}]*\}/, 'needs a newer bash than the 3.2 macOS ships'],
    ];
    for (const [pattern, why] of banned) assert.doesNotMatch(code, pattern, `the script ${why}`);
    // the one program it starts is the Chrome it was given, once
    assert.equal((code.match(/nohup "\$CHROME"/g) ?? []).length, 1);
    // the default wait is 20 s, in the code and in what the usage says
    assert.match(code, /^DEFAULT_WAIT=20$/m);
    assert.ok(run(['--help']).out.includes('1-600 (default 20)'));
});

test('--help prints the usage and exits 0 without starting anything', () => {
    const r = run(['--help']);
    assert.equal(r.status, 0, r.err);
    for (const word of ['--print', '--port', '--user-data-dir', '--chrome', '--wait', 'Refuses']) assert.ok(r.out.includes(word), `the usage names ${word}`);
    assert.equal(run(['-h']).out, r.out);
});

test('--print with the defaults: port 9222, the dedicated profile folder, the project\'s flags — and nothing is started or created', () => {
    const before = fs.readdirSync(HOME);
    const r = run(withChrome('--print'));
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /dry run, nothing is started or created/);
    assert.ok(r.out.includes(`chrome   : ${FAKE_CHROME}`));
    assert.ok(r.out.includes('port     : 9222 (free)'));
    assert.ok(r.out.includes(`profile  : ${DEFAULT_PROFILE} (will be created, mode 0700)`));
    const command = r.out.split('\n').find((line) => line.startsWith('  command  : '));
    assert.equal(command, `  command  : "${FAKE_CHROME}" --remote-debugging-port=9222 --remote-allow-origins='*' --user-data-dir="${DEFAULT_PROFILE}" --no-first-run --no-default-browser-check`);
    assert.ok(r.out.includes(`node "${ROOT}/bin/dy.mjs" doctor`), 'the next step is dy doctor');
    assert.ok(!r.out.includes('DY_CDP_ENDPOINT'), 'dy looks at 9222 by itself, so no variable is suggested');
    assert.equal(r.err, '');
    assert.equal(fs.existsSync(DEFAULT_PROFILE), false, 'the profile folder was not created');
    assert.deepEqual(fs.readdirSync(HOME), before, 'nothing appeared in the home folder');
    assert.equal(fs.existsSync(MARK), false);
});

test('--print with another port, another profile folder (both spellings), and an existing folder', () => {
    const profile = path.join(WORK, 'my-profile');
    let r = run(withChrome('--print', '--port', '9333', '--user-data-dir', profile));
    assert.equal(r.status, 0, r.err);
    assert.ok(r.out.includes('port     : 9333 (free)'));
    assert.ok(r.out.includes(`profile  : ${profile} (will be created, mode 0700)`));
    assert.ok(r.out.includes('--remote-debugging-port=9333'));
    assert.ok(r.out.includes('export DY_CDP_ENDPOINT=http://127.0.0.1:9333'), 'dy is told where to look');
    assert.equal(fs.existsSync(profile), false);
    fs.mkdirSync(profile);
    r = run(withChrome('--print', '--port=9444', `--user-data-dir=${profile}`));
    assert.equal(r.status, 0, r.err);
    assert.ok(r.out.includes(`profile  : ${profile} (exists)`));
    assert.ok(r.out.includes('--remote-debugging-port=9444'));
    assert.equal(fs.readdirSync(profile).length, 0, 'an existing folder is not written into either');
    // a folder that is only reached through a link is shown as the disk spells it
    const link = path.join(WORK, 'link-to-profile');
    fs.symlinkSync(profile, link);
    assert.ok(run(withChrome('--print', '--user-data-dir', link)).out.includes(`profile  : ${profile} (exists)`));
});

test('arguments that are wrong exit 2 with a sentence, and start nothing', () => {
    const cases = [
        [['--frob'], /unknown argument: --frob/],
        [['--port'], /--port needs a value/],
        [['--user-data-dir'], /--user-data-dir needs a value/],
        [['--chrome'], /--chrome needs a value/],
        [['--port', 'abc'], /--port must be a whole number from 1024 to 65535/],
        [['--port', ''], /--port must be a whole number/],
        [['--port', '80'], /--port must be from 1024 to 65535 \(got 80\)/],
        [['--port', '1023'], /from 1024 to 65535/],
        [['--port', '65536'], /from 1024 to 65535/],
        [['--port', '123456'], /--port must be from 1024 to 65535/],
        [['--port', '99999999999999999999'], /--port must be from 1024 to 65535/],
        [['--port', '-9222'], /--port must be a whole number/],
        [['--wait'], /--wait needs a value/],
        [['--wait', 'abc'], /--wait must be a whole number of seconds from 1 to 600/],
        [['--wait', ''], /--wait must be a whole number of seconds from 1 to 600/],
        [['--wait', '0'], /--wait must be a whole number of seconds from 1 to 600 \(got 0\)/],
        [['--wait', '601'], /--wait must be a whole number of seconds from 1 to 600 \(got 601\)/],
        [['--wait', '99999999999'], /--wait must be a whole number of seconds from 1 to 600/],
        [['--wait=-5'], /--wait must be a whole number of seconds from 1 to 600/],
        [['--user-data-dir', 'relative/dir'], /must be an absolute path/],
        [['--user-data-dir', ''], /--user-data-dir is empty/],
        [['--user-data-dir', DEFAULT_PROFILE, '--chrome', '/nonexistent/chrome'], /--chrome is not an executable file/],
        [['--chrome', WORK], /--chrome is not an executable file/],
    ];
    for (const [args, message] of cases) {
        // (the stand-in for Chrome goes first, so that an option that is missing its value is the last word and takes nothing after it)
        const r = run(['--print', ...(args.includes('--chrome') ? [] : ['--chrome', FAKE_CHROME]), ...args]);
        assert.equal(r.status, 2, `${args.join(' ')}: ${r.err}`);
        assert.match(r.err, message, args.join(' '));
        assert.equal(r.out, '', 'nothing is printed as a plan when the arguments are wrong');
    }
    assert.equal(fs.existsSync(MARK), false);
});

test('--wait takes whole numbers of seconds from 1 to 600 (leading zeros read as decimal), in both spellings — the rehearsal accepts them and starts nothing', () => {
    for (const [given, seconds] of [['1', 1], ['600', 600], ['007', 7], ['08', 8], ['010', 10]]) {
        const r = run(withChrome('--print', '--wait', given));
        assert.equal(r.status, 0, `--wait ${given}: ${r.err}`);
        assert.ok(r.out.includes(`  wait     : ${seconds} s for the port to have a listener once Chrome is started\n`), `--wait ${given} is ${seconds} seconds, not an octal number: ${r.out}`);
    }
    assert.ok(run(withChrome('--print', '--wait=600')).out.includes('wait     : 600 s'));
    assert.ok(run(withChrome('--print')).out.includes('wait     : 20 s'), 'the default is 20 seconds');
    assert.equal(fs.existsSync(MARK), false);
});

test('a profile folder that is, lies inside or holds one of Chrome\'s own data folders is refused with exit 2 — through a link and a folder that does not exist yet as well', () => {
    try {
        refusesOwnDataFolders();
    } finally {
        fs.rmSync(path.join(HOME, DARWIN ? 'Library' : '.config'), { recursive: true, force: true });
    }
});

function refusesOwnDataFolders() {
    const real = OWN_DATA[0];
    const ancestors = DARWIN ? [HOME, home('Library'), home('Library', 'Application Support'), home('Library', 'Application Support', 'Google'), '/'] : [HOME, home('.config'), '/'];
    const refused = [...OWN_DATA, path.join(real, 'Default'), path.join(real, 'Profile 1', 'Cache'), `${real}/`, ...ancestors];
    for (const folder of refused) {
        const r = run(withChrome('--print', '--user-data-dir', folder));
        assert.equal(r.status, 2, `${folder}: ${r.err}`);
        assert.match(r.err, /Chrome's own data folder/, folder);
        assert.equal(r.out, '');
    }
    // the folder really exists, and a link reaches it
    fs.mkdirSync(real, { recursive: true });
    const link = path.join(WORK, 'link-to-chrome-data');
    fs.symlinkSync(real, link);
    const viaLink = run(withChrome('--print', '--user-data-dir', link));
    assert.equal(viaLink.status, 2, viaLink.err);
    assert.match(viaLink.err, /Chrome's own data folder/);
    // a sibling that merely starts with the same letters is a folder of its own
    const sibling = run(withChrome('--print', '--user-data-dir', `${real}-Debug`));
    assert.equal(sibling.status, 0, sibling.err);
    // the default is not refused
    assert.equal(run(withChrome('--print')).status, 0);
}

test('a port that has a listener is refused with exit 1 and the holder is named — lsof says who; the plan is still printed; nothing is started', () => {
    const one = run(withChrome('--print', '--port', '9555'), { tools: toolbox({ stubs: { lsof: holder(4242, 'Google Chrome', 'someone') } }) });
    assert.equal(one.status, 1, one.err);
    assert.match(one.err, /REFUSED: port 9555 already has a listener: Google Chrome \(pid 4242, user someone\)\./);
    assert.match(one.err, /Nothing was started and nothing was touched/);
    assert.match(one.err, /If that is your debug Chrome, you do not need this script: run  node ".*bin\/dy\.mjs" doctor/);
    assert.ok(one.out.includes('port     : 9555 (in use)'), 'the rehearsal says what it found');
    const two = run(withChrome('--print'), { tools: toolbox({ stubs: { lsof: `${holder(11, 'node', 'a')}; ${holder(22, 'Google Chrome Helper', 'b')}` } }) });
    assert.equal(two.status, 1);
    assert.match(two.err, /Google Chrome Helper \(pid 22, user b\)/);
    assert.match(two.err, /node \(pid 11, user a\)/);
    // lsof is asked about this port, listeners only, by number and address — never a connection
    const asked = path.join(WORK, 'lsof-args.txt');
    run(withChrome('--print', '--port', '9556'), { tools: toolbox({ stubs: { lsof: `echo "$@" > '${asked}'; exit 1` } }) });
    assert.match(fs.readFileSync(asked, 'utf8'), /-iTCP:9556 -sTCP:LISTEN/);
    assert.equal(fs.existsSync(MARK), false);
});

test('without lsof, ss names the holder; with a stub that sees nobody the port is free', () => {
    const line = 'LISTEN 0      511        127.0.0.1:9557       0.0.0.0:*    users:(("chrome",pid=12345,fd=45))';
    const r = run(withChrome('--print', '--port', '9557'), { tools: toolbox({ stubs: { ss: `echo '${line}'` } }) });
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, /port 9557 already has a listener: chrome \(pid 12345, user \?\)/);
    const free = run(withChrome('--print', '--port', '9557'), { tools: toolbox({ stubs: { ss: 'exit 0' } }) });
    assert.equal(free.status, 0, free.err);
    assert.ok(free.out.includes('port     : 9557 (free)'));
});

test('with neither lsof nor ss, node binds the port to find out: a taken port is refused (the holder cannot be named), a free one is free; with no node either the port is not checked', async () => {
    const withNode = () => toolbox({ real: { node: process.execPath } });
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const taken = server.address().port;
        const r = run(withChrome('--print', '--port', String(taken)), { tools: withNode() });
        assert.equal(r.status, 1, r.err);
        assert.match(r.err, new RegExp(`port ${taken} is already in use, by a program that could not be named \\(neither lsof nor ss is installed\\)`));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
    const free = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
    const ok = run(withChrome('--print', '--port', String(free)), { tools: withNode() });
    assert.equal(ok.status, 0, ok.err);
    assert.ok(ok.out.includes(`port     : ${free} (free, checked by binding it on 127.0.0.1)`));
    const none = run(withChrome('--print', '--port', String(free)), { tools: toolbox() });
    assert.equal(none.status, 0, none.err);
    assert.ok(none.out.includes('(not checked: no lsof, ss or node)'));
});

test('the real lsof, when the machine has it, names this very process as the holder of a port it listens on', async (t) => {
    const lsof = find('lsof');
    if (lsof === null) { t.skip('no lsof on this machine'); return; }
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const r = run(withChrome('--print', '--port', String(server.address().port)), { tools: toolbox({ real: { lsof } }) });
        assert.equal(r.status, 1, r.err);
        assert.match(r.err, new RegExp(`already has a listener: .* \\(pid ${process.pid}, user `));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('a profile folder that a running process has open (Chrome\'s SingletonLock names the pid) is refused with exit 1; a lock of a process that is gone is not', () => {
    const profile = path.join(WORK, 'locked-profile');
    fs.mkdirSync(profile);
    fs.symlinkSync(`somehost-${process.pid}`, path.join(profile, 'SingletonLock'));
    const r = run(withChrome('--print', '--user-data-dir', profile));
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, new RegExp(`already open in a running process: pid ${process.pid} `));
    assert.match(r.err, /Nothing was started/);
    assert.ok(r.out.includes(`exists, OPEN in a running process (pid ${process.pid})`));
    // a process that has ended
    const gone = spawnSync(process.execPath, ['-e', '0'], { env: childEnv({ PATH: '/usr/bin:/bin' }) }).pid;
    fs.rmSync(path.join(profile, 'SingletonLock'));
    fs.symlinkSync(`somehost-${gone}`, path.join(profile, 'SingletonLock'));
    const stale = run(withChrome('--print', '--user-data-dir', profile));
    assert.equal(stale.status, 0, stale.err);
    assert.match(stale.out, new RegExp(`a stale lock from pid ${gone}, which is gone`));
    // a link that names no pid
    fs.rmSync(path.join(profile, 'SingletonLock'));
    fs.symlinkSync('not-a-lock', path.join(profile, 'SingletonLock'));
    assert.equal(run(withChrome('--print', '--user-data-dir', profile)).status, 0);
    // the port is reported first when both are against it
    fs.rmSync(path.join(profile, 'SingletonLock'));
    fs.symlinkSync(`somehost-${process.pid}`, path.join(profile, 'SingletonLock'));
    const both = run(withChrome('--print', '--user-data-dir', profile), { tools: toolbox({ stubs: { lsof: holder(7, 'node', 'x') } }) });
    assert.equal(both.status, 1);
    assert.match(both.err, /port 9222 already has a listener/);
    assert.ok(both.out.includes('OPEN in a running process'), 'and the rehearsal still shows the profile');
});

test('without --chrome the script finds Chrome where the platform keeps it, or says that there is none — either way it starts nothing', () => {
    const r = run(['--print']);
    if (r.status === 0) {
        const chosen = r.out.split('\n').find((line) => line.startsWith('  chrome   : ')).slice('  chrome   : '.length);
        assert.ok(chosen.startsWith('/') && fs.existsSync(chosen), `the Chrome it chose exists: ${chosen}`);
    } else {
        assert.equal(r.status, 2, r.err);
        assert.match(r.err, /no Chrome found; install Google Chrome or give --chrome <path to the executable>/);
    }
    assert.equal(fs.existsSync(MARK), false);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// letter case and XDG_CONFIG_HOME in the guard against Chrome's own data folders (the review of 2026-10-09: a lower-case spelling of the folder passed on macOS, where the disk ignores case)

/** A toolbox whose `uname` says `os`, so that the macOS or the Linux part of the script runs whichever machine the tests are on. */
const asOs = (os, stubs = {}) => toolbox({ stubs: { lsof: NOBODY, uname: `echo ${os}`, ...stubs } });
/** The first of Chrome's own data folders on each platform, as the parts below the scratch HOME. */
const OWN_FIRST = { Darwin: ['Library', 'Application Support', 'Google', 'Chrome'], Linux: ['.config', 'google-chrome'] };

for (const os of ['Darwin', 'Linux']) {
    test(`${os}: a profile folder spelled in other letters than Chrome's own data folder is refused as that folder — it may be the same folder on a disk that ignores case — whether it exists or not`, () => {
        const own = OWN_FIRST[os];
        const spelled = (change, ...more) => path.join(HOME, ...own.map(change), ...more);
        const lower = (p) => p.toLowerCase();
        const upper = (p) => p.toUpperCase();
        const tools = asOs(os);
        const refused = (folder) => {
            const r = run(withChrome('--print', '--user-data-dir', folder), { tools });
            assert.equal(r.status, 2, `${folder}: ${r.err}`);
            assert.match(r.err, /Chrome's own data folder/, folder);
            assert.equal(r.out, '', 'no plan is printed');
        };
        const fine = (folder) => {
            const r = run(withChrome('--print', '--user-data-dir', folder), { tools });
            assert.equal(r.status, 0, `${folder}: ${r.err}`);
        };
        const inside = [spelled(lower), spelled(upper), spelled(lower, 'default'), spelled(upper, 'Profile 1', 'Cache'), `${spelled(lower)}/`];
        const above = [path.join(HOME, own[0].toLowerCase()), path.join(HOME, ...own.slice(0, -1).map(upper))];
        const ofItsOwn = [`${spelled(lower)}-debug`, `${spelled(upper)} Debug`];
        try {
            for (const folder of [...inside, ...above]) refused(folder); // nothing of Chrome's is there yet
            for (const folder of ofItsOwn) fine(folder);
            fs.mkdirSync(path.join(HOME, ...own), { recursive: true }); // Chrome's folder is there now
            for (const folder of [...inside, ...above]) refused(folder);
            for (const folder of ofItsOwn) fine(folder);
        } finally {
            fs.rmSync(path.join(HOME, own[0]), { recursive: true, force: true });
        }
        assert.equal(fs.existsSync(MARK), false);
    });
}

test('Linux: Chrome\'s default data folder is under XDG_CONFIG_HOME when that is set, so a profile folder there is refused as well as one under ~/.config; the script\'s own default sits beside it', () => {
    const xdg = path.join(WORK, 'xdg-config'); // not below the scratch HOME
    const tools = asOs('Linux');
    const env = { XDG_CONFIG_HOME: xdg };
    for (const folder of [path.join(xdg, 'google-chrome'), path.join(xdg, 'chromium'), path.join(xdg, 'google-chrome', 'Default'), path.join(xdg, 'GOOGLE-CHROME'), xdg, path.join(HOME, '.config', 'google-chrome')]) {
        const r = run(withChrome('--print', '--user-data-dir', folder), { tools, env });
        assert.equal(r.status, 2, `${folder}: ${r.err}`);
        assert.match(r.err, /Chrome's own data folder/, folder);
    }
    const own = run(withChrome('--print'), { tools, env });
    assert.equal(own.status, 0, own.err);
    assert.ok(own.out.includes(`profile  : ${path.join(xdg, 'google-chrome-debug')} (will be created, mode 0700)`));
    // without it (or with it empty) the folders are the ones under ~/.config, as before
    for (const unset of [{}, { XDG_CONFIG_HOME: '' }]) {
        const r = run(withChrome('--print', '--user-data-dir', path.join(HOME, '.config', 'google-chrome')), { tools, env: unset });
        assert.equal(r.status, 2, r.err);
        assert.equal(run(withChrome('--print', '--user-data-dir', path.join(xdg, 'google-chrome')), { tools, env: unset }).status, 0, 'the XDG folder is nothing special when XDG_CONFIG_HOME does not name it');
    }
});

test('Linux: an XDG_CONFIG_HOME that is not an absolute path names no folder of Chrome\'s: it is left out of the list (the script\'s own default then asks for --user-data-dir)', () => {
    const tools = asOs('Linux');
    const here = fs.mkdtempSync(path.join(WORK, 'cwd-'));
    const spawn = (args) => spawnSync(SCRIPT, args, { encoding: 'utf8', cwd: here, env: childEnv({ PATH: tools, XDG_CONFIG_HOME: 'relative-config' }) });
    // a folder that would be Chrome's own if the relative path counted (it is looked up from the folder the script runs in)
    const r = spawn(withChrome('--print', '--user-data-dir', path.join(here, 'relative-config', 'google-chrome')));
    assert.equal(r.status, 0, r.stderr);
    const own = spawn(withChrome('--print'));
    assert.equal(own.status, 2, own.stderr);
    assert.match(own.stderr, /--user-data-dir must be an absolute path/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// the real start path, with stand-ins for Chrome (the review of 2026-10-09: 5 of 16 hand-made mutants of the launch line, the profile folder's mode and the last exit status survived the --print tests,
// because the line the rehearsal prints is a copy of the line a real run executes)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
let standIns = 0;

/** A stand-in for Chrome in a REAL start. `mode` 'opens': it binds the port it is told (--remote-debugging-port) on 127.0.0.1 `delayMs` after it starts and then writes `listening`; 'silent': it stays
 *  alive and opens nothing; 'ends': it ends at once. All three write the arguments they were given (a JSON list) to `args` and their pid to `pid`. Alive, it ends when `stop` appears, and in any case
 *  after a minute. */
function standIn(mode, { delayMs = 0 } = {}) {
    const id = `stand-in-${standIns++}`;
    const at = (suffix) => path.join(WORK, `${id}.${suffix}`);
    const files = { bin: path.join(WORK, id), args: at('args.json'), pid: at('pid'), listening: at('listening'), stop: at('stop') };
    fs.writeFileSync(at('cjs'), [
        `const fs = require('node:fs');`,
        `const argv = process.argv.slice(2);`,
        `fs.writeFileSync(${JSON.stringify(files.args)}, JSON.stringify(argv));`,
        `fs.writeFileSync(${JSON.stringify(files.pid)}, String(process.pid));`,
        `const end = () => process.exit(0);`,
        `if (${JSON.stringify(mode)} === 'ends') end();`,
        `setInterval(() => { if (fs.existsSync(${JSON.stringify(files.stop)})) end(); }, 50);`,
        `setTimeout(end, 60000);`,
        `if (${JSON.stringify(mode)} === 'opens') {`,
        `    const arg = argv.find((a) => a.startsWith('--remote-debugging-port='));`,
        `    setTimeout(() => require('node:net').createServer(() => {}).listen(Number(arg.slice(arg.indexOf('=') + 1)), '127.0.0.1', () => fs.writeFileSync(${JSON.stringify(files.listening)}, 'yes')), ${delayMs});`,
        `}`,
    ].join('\n'));
    fs.writeFileSync(files.bin, `#!/bin/bash\nexec '${process.execPath}' '${at('cjs')}' "$@"\n`);
    fs.chmodSync(files.bin, 0o755);
    return files;
}

/** An lsof that names the stand-in as the holder of the port once the stand-in says it listens: what the kernel's socket table would say. */
const lsofOf = (si) => `[ -f '${si.listening}' ] && printf 'p%s\\nc%s\\nL%s\\n' "$(cat '${si.pid}')" stand-in tester; exit 0`;

/** Tells a stand-in that is still alive to end, and waits (up to five seconds) until it has. It never signals a process. */
async function endStandIn(si) {
    fs.writeFileSync(si.stop, 'stop');
    if (!fs.existsSync(si.pid)) return;
    const pid = Number(fs.readFileSync(si.pid, 'utf8'));
    for (let waited = 0; waited < 5000; waited += 50) {
        try { process.kill(pid, 0); } catch { return; }
        await sleep(50);
    }
}

/** The words of a command line the way bash reads its quotes — to compare the line the rehearsal prints with the arguments a stand-in got. */
function shellWords(line) {
    const words = [];
    let word = null;
    let quote = null;
    for (const ch of line) {
        if (quote) { if (ch === quote) quote = null; else word += ch; continue; }
        if (ch === '"' || ch === "'") { quote = ch; word ??= ''; continue; }
        if (ch === ' ') { if (word !== null) { words.push(word); word = null; } continue; }
        word = (word ?? '') + ch;
    }
    if (word !== null) words.push(word);
    return words;
}

test('shellWords reads the quotes the way bash does (the helper of the next test)', () => {
    assert.deepEqual(shellWords(`"/x y/chrome" --a=1 --b='*' --c="/p q/r" --d`), ['/x y/chrome', '--a=1', '--b=*', '--c=/p q/r', '--d']);
});

test('a real start with a stand-in that opens the port a few seconds late: exit 0 once the port has a listener (the default wait is long enough); the profile folder is made (mode 0700, and the folders above it); the program is started with the arguments the rehearsal prints', async () => {
    const port = await freePort();
    const si = standIn('opens', { delayMs: 4500 });
    const tools = toolbox({ stubs: { lsof: lsofOf(si) } });
    const profile = home('real-start', 'above', 'profile'); // neither folder above it exists
    const args = ['--port', String(port), '--user-data-dir', profile, '--chrome', si.bin];
    try {
        const rehearsal = run(['--print', ...args], { tools });
        assert.equal(rehearsal.status, 0, rehearsal.err);
        assert.equal(fs.existsSync(home('real-start')), false, 'the rehearsal made nothing');
        assert.equal(fs.existsSync(si.args), false, 'and started nothing');
        const r = run(args, { tools, timeout: 60000, umask: '022' }); // a permissive umask: only the script's own chmod makes the folder private
        assert.equal(r.status, 0, r.err);
        const started = r.out.match(/started Chrome \(pid (\d+)\), debugging port (\d+), profile (.*)\n/);
        assert.ok(started, r.out);
        assert.equal(started[2], String(port));
        assert.equal(started[3], profile);
        assert.equal(started[1], fs.readFileSync(si.pid, 'utf8'), 'the pid it reports is the process it started');
        assert.ok(r.out.includes(`next 2: export DY_CDP_ENDPOINT=http://127.0.0.1:${port}`) && r.out.includes(`bin/dy.mjs" doctor`));
        assert.equal(fs.statSync(profile).mode & 0o777, 0o700, 'the profile folder is private to the user');
        const argv = JSON.parse(fs.readFileSync(si.args, 'utf8'));
        assert.deepEqual(argv, [`--remote-debugging-port=${port}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check']);
        const printed = rehearsal.out.split('\n').find((line) => line.startsWith('  command  : ')).slice('  command  : '.length);
        assert.deepEqual(shellWords(printed), [si.bin, ...argv], 'what the rehearsal prints is what the real run started');
    } finally {
        await endStandIn(si);
    }
});

test('a real start with a stand-in that ends at once: exit 3, and the message says that it ended and gives the command to run by hand', async () => {
    const port = await freePort();
    const si = standIn('ends');
    const profile = home('real-ends');
    const began = Date.now();
    const r = run(['--port', String(port), '--user-data-dir', profile, '--chrome', si.bin], { tools: toolbox({ stubs: { lsof: NOBODY } }), timeout: 60000 });
    const took = Date.now() - began;
    assert.equal(r.status, 3, r.err);
    assert.ok(took < 15000, `it saw at once that the program had ended, instead of waiting the 20 seconds out (${took} ms)`);
    assert.match(r.err, /Chrome \(pid \d+\) ended right after it was started\. Run this command by hand in a terminal to see why: /);
    assert.ok(r.err.includes(`--remote-debugging-port=${port}`), 'the command to run by hand is in the message');
    assert.equal(r.out, '');
    assert.equal(fs.statSync(profile).mode & 0o777, 0o700, 'the folder was made before the start');
});

test('a real start with a stand-in that stays alive and opens nothing: exit 3 after --wait seconds, saying that it was left running', async () => {
    const port = await freePort();
    const si = standIn('silent');
    const profile = home('real-silent');
    try {
        const began = Date.now();
        const r = run(['--port', String(port), '--user-data-dir', profile, '--chrome', si.bin, '--wait', '2'], { tools: toolbox({ stubs: { lsof: lsofOf(si) } }), timeout: 60000 });
        const took = Date.now() - began;
        assert.equal(r.status, 3, r.err);
        assert.match(r.err, new RegExp(`Chrome \\(pid ${fs.readFileSync(si.pid, 'utf8')}\\) is running, but nothing answered on port ${port} within 2 s\\. It was left running\\.`));
        assert.ok(r.err.includes(`--remote-debugging-port=${port}`), 'the command to run by hand is in the message');
        assert.equal(r.out, '');
        assert.ok(took >= 2000, `it waited the 2 seconds (${took} ms)`);
        assert.ok(took < 15000, `and no longer: the default wait is 20 seconds (${took} ms)`);
        process.kill(Number(fs.readFileSync(si.pid, 'utf8')), 0); // still alive: it was left running
    } finally {
        await endStandIn(si);
    }
});

test('a real run that the rehearsal refuses starts nothing and creates nothing: exit 1 for a port with a listener and for a profile folder that is open in a running process', () => {
    const profile = home('real-refused');
    const taken = run(['--port', '9601', '--user-data-dir', profile, '--chrome', FAKE_CHROME], { tools: toolbox({ stubs: { lsof: holder(4242, 'Google Chrome', 'someone') } }) });
    assert.equal(taken.status, 1, taken.err);
    assert.match(taken.err, /REFUSED: port 9601 already has a listener: Google Chrome \(pid 4242, user someone\)/);
    assert.equal(taken.out, '');
    assert.equal(fs.existsSync(profile), false, 'no profile folder was made');
    const open = home('real-refused-open');
    fs.mkdirSync(open);
    fs.symlinkSync(`somehost-${process.pid}`, path.join(open, 'SingletonLock'));
    const locked = run(['--port', '9601', '--user-data-dir', open, '--chrome', FAKE_CHROME]);
    assert.equal(locked.status, 1, locked.err);
    assert.match(locked.err, new RegExp(`already open in a running process: pid ${process.pid} `));
    assert.equal(locked.out, '');
    assert.deepEqual(fs.readdirSync(open), ['SingletonLock'], 'nothing was put into the folder');
    assert.equal(fs.existsSync(MARK), false, 'the stand-in for Chrome was not run (the after() hook checks it again)');
});

test('a profile folder that cannot be made is exit 2 with a sentence, and nothing is started', (t) => {
    if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root can make a folder anywhere'); return; }
    const closed = home('read-only');
    fs.mkdirSync(closed, { mode: 0o500 });
    try {
        const r = run(withChrome('--port', '9602', '--user-data-dir', path.join(closed, 'profile')));
        assert.equal(r.status, 2, r.err);
        assert.match(r.err, /cannot create .*profile/);
        assert.equal(r.out, '');
    } finally {
        fs.chmodSync(closed, 0o700);
    }
    assert.equal(fs.existsSync(MARK), false);
});

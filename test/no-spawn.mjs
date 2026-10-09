// Preloaded (--import) into the processes that the tests of tools/with-identity.mjs start to run the REAL command line of the tool (not a test file: no ".test." in the name). A process with this loaded
// that tries to start a child process of any kind ends at once with exit code 97 and says NO-SPAWN on stderr. Those tests are meant to be refused before the tool starts its child; if one of them is
// ever wrong about that, the child would be the real dy, so this makes the mistake loud instead of letting it reach a browser.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const blocked = (name) => () => { process.stderr.write(`NO-SPAWN: child_process.${name} was called\n`); process.exit(97); };
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) childProcess[name] = blocked(name);
syncBuiltinESMExports();

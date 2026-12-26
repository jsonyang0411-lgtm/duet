#!/usr/bin/env node
import { main } from '../src/cli.mjs';
import { EXIT } from '../src/errors.mjs';

process.on('SIGINT', () => {
    process.stderr.write('[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n');
    process.exit(EXIT.INTERRUPTED);
});

process.exitCode = await main(process.argv.slice(2));

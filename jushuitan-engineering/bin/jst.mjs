#!/usr/bin/env node
import { main } from '../src/cli.mjs';
import { EXIT } from '../src/errors.mjs';

process.on('SIGINT', () => {
  process.stderr.write('[INTERRUPTED] 被打断：写命令可能已经发出，先读再决定\n');
  process.exit(EXIT.INTERRUPTED);
});

process.exitCode = await main(process.argv.slice(2));

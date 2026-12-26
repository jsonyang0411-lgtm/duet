// `endpoints`: the endpoint catalog of the 千帆 micro-frontends, extracted from their own bundles (reference/endpoints.json).
// Local only. Regenerate with `npm run extract:bundle`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XhsError } from '../errors.mjs';

export const CATALOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../reference/endpoints.json');

export const options = { app: { type: 'string' }, grep: { type: 'string' }, method: { type: 'string' }, seen: { type: 'boolean' }, evidence: { type: 'string' }, out: { type: 'string' } };

export const help = `xhs endpoints — list the endpoints found in the 千帆 apps' bundles (local, no browser)

  --app <id>       ads-cf | itemark | fulfillmentorderark | datacenterark | systemark
  --grep <text>    keep paths containing this text
  --evidence <e>   call (the code calls the HTTP client: method known) | literal (a path constant: method unknown)
  --method <m>     keep this HTTP method
  --seen           keep only endpoints seen in a live capture
  --out <file>     write the JSON result to a file
`;

export function loadCatalog(file = CATALOG) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        throw new XhsError('NO_CATALOG', `cannot read ${file} (${err.code || err.message})`, { hint: 'Run npm run extract:bundle.' });
    }
}

export async function run(opts) {
    const cat = loadCatalog();
    let rows = cat.endpoints;
    if (opts.app) rows = rows.filter((e) => e.app === opts.app);
    if (opts.evidence) rows = rows.filter((e) => e.evidence === opts.evidence);
    if (opts.grep) rows = rows.filter((e) => e.fullPath.includes(opts.grep));
    if (opts.method) rows = rows.filter((e) => e.method === String(opts.method).toUpperCase());
    if (opts.seen) rows = rows.filter((e) => e.seenLive);
    return { result: { extractedAt: cat.extractedAt, apps: cat.apps, total: cat.endpoints.length, shown: rows.length, endpoints: rows } };
}

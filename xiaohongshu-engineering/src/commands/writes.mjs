// `writes`: the registry of what this tool can change (src/write-guard.mjs). Local only: no browser, no network.
//
// Each row says how far the change reaches (risk), what undoes it, which read decides the result afterwards, where the request shape comes from and whether the write has
// been run on the real platform and read back. A caller that wants to change something looks here first; a write that is not here cannot be sent by a command.

import { usageError } from '../errors.mjs';
import { RISK, listWrites } from '../write-guard.mjs';

export const options = { out: { type: 'string' }, id: { type: 'string' }, risk: { type: 'string' }, live: { type: 'string' } };

export const help = `xhs writes — the registered writes: what each changes, how far it reaches, how to undo it, what reads it back (local, no browser)

  --id <id>          one write
  --risk <r>         ${Object.values(RISK).join(' | ')}
  --live <yes|no>    only the writes that have (yes) or have not (no) been run on the real platform and read back

A write command sends only the registered request of a registered write; anything else is refused before it is sent (src/write-guard.mjs).
`;

export async function run(opts) {
    if (opts.risk !== undefined && !Object.values(RISK).includes(opts.risk)) throw usageError(`--risk must be one of ${Object.values(RISK).join(', ')}`);
    if (opts.live !== undefined && !['yes', 'no'].includes(opts.live)) throw usageError('--live must be yes or no');
    let rows = listWrites();
    if (opts.id !== undefined) {
        rows = rows.filter((w) => w.id === opts.id);
        if (rows.length === 0) throw usageError(`"${opts.id}" is not a registered write (xhs writes lists them)`);
    }
    if (opts.risk !== undefined) rows = rows.filter((w) => w.risk === opts.risk);
    if (opts.live !== undefined) rows = rows.filter((w) => Boolean(w.live) === (opts.live === 'yes'));
    return {
        result: {
            count: rows.length,
            writes: rows.map((w) => ({
                id: w.id, request: `${w.method} ${w.path}`, risk: w.risk, undo: w.undo, read: w.read, bodyKeys: w.keys, live: w.live, ...(w.retired ? { retired: w.retired } : {}), note: w.note ?? null, evidence: w.evidence,
            })),
        },
    };
}

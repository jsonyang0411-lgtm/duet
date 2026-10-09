// `qianchuan report-file-parse` (local, read only): read an export file that was saved to disk (report-download-fetch makes one) — an .xlsx workbook, a CSV file, or a ZIP
// archive that holds one of them — and give its header and rows (QC-15).
//
// IT TOUCHES NO PLATFORM, no tab and no session: it reads one local file, so it takes no account, no transport and no identity expectation (LOCAL_ONLY below says so to the
// tests that otherwise hold every command to those). The reading is src/table-file.mjs: zero dependencies; every value is the TEXT the file holds (a number keeps every digit
// and a leading zero, a date is the serial number the workbook stores, nothing is rounded or interpreted); an archive is guarded (names that leave it, compression bombs, a
// checksum that does not match, a size ceiling); a file that is an error page, JSON, binary or the old .xls is refused with its own [CODE].
//
// BUSINESS FIGURES STAY OFF THE TERMINAL. The rows of a report are the account's numbers. By default the result holds only what kind of file it is, the sheet, the header
// names, and COUNTS (rows, blank rows, columns). The rows go to a file with --out (mode 0600, outside every git working tree, never written over unless --force) or, when you
// want to see them, to the terminal with --print.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { FILE_CODES, fileError } from '../../file-errors.mjs';
import { checkDestination, samePlace, writePrivateFile } from '../../private-file.mjs';
import { SITES } from '../../sites.mjs';
import { HEADER_SHOWN_CHARS, TABLE_LIMITS, parseTable, shownHeader } from '../../table-file.mjs';

/** The tests that hold every 千川 command to --aavid and to the identity precheck skip a command that says it never talks to the platform. */
export const LOCAL_ONLY = true;

export const options = {
    file: { type: 'string' }, sheet: { type: 'string' }, entry: { type: 'string' }, 'header-row': { type: 'string' }, limit: { type: 'string' },
    out: { type: 'string' }, force: { type: 'boolean' }, print: { type: 'boolean' },
};

export const help = `dy qianchuan report-file-parse — read an export file saved to disk, with no platform involved: its header and rows (read only)

  --file <f>           the file: an .xlsx workbook, a CSV / TSV file (UTF-8, UTF-16 or GBK), or a ZIP archive holding one of them — required
  --sheet <n>          which worksheet of a workbook, counted from 1 in the workbook's order, hidden ones included (default 1)
  --entry <name>       which file of a ZIP archive that holds several table files (a single one is taken by itself)
  --header-row <n>     the header is this row (default: the first row that has any value); the rows above it are counted and left out
  --limit <n>          keep the first <n> data rows only (the whole sheet is still read, so the counts are of all of it)
  --out <file>         write the header and the rows as JSON to this file: mode 0600, outside every git working tree and this tool's directory, never written over unless
                       --force. The terminal then gets one line with the counts and no JSON.
  --force              replace --out when it already exists as a regular file
  --print              put the rows in the printed result too (business figures: they are on the terminal then). Not with --out.

Local: nothing is sent to a platform, no browser is opened, no session is read. The file is read whole into memory (at most ${TABLE_LIMITS.maxInputBytes} bytes). Every value is the TEXT
the file holds — 0.10 stays "0.10", a leading zero stays, a date is the workbook's serial number — and nothing is rounded or interpreted; blank rows are counted and left out; a
data row shorter than the header is padded with "". The result without --print and --out has the kind of file (xlsx, csv, the archive and entry, the encoding and delimiter of
a CSV, the sheet's name and the names of all sheets), the header names and the counts — never a row. The header is the first row with any value (a title row, or the first row of a
file that has no header, is taken for it: --header-row says which row it is): a name longer than ${HEADER_SHOWN_CHARS} characters is cut to that many with a "…" on the terminal (headerCut says how
many were cut); the --out file and --print have every name whole. A damaged or unsafe file, an error page saved as a file, the old .xls and
a file that is no table are refused with a [CODE] (FILE_CORRUPT, FILE_UNSAFE, FILE_TOO_LARGE, FILE_UNSUPPORTED, FILE_NOT_A_TABLE, FILE_EMPTY).
`;

export async function run(opts, ctx) {
    if (opts.file === undefined || opts.file === '') throw usageError('--file is required: the export file to read');
    const sheet = positiveInt(opts, 'sheet', 1);
    const headerRow = positiveInt(opts, 'header-row', null);
    const limit = positiveInt(opts, 'limit', null);
    if (opts.print && opts.out !== undefined) throw usageError('give --out or --print, not both: with --out the rows go to the file and only the counts are said');
    if (opts.entry !== undefined && opts.entry === '') throw usageError('--entry needs a file name');
    // the destination before the file is read: a usage error costs nothing
    const destination = opts.out === undefined ? null : checkDestination(opts.out, { force: Boolean(opts.force), option: '--out' });
    if (opts.force && opts.out === undefined) throw usageError('--force applies to --out');

    const file = path.resolve(opts.file);
    if (destination !== null && samePlace(destination.path, file)) throw usageError('--out is the same file as --file: the rows would replace the report');
    let stat;
    try {
        stat = fs.statSync(file);
    } catch (error) {
        throw usageError(`cannot read --file ${opts.file} (${error?.code ?? 'error'})`);
    }
    if (!stat.isFile()) throw usageError(`--file ${opts.file} is not a regular file`);
    if (stat.size > TABLE_LIMITS.maxInputBytes) throw fileError(FILE_CODES.TOO_LARGE, `the file is ${stat.size} bytes, more than the ${TABLE_LIMITS.maxInputBytes} this reader opens`);
    let bytes;
    try {
        bytes = fs.readFileSync(file);
    } catch (error) {
        throw usageError(`cannot read --file ${opts.file} (${error?.code ?? 'error'})`);
    }

    const table = parseTable(bytes, { sheet, entry: opts.entry ?? null, headerRow, limit });
    // The header is the first row with any value: a title row, or a data row of a file that has no header, can be anything long. What the terminal gets is cut to
    // HEADER_SHOWN_CHARS characters a name; the file --out writes has every name whole, and --print (everything on the terminal) does not cut either.
    const shown = shownHeader(table.header);
    const summary = {
        site: SITES.qianchuan.id, command: 'report-file-parse',
        file: { path: file, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') },
        format: table.format,
        ...(table.container === null ? {} : { container: table.container, entry: table.entry }),
        ...(table.encoding === null ? {} : { encoding: table.encoding }),
        ...(table.delimiter === null ? {} : { delimiter: table.delimiter === '\t' ? 'tab' : table.delimiter }),
        ...(table.sheet === null ? {} : { sheet: table.sheet }),
        header: table.header, columns: table.columns, counts: table.counts,
        ...(limit === null ? {} : { limit }),
    };
    if (destination !== null) {
        const saved = writePrivateFile(destination.path, Buffer.from(`${JSON.stringify({ ...summary, rows: table.rows }, null, 2)}\n`, 'utf8'), { force: Boolean(opts.force) });
        const names = shown.names.slice(0, 12).map((h) => JSON.stringify(h)).join(', ');
        ctx.note(`parsed ${table.counts.dataRows} data row(s) × ${table.columns} column(s) from ${table.format}${table.sheet ? ` sheet ${table.sheet.index}` : ''}; ${table.counts.returned} row(s) written to ${saved.path} (mode 0600, ${saved.bytes} bytes)`);
        ctx.note(`header: ${names}${table.header.length > 12 ? `, … (${table.header.length - 12} more)` : ''}`);
        return { result: { ...summary, rowsFile: { path: saved.path, bytes: saved.bytes, sha256: saved.sha256, mode: saved.mode, rows: table.rows.length } }, outWritten: true };
    }
    return {
        result: {
            ...summary,
            ...(opts.print ? { rows: table.rows } : { header: shown.names, ...(shown.cut > 0 ? { headerCut: shown.cut } : {}), rowsShown: false }),
            note: opts.print
                ? 'the rows are printed (business figures); every value is the text the file holds'
                : 'the rows are not shown: they are the account\'s figures. --out <file> saves them (mode 0600), --print shows them.',
        },
    };
}

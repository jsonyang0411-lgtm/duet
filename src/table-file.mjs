// What a report file IS and its rows: the one place that decides the kind of a file from its bytes and turns an .xlsx workbook, a CSV file, or a ZIP archive that holds
// one of those into a table — a header row and data rows, every value the text the file holds (see xlsx-reader.mjs and csv-reader.mjs for what that means).
//
//   sniff(bytes)        the kind by magic bytes and a look at the first bytes: empty | zip | ole (the old binary .xls) | binary | markup (an HTML or XML page) | json | text
//   parseTable(bytes)   the table: { format, container, entry, encoding, delimiter, sheet, header, columns, rows, counts }
//
// THE TABLE. The header is the first row that has any value (or the row `headerRow` names, which must have one); the rows before it are counted, not returned. Every later
// row with any value is a data row (a row of only empty cells is counted as blank and left out). A data row shorter than the header is padded with "" to its width; a longer
// one is kept as it is and counted (counts.wideRows). `limit` keeps the first rows only — the whole sheet is still read, so the counts are of the whole sheet. Nothing is
// coerced: a number, a date and a leading zero are all text.
//
// A ZIP archive that is an Office package is read as a workbook. Any other archive must hold exactly one table file (.csv, .tsv, .txt or .xlsx) — or `entry` names which —
// and that file is read the same way; a workbook inside such an archive is opened, an archive inside it is not.

import { decodeText, parseCsv } from './csv-reader.mjs';
import { FILE_CODES as C, fileError } from './file-errors.mjs';
import { isOfficePackage, openWorkbook } from './xlsx-reader.mjs';
import { openZip } from './zip-reader.mjs';

export const TABLE_LIMITS = Object.freeze({
    /** The file that is read from disk or from a download, in bytes. */
    maxInputBytes: 512 * 1024 * 1024,
    /** Cells of the rows that are KEPT (rows returned × their width). The rows beyond `limit` are not kept and do not count. */
    maxCells: 5_000_000,
});

/** The most characters of a header name a command shows on the terminal (the files it writes keep every name whole). */
export const HEADER_SHOWN_CHARS = 80;

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const TABLE_ENTRY = /\.(csv|tsv|txt|xlsx)$/i;

/**
 * The kind of a file from its first bytes.
 * @returns {{ kind: 'empty'|'zip'|'ole'|'binary'|'markup'|'json'|'text' }}
 */
export function sniff(bytes) {
    if (bytes.length === 0) return { kind: 'empty' };
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6) || (bytes[2] === 7 && bytes[3] === 8))) return { kind: 'zip' };
    if (bytes.length >= 8 && OLE_MAGIC.every((b, i) => bytes[i] === b)) return { kind: 'ole' };
    const utf16 = bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
    const head = bytes.subarray(0, 8192);
    if (!utf16 && head.includes(0)) return { kind: 'binary' };
    if (utf16) return { kind: 'text' };
    const prefix = new TextDecoder('utf-8').decode(head).replace(/^﻿/, '').trimStart();
    if (prefix.startsWith('<')) return { kind: 'markup' };
    if (prefix.startsWith('{') || prefix.startsWith('[')) {
        if (bytes.length <= 1024 * 1024) {
            try {
                JSON.parse(new TextDecoder('utf-8').decode(bytes));
                return { kind: 'json' };
            } catch { /* not JSON: a text that starts with a bracket */ }
        }
    }
    return { kind: 'text' };
}

/**
 * The header names as a terminal is shown them: each cut to HEADER_SHOWN_CHARS characters (whole characters: a pair of UTF-16 halves is never split) with a "…". The header is the
 * first row with any value, so it can be a title row or a data row — a name can be as long as a cell can be. `cut` is how many names were cut.
 * @param {string[]} header
 * @returns {{ names: string[], cut: number }}
 */
export function shownHeader(header) {
    let cut = 0;
    const names = header.map((name) => {
        if (name.length <= HEADER_SHOWN_CHARS) return name;
        // (a name past 4096 code units has far more than HEADER_SHOWN_CHARS characters, so the look at its start is enough)
        const chars = Array.from(name.length > 4096 ? name.slice(0, 4096) : name);
        if (chars.length <= HEADER_SHOWN_CHARS) return name;
        cut += 1;
        return `${chars.slice(0, HEADER_SHOWN_CHARS).join('')}…`;
    });
    return { names, cut };
}

/** What a file name says the kind is: 'xlsx' | 'xls' | 'csv' | 'zip' | null (a name with another or no extension). */
export function kindFromName(name) {
    const m = /\.([A-Za-z0-9]+)$/.exec(String(name ?? ''));
    if (m === null) return null;
    const ext = m[1].toLowerCase();
    if (ext === 'xlsx') return 'xlsx';
    if (ext === 'xls') return 'xls';
    if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return 'csv';
    if (ext === 'zip') return 'zip';
    return null;
}

const isBlank = (cells) => cells.every((c) => c === '');

/**
 * Collect a table from a row source. `source.walk(visit)` calls visit(rowNumber, cells) for the rows in order; a `false` is never returned here (the whole sheet is read).
 */
function collect(walk, { headerRow, limit, maxCells }) {
    let header = null;
    let skipped = 0;
    let blank = 0;
    let dataRows = 0;
    let wide = 0;
    let kept = 0;
    const rows = [];
    walk((number, cells) => {
        if (header === null) {
            if (headerRow !== null) {
                if (number < headerRow) { skipped += 1; return; }
                if (number > headerRow || isBlank(cells)) throw fileError(C.NOT_A_TABLE, `row ${headerRow}, which was named as the header row, has no values`);
                header = cells;
                return;
            }
            if (isBlank(cells)) { skipped += 1; return; }
            header = cells;
            return;
        }
        if (isBlank(cells)) { blank += 1; return; }
        dataRows += 1;
        if (cells.length > header.length) wide += 1;
        if (limit === null || rows.length < limit) {
            const row = cells.length < header.length ? [...cells, ...new Array(header.length - cells.length).fill('')] : cells;
            kept += row.length;
            if (kept > maxCells) throw fileError(C.TOO_LARGE, `the rows to keep hold more than ${maxCells} cells`, 'Keep fewer rows (--limit).');
            rows.push(row);
        }
    });
    if (header === null) throw fileError(C.NOT_A_TABLE, headerRow === null ? 'the file has no row with any value' : `the file ends before row ${headerRow}, which was named as the header row`);
    const named = header.filter((h) => h !== '');
    return {
        header, columns: header.length, rows,
        counts: {
            dataRows, returned: rows.length, blankRows: blank, skippedBeforeHeader: skipped, wideRows: wide,
            emptyHeaders: header.length - named.length, duplicateHeaders: named.length - new Set(named).size,
        },
    };
}

function fromWorkbook(source, { sheet, headerRow, limit, maxCells }) {
    const workbook = openWorkbook(source);
    if (workbook.sheets.length === 0) throw fileError(C.NOT_A_TABLE, 'the workbook has no worksheet');
    if (!Number.isInteger(sheet) || sheet < 1 || sheet > workbook.sheets.length) {
        throw fileError(C.NOT_A_TABLE, `the workbook has ${workbook.sheets.length} sheet(s); sheet ${sheet} does not exist`, `Sheets: ${workbook.sheets.map((s) => `${s.index} ${JSON.stringify(s.name)}`).join(', ')}.`);
    }
    const chosen = workbook.sheets[sheet - 1];
    const table = collect((visit) => workbook.readRows(sheet, visit), { headerRow, limit, maxCells });
    return {
        format: 'xlsx', encoding: null, delimiter: null,
        sheet: { index: chosen.index, name: chosen.name, state: chosen.state, of: workbook.sheets.length, names: workbook.sheets.map((s) => s.name) },
        ...table,
    };
}

function fromText(bytes, { headerRow, limit, maxCells }) {
    const { text, encoding } = decodeText(bytes);
    let delimiter = null;
    const table = collect((visit) => {
        const info = parseCsv(text, { visit });
        delimiter = info.delimiter;
    }, { headerRow, limit, maxCells });
    return { format: 'csv', encoding, delimiter, sheet: null, ...table };
}

/**
 * The table of a file.
 * @param {Uint8Array|Buffer} bytes
 * @param {{ sheet?: number, entry?: string|null, headerRow?: number|null, limit?: number|null, maxCells?: number }} [options]
 * @returns the table (see the header); `container` is 'zip' and `entry` the name of the file inside it when the table came out of an archive
 */
export function parseTable(bytes, { sheet = 1, entry = null, headerRow = null, limit = null, maxCells = TABLE_LIMITS.maxCells } = {}) {
    const settings = { sheet, headerRow, limit, maxCells };
    const read = (data, depth) => {
        if (data.length === 0) throw fileError(C.EMPTY, 'the file is empty');
        if (data.length > TABLE_LIMITS.maxInputBytes) throw fileError(C.TOO_LARGE, `the file is ${data.length} bytes, more than the ${TABLE_LIMITS.maxInputBytes} this reader opens`);
        const { kind } = sniff(data);
        if (kind === 'zip') {
            const zip = openZip(data);
            if (isOfficePackage(zip)) return { container: null, entry: null, ...fromWorkbook(zip, settings) };
            if (depth > 0) throw fileError(C.UNSUPPORTED, 'an archive inside an archive is not opened (a workbook inside an archive is)');
            const files = zip.entries.filter((e) => !e.directory);
            const named = entry === null ? files.filter((e) => TABLE_ENTRY.test(e.name)) : files.filter((e) => e.name === entry);
            if (named.length !== 1) {
                const list = files.slice(0, 20).map((e) => JSON.stringify(e.name)).join(', ');
                throw fileError(C.NOT_A_TABLE,
                    entry === null
                        ? `the archive holds ${named.length === 0 ? 'no table file (.csv, .tsv, .txt, .xlsx)' : `${named.length} table files; which one is meant is not guessed at`}`
                        : `the archive has no file named ${JSON.stringify(String(entry).slice(0, 60))}`,
                    `Files in it: ${list || '(none)'}${files.length > 20 ? ', …' : ''}. Name one with --entry.`);
            }
            const inner = zip.read(named[0].name);
            return { ...read(inner, depth + 1), container: 'zip', entry: named[0].name };
        }
        if (kind === 'ole') throw fileError(C.UNSUPPORTED, 'the file is an old binary Excel workbook (.xls), which this reader does not read', 'Export it as .xlsx or .csv.');
        if (kind === 'markup' || kind === 'json') throw fileError(C.NOT_A_TABLE, `the file is ${kind === 'json' ? 'JSON' : 'an HTML or XML page'}, not a table: it looks like an error page that was saved as a file`);
        if (kind === 'binary') throw fileError(C.NOT_A_TABLE, 'the file is binary data that is not an Excel workbook or an archive of one');
        return { container: null, entry: null, ...fromText(data, settings) };
    };
    return read(bytes, 0);
}

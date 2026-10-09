// The errors of the local file readers (zip-reader.mjs, xlsx-reader.mjs, csv-reader.mjs, table-file.mjs) and of the private output file (private-file.mjs).
//
// A file that is not what it claims to be is a plain failure (exit 1) with a stable [CODE]; the words name the PART that is wrong (an archive entry, a sheet, a byte
// count), never a cell, a row or any value the file holds — a report file carries the account's numbers and none of them belongs in an error message.

import { DyError } from './errors.mjs';

/** Stable codes of the readers. */
export const FILE_CODES = Object.freeze({
    /** The bytes are damaged or inconsistent: a truncated archive, a wrong checksum, a part that is missing, XML that does not close. */
    CORRUPT: 'FILE_CORRUPT',
    /** A valid file of a kind this reader does not read: encrypted or zip64 archives, an unknown compression, the old binary .xls. */
    UNSUPPORTED: 'FILE_UNSUPPORTED',
    /** A size ceiling of the reader was reached (the archive, an entry, the total inflated bytes, the cells). */
    TOO_LARGE: 'FILE_TOO_LARGE',
    /** The file tries something a report file never does: a path that leaves the archive, a compression bomb, an XML entity declaration. */
    UNSAFE: 'FILE_UNSAFE',
    /** The file holds no bytes. */
    EMPTY: 'FILE_EMPTY',
    /** The bytes are readable but are not a table (an error page, JSON, a binary file). */
    NOT_A_TABLE: 'FILE_NOT_A_TABLE',
});

/** A reader error: `code` is one of FILE_CODES, `message` says what is wrong without quoting any value of the file, `hint` what to do. */
export function fileError(code, message, hint = '') {
    return new DyError(code, message, { hint });
}

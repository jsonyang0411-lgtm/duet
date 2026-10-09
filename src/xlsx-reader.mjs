// An .xlsx workbook reader with no dependency: the package relationships, the sheet list, the shared strings and the rows of one worksheet, on top of zip-reader.mjs.
//
// WHAT A CELL IS HERE. Every value comes out as the TEXT the file holds, and nothing is interpreted:
//   a shared string (t="s") or an inline string (t="inlineStr") is its characters (rich-text runs joined, phonetic hints left out, XML entities and Excel's _xHHHH_ escapes decoded);
//   everything else — a number, a boolean, an error, an ISO date (t="d"), a formula's cached result — is the content of its <v> exactly as written: 0.10 stays "0.10", 1.5E-3
//   stays "1.5E-3", a date is the serial number "46000" the file stores (the number FORMAT is a style, and styles are not read), TRUE is "1".
//   a cell with no value (also one that says t="s" and holds no <v>), and a column the row skips, is "". The formula itself is never read, only its cached result.
// So a figure keeps every digit the platform wrote and no float arithmetic touches it; turning it into a number or a date is the caller's decision.
//
// WHAT IS GUARDED (the archive guards are zip-reader.mjs's): a part is inflated only up to its declared size; the XML of a part may not declare entities or a DOCTYPE (an XML
// bomb is refused, not expanded — only the five predefined entities and numeric references are ever decoded); rows must run in increasing order and cells in increasing
// columns (a sheet that lists a row twice would otherwise give two answers); a cell reference, a row number or a shared-string index outside what the file declares is
// FILE_CORRUPT; the number of cells visited is capped (limits.maxCells) and so is the number of shared strings.
//
// The package is found the way the format says: _rels/.rels names the workbook part, the workbook's own relationships name the sheets and the shared strings (a target is
// relative to the part that names it, or absolute from the root). Only worksheets are sheets here (a chart sheet is not).

import { FILE_CODES as C, fileError } from './file-errors.mjs';
import { openZip } from './zip-reader.mjs';

export const XLSX_LIMITS = Object.freeze({
    /** Cells visited in one sheet read (a row of 100 cells × 500 000 rows is 50 000 000). */
    maxCells: 50_000_000,
    /** Entries of the shared string table. */
    maxSharedStrings: 10_000_000,
});

const MAX_ROW = 1_048_576;
const MAX_COLUMN = 16_384;

// ---------------------------------------------------------------------------------------------------------------------------------
// XML text

const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);|_x([0-9a-fA-F]{4})_/g;
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: '\'' };

/**
 * The characters of XML text: the five predefined entities and numeric references decoded (a reference to a character XML does not allow stays as written), Excel's _xHHHH_
 * escape (a character that XML cannot hold, such as a carriage return) decoded, and the escape of a literal "_x" (_x005F_) turned back into "_". An entity this reader does
 * not know (&nbsp;) stays as written: it is never expanded.
 */
export function decodeXmlText(text) {
    if (!text.includes('&') && !text.includes('_x')) return text;
    return text.replace(ENTITY, (match, entity, escape) => {
        if (escape !== undefined) return String.fromCharCode(parseInt(escape, 16));
        if (Object.hasOwn(NAMED, entity)) return NAMED[entity];
        const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        if (!Number.isInteger(code) || code < 1 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF) || (code < 0x20 && code !== 9 && code !== 10 && code !== 13)) return match;
        return String.fromCodePoint(code);
    });
}

/**
 * `text` with every stretch from `open` to `close` replaced by `replacement(inside)` — found with indexOf, so the work is linear however many openings there are (a regular
 * expression over a part with a million unterminated openings would read the rest of the text once for each). An opening that never closes is FILE_CORRUPT.
 */
function replaceBetween(text, open, close, replacement, part) {
    let out = '';
    let at = 0;
    for (;;) {
        const start = text.indexOf(open, at);
        if (start < 0) return at === 0 ? text : out + text.slice(at);
        const end = text.indexOf(close, start + open.length);
        if (end < 0) throw fileError(C.CORRUPT, `part ${part} has a ${open} that never closes`);
        out += text.slice(at, start) + replacement(text.slice(start + open.length, end));
        at = end + close.length;
    }
}

/**
 * The XML of a part, ready to be scanned: CDATA sections turned into escaped text, comments and processing instructions removed. A DOCTYPE or an ENTITY declaration, or any
 * other `<!` left, is refused — a report file never has one, and an XML bomb lives in them.
 */
function prepare(xml, part) {
    let text = xml;
    if (text.includes('<![CDATA[')) text = replaceBetween(text, '<![CDATA[', ']]>', (body) => body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), part);
    if (text.includes('<!--')) text = replaceBetween(text, '<!--', '-->', () => '', part);
    if (text.includes('<?')) text = replaceBetween(text, '<?', '?>', () => '', part);
    if (text.includes('<!')) {
        const bomb = /<!(DOCTYPE|ENTITY)/i.test(text);
        throw fileError(bomb ? C.UNSAFE : C.CORRUPT,
            bomb ? `part ${part} declares a DOCTYPE or an entity: a report file never does, and that is where an XML bomb lives` : `part ${part} holds markup this reader does not know`);
    }
    return text;
}

// a start, end or self-closing tag: [1] "/" for an end tag, [2] the name, [3] the attributes, [4] "/" for a self-closing tag
const TAG = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The tag that starts at `at` (an index of "<"): { closing, name (without a namespace prefix), attrs (the text), selfClosing, end }. */
function tagAt(xml, at, part) {
    TAG.lastIndex = at;
    const m = TAG.exec(xml);
    if (m === null) throw fileError(C.CORRUPT, `part ${part} is not well-formed XML (a tag that does not close)`);
    const colon = m[2].indexOf(':');
    return { closing: m[1] === '/', name: colon < 0 ? m[2] : m[2].slice(colon + 1), attrs: m[3], selfClosing: m[4] === '/', end: TAG.lastIndex };
}

/** Every attribute of a tag as a Map (decoded). */
function attributes(attrs) {
    const out = new Map();
    if (attrs === '') return out;
    ATTRIBUTE.lastIndex = 0;
    let m;
    while ((m = ATTRIBUTE.exec(attrs)) !== null) out.set(m[1], decodeXmlText(m[2] ?? m[3]));
    return out;
}

/** The `r` and `t` attributes of a cell tag (the only two a cell is read by), decoded; undefined when absent. No Map: a sheet has millions of cells. */
function cellAttributes(attrs) {
    let r;
    let t;
    if (attrs !== '') {
        ATTRIBUTE.lastIndex = 0;
        let m;
        while ((m = ATTRIBUTE.exec(attrs)) !== null) {
            if (m[1] === 'r') r = decodeXmlText(m[2] ?? m[3]);
            else if (m[1] === 't') t = decodeXmlText(m[2] ?? m[3]);
        }
    }
    return { r, t };
}

/** The text from `at` to the next "<" (the content of a simple element), decoded. */
function textFrom(xml, at) {
    const lt = xml.indexOf('<', at);
    return decodeXmlText(lt < 0 ? xml.slice(at) : xml.slice(at, lt));
}

const textOf = (bytes) => new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');

// ---------------------------------------------------------------------------------------------------------------------------------
// the package

/** A part name from a relationship target: relative to the directory of the part that names it, or absolute (from the root) when it starts with "/". null when it leaves the root. */
export function resolveTarget(fromPart, target) {
    const base = target.startsWith('/') ? [] : fromPart.split('/').slice(0, -1);
    for (const segment of target.replace(/^\//, '').split('/')) {
        if (segment === '' || segment === '.') continue;
        if (segment === '..') {
            if (base.length === 0) return null;
            base.pop();
        } else {
            base.push(segment);
        }
    }
    return base.join('/');
}

/** The relationships of a .rels part: [{ id, type, target (a part name) }]. */
function relationships(zip, relsPart, ownerPart) {
    if (!zip.has(relsPart)) return [];
    const xml = prepare(textOf(zip.read(relsPart)), relsPart);
    const out = [];
    for (let at = xml.indexOf('<'); at >= 0; at = xml.indexOf('<', at + 1)) {
        const tag = tagAt(xml, at, relsPart);
        if (tag.closing || tag.name !== 'Relationship') continue;
        const a = attributes(tag.attrs);
        if (!a.has('Id') || !a.has('Type') || !a.has('Target')) continue;
        if (a.get('TargetMode') === 'External') continue;
        const target = resolveTarget(ownerPart, a.get('Target'));
        if (target === null) throw fileError(C.UNSAFE, `a relationship in ${relsPart} points outside the package`);
        out.push({ id: a.get('Id'), type: a.get('Type'), target });
    }
    return out;
}

const typeIs = (type, name) => type.endsWith(`/${name}`);

/** The part that holds the relationships of `part`: xl/workbook.xml → xl/_rels/workbook.xml.rels. */
function relsPartOf(part) {
    const slash = part.lastIndexOf('/');
    return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

/**
 * Open a workbook that is in memory (`source`: the file's bytes, or an archive already opened by openZip).
 * @returns {{ sheets: {index: number, name: string, state: string, part: string}[], sharedStringCount: () => number, readRows: (sheetIndex: number, visit: (rowNumber: number, cells: string[]) => boolean|void) => {rows: number, cells: number, stopped: boolean} }}
 */
export function openWorkbook(source, { limits = {}, zipLimits = {} } = {}) {
    const cap = { ...XLSX_LIMITS, ...limits };
    const zip = typeof source.read === 'function' ? source : openZip(source, zipLimits);
    let main = null;
    if (zip.has('_rels/.rels')) {
        main = relationships(zip, '_rels/.rels', '').find((r) => typeIs(r.type, 'officeDocument'))?.target ?? null;
    } else if (zip.has('xl/workbook.xml')) {
        main = 'xl/workbook.xml';
    }
    if (main === null || !zip.has(main)) {
        throw fileError(C.NOT_A_TABLE, 'the archive is not a spreadsheet: it has no workbook part (is it another kind of Office file?)');
    }
    const rels = relationships(zip, relsPartOf(main), main);
    const byId = new Map(rels.map((r) => [r.id, r]));
    const workbook = prepare(textOf(zip.read(main)), main);
    const sheets = [];
    for (let at = workbook.indexOf('<'); at >= 0; at = workbook.indexOf('<', at + 1)) {
        const tag = tagAt(workbook, at, main);
        if (tag.closing || tag.name !== 'sheet') continue;
        const a = attributes(tag.attrs);
        const id = a.get('r:id') ?? [...a].find(([k]) => k.endsWith(':id'))?.[1];
        const rel = id === undefined ? undefined : byId.get(id);
        if (rel === undefined) throw fileError(C.CORRUPT, `the workbook lists a sheet (${sheets.length + 1}) with no relationship to its part`);
        if (!typeIs(rel.type, 'worksheet')) continue; // a chart sheet or a dialog sheet is not a table
        if (!zip.has(rel.target)) throw fileError(C.CORRUPT, `the workbook lists sheet ${sheets.length + 1} but the archive has no part for it`);
        sheets.push({ index: sheets.length + 1, name: a.get('name') ?? '', state: a.get('state') ?? 'visible', part: rel.target });
    }

    let shared = null;
    const sharedStrings = () => {
        if (shared !== null) return shared;
        shared = [];
        const part = rels.find((r) => typeIs(r.type, 'sharedStrings'))?.target;
        if (part === undefined) return shared;
        if (!zip.has(part)) throw fileError(C.CORRUPT, 'the workbook names a shared string table that the archive does not have');
        const xml = prepare(textOf(zip.read(part)), part);
        let at = xml.indexOf('<si');
        while (at >= 0) {
            let tag = tagAt(xml, at, part);
            if (tag.closing || tag.name !== 'si') { at = xml.indexOf('<si', at + 1); continue; }
            let text = '';
            let phonetic = false;
            let closed = tag.selfClosing;
            if (!tag.selfClosing) {
                for (let lt = xml.indexOf('<', tag.end); lt >= 0; lt = xml.indexOf('<', tag.end)) {
                    tag = tagAt(xml, lt, part);
                    if (tag.closing && tag.name === 'si') { closed = true; break; }
                    if (tag.name === 'rPh') phonetic = !tag.closing && !tag.selfClosing;
                    else if (!tag.closing && !tag.selfClosing && tag.name === 't' && !phonetic) text += textFrom(xml, tag.end);
                }
            }
            if (!closed) throw fileError(C.CORRUPT, `part ${part} ends inside a string item`);
            if (shared.length >= cap.maxSharedStrings) throw fileError(C.TOO_LARGE, `the shared string table has more than ${cap.maxSharedStrings} entries`);
            shared.push(text);
            at = xml.indexOf('<si', tag.end);
        }
        return shared;
    };

    return {
        sheets: Object.freeze(sheets.map((s) => Object.freeze(s))),
        sharedStringCount: () => sharedStrings().length,
        readRows(sheetIndex, visit) {
            const sheet = sheets[sheetIndex - 1];
            if (sheet === undefined) throw fileError(C.NOT_A_TABLE, `the workbook has ${sheets.length} sheet(s); there is no sheet ${sheetIndex}`);
            return scanSheet(prepare(textOf(zip.read(sheet.part)), sheet.part), sheet.part, sharedStrings, visit, cap);
        },
    };
}

/** True when an opened archive is an Office package (it has [Content_Types].xml). */
export const isOfficePackage = (zip) => zip.has('[Content_Types].xml');

// ---------------------------------------------------------------------------------------------------------------------------------
// one sheet

/** A cell reference "AB12" → { column (0-based), row }, or null when it is not one. */
function cellRef(ref) {
    const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref);
    if (m === null) return null;
    let column = 0;
    for (const ch of m[1]) column = column * 26 + (ch.charCodeAt(0) - 64);
    return { column: column - 1, row: Number(m[2]) };
}

/** Walk the sheet's XML and give each <row> to `visit(rowNumber, cells)`; a `false` from it stops the walk. */
function scanSheet(xml, part, sharedStrings, visit, cap) {
    let rows = 0;
    let visited = 0;
    let lastRow = 0;
    let stopped = false;
    let at = xml.indexOf('<sheetData');
    if (at < 0) {
        // namespaced (<x:sheetData>) or absent: look for it by tag name
        at = 0;
    }
    for (let lt = xml.indexOf('<', at); lt >= 0 && !stopped; lt = xml.indexOf('<', lt)) {
        const tag = tagAt(xml, lt, part);
        lt = tag.end;
        if (tag.closing || tag.name !== 'row') continue;
        // --- a row
        const a = attributes(tag.attrs);
        let rowNumber = lastRow + 1;
        if (a.has('r')) {
            rowNumber = Number(a.get('r'));
            if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > MAX_ROW) throw fileError(C.CORRUPT, `part ${part} has a row number outside 1…${MAX_ROW}`);
        }
        if (rowNumber <= lastRow) throw fileError(C.CORRUPT, `part ${part} lists its rows out of order (row ${rowNumber} after row ${lastRow})`);
        if (rowNumber > MAX_ROW) throw fileError(C.CORRUPT, `part ${part} runs past row ${MAX_ROW}`);
        lastRow = rowNumber;
        const cells = [];
        if (!tag.selfClosing) {
            for (;;) {
                const next = xml.indexOf('<', lt);
                if (next < 0) throw fileError(C.CORRUPT, `part ${part} ends inside a row`);
                const inner = tagAt(xml, next, part);
                lt = inner.end;
                if (inner.closing) {
                    if (inner.name === 'row') break;
                    continue;
                }
                if (inner.name !== 'c') continue;
                // --- a cell
                const ca = cellAttributes(inner.attrs);
                let column = cells.length;
                if (ca.r !== undefined) {
                    const ref = cellRef(ca.r);
                    if (ref === null || ref.column >= MAX_COLUMN) throw fileError(C.CORRUPT, `part ${part} has a cell reference that is not one`);
                    column = ref.column;
                }
                if (column < cells.length) throw fileError(C.CORRUPT, `part ${part} lists the cells of row ${rowNumber} out of order or twice`);
                const type = ca.t ?? 'n';
                let v = null;
                let inline = null;
                if (!inner.selfClosing) {
                    for (;;) {
                        const n = xml.indexOf('<', lt);
                        if (n < 0) throw fileError(C.CORRUPT, `part ${part} ends inside a cell`);
                        const child = tagAt(xml, n, part);
                        lt = child.end;
                        if (child.closing) {
                            if (child.name === 'c') break;
                            continue;
                        }
                        if (child.name === 'v' && !child.selfClosing) {
                            v = textFrom(xml, child.end);
                        } else if (child.name === 'f' && !child.selfClosing) {
                            const close = xml.indexOf('</', child.end);
                            if (close < 0) throw fileError(C.CORRUPT, `part ${part} ends inside a formula`);
                            lt = close; // the end tag is read by the next turn
                        } else if (child.name === 'is' && !child.selfClosing) {
                            inline = '';
                            let phonetic = false;
                            for (;;) {
                                const m = xml.indexOf('<', lt);
                                if (m < 0) throw fileError(C.CORRUPT, `part ${part} ends inside an inline string`);
                                const part2 = tagAt(xml, m, part);
                                lt = part2.end;
                                if (part2.closing && part2.name === 'is') break;
                                if (part2.name === 'rPh') phonetic = !part2.closing && !part2.selfClosing;
                                else if (!part2.closing && !part2.selfClosing && part2.name === 't' && !phonetic) inline += textFrom(xml, part2.end);
                            }
                        }
                    }
                }
                let value;
                if (type === 's' && (v === null || v.trim() === '')) {
                    value = ''; // a cell with no value is empty whatever its type says (a writer may spell a blank string cell t="s" with no <v>, an empty <v/> or <v></v>)
                } else if (type === 's') {
                    const index = /^\d+$/.test(v.trim()) ? Number(v) : NaN;
                    const table = sharedStrings();
                    if (!Number.isInteger(index) || index < 0 || index >= table.length) throw fileError(C.CORRUPT, `part ${part} has a shared-string cell whose index is outside the table`);
                    value = table[index];
                } else if (type === 'inlineStr') {
                    value = inline ?? v ?? '';
                } else {
                    value = v ?? '';
                }
                while (cells.length < column) cells.push('');
                cells.push(value);
            }
        }
        visited += cells.length;
        if (visited > cap.maxCells) throw fileError(C.TOO_LARGE, `the sheet has more than ${cap.maxCells} cells`, 'Read fewer rows (--limit), or split the export.');
        rows += 1;
        if (visit(rowNumber, cells) === false) stopped = true;
    }
    return { rows, cells: visited, stopped };
}

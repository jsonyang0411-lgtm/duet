// Fixtures for the file-reader tests (zip-reader, xlsx-reader, csv-reader, table-file, the report-file commands): archives, workbooks and CSV files GENERATED here, byte by
// byte, so that a test can also break them in one chosen place. Not a test file (no ".test." in the name). Nothing is read from disk and nothing real is in here: every name,
// number and text is made up.
//
// The archive writer follows APPNOTE 6.3 (local header, data, optional data descriptor; central directory; end record). Its CRC-32 is a second, independent implementation
// (not the reader's), so a mistake in the reader's table cannot hide itself.
import zlib from 'node:zlib';

const crcTable = (() => {
    const table = [];
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table.push(c >>> 0);
    }
    return table;
})();
/** CRC-32 of a Buffer, written independently of src/zip-reader.mjs. */
export function crc(buf) {
    let c = ~0;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return ~c >>> 0;
}

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const asBuffer = (data) => (Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'));

/**
 * An archive. Each entry: { name, data, method: 'deflate' (default) | 'store', flags, descriptor: true (a data descriptor follows the data, bit 3), extra, comment }, and
 * overrides that make it wrong in ONE place: crc, size, compressedSize (the central directory's values), localName (another name in the local header), localFlags,
 * rawData (the bytes written as the data, instead of the real ones), diskStart, madeBy, method as a number (written as that method), versionNeeded.
 * `comment` (archive) is the end record's comment. `prefix` bytes are written before the first entry (offsets include them).
 */
export function zip(entries, { comment = '', prefix = Buffer.alloc(0), level = 6 } = {}) {
    const parts = [prefix];
    const central = [];
    let offset = prefix.length;
    for (const entry of entries) {
        const nameBytes = Buffer.from(entry.name, 'utf8');
        const data = entry.name.endsWith('/') ? Buffer.alloc(0) : asBuffer(entry.data ?? '');
        const stored = entry.method === 'store' || entry.method === 0;
        const method = typeof entry.method === 'number' ? entry.method : stored ? 0 : 8;
        const body = entry.rawData ?? (stored || data.length === 0 ? data : zlib.deflateRawSync(data, { level }));
        const checksum = entry.crc ?? crc(data);
        const size = entry.size ?? data.length;
        const compressedSize = entry.compressedSize ?? body.length;
        const flags = (entry.flags ?? 0) | (entry.descriptor ? 0x8 : 0);
        const localName = entry.localName === undefined ? nameBytes : Buffer.from(entry.localName, 'utf8');
        const extra = entry.extra ?? Buffer.alloc(0);
        const local = Buffer.concat([
            u32(0x04034b50), u16(entry.versionNeeded ?? 20), u16(entry.localFlags ?? flags), u16(method), u16(0), u16(0x21),
            u32(entry.descriptor ? 0 : checksum), u32(entry.descriptor ? 0 : compressedSize), u32(entry.descriptor ? 0 : size), u16(localName.length), u16(extra.length), localName, extra,
        ]);
        const descriptor = entry.descriptor ? Buffer.concat([u32(0x08074b50), u32(checksum), u32(compressedSize), u32(size)]) : Buffer.alloc(0);
        parts.push(local, body, descriptor);
        central.push({ entry, nameBytes, method, flags, checksum, compressedSize, size, offset: entry.offset ?? offset, extra });
        offset += local.length + body.length + descriptor.length;
    }
    const directoryStart = offset;
    const directory = Buffer.concat(central.map((c) => {
        const note = Buffer.from(c.entry.comment ?? '', 'utf8');
        return Buffer.concat([
            u32(0x02014b50), u16(c.entry.madeBy ?? 20), u16(c.entry.versionNeeded ?? 20), u16(c.flags), u16(c.method), u16(0), u16(0x21),
            u32(c.checksum), u32(c.compressedSize), u32(c.size), u16(c.nameBytes.length), u16(c.extra.length), u16(note.length), u16(c.entry.diskStart ?? 0), u16(0), u32(0), u32(c.offset),
            c.nameBytes, c.extra, note,
        ]);
    }));
    const note = Buffer.from(comment, 'utf8');
    const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(directory.length), u32(directoryStart), u16(note.length), note]);
    return Buffer.concat([...parts, directory, end]);
}

/** The pieces of an archive's end record, for tests that damage one field: { end, directoryStart, directoryLength }. */
export function endOf(archive) {
    let end = archive.length - 22;
    while (end >= 0 && archive.readUInt32LE(end) !== 0x06054b50) end -= 1;
    return { end, directoryStart: archive.readUInt32LE(end + 16), directoryLength: archive.readUInt32LE(end + 12) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// OOXML workbooks

export const xmlEscape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const columnName = (index) => { let n = index + 1; let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
export { columnName };

/**
 * One cell as XML. A cell is: a string/number (a plain value: strings go to the shared strings or inline, numbers as numbers), or an object { t, v, raw, ref, formula }:
 *   { v: '0.10' }                       a number written exactly as given (the text the file holds)
 *   { s: 'text' }                       a shared string      { inline: 'text' }  an inline string      { str: 'text' }  a formula string result
 *   { b: 1 }  { e: '#DIV/0!' }  { d: '2026-09-01T00:00:00' }   a boolean, an error, an ISO date cell
 *   { empty: true }                     a cell with no value  { skip: true }  no cell at all (a gap)
 *   { raw: '<c .../>' }                 the cell XML as given
 */
function cellXml(value, ref, strings, prefix) {
    const p = prefix ? `${prefix}:` : '';
    if (value === null || value === undefined || (typeof value === 'object' && value.skip)) return '';
    if (typeof value === 'object' && value.raw !== undefined) return value.raw;
    if (typeof value === 'object' && value.empty) return `<${p}c r="${ref}"/>`;
    if (typeof value === 'number') return `<${p}c r="${ref}"><${p}v>${value}</${p}v></${p}c>`;
    if (typeof value === 'string') return `<${p}c r="${ref}" t="s"><${p}v>${strings.add(value)}</${p}v></${p}c>`;
    if (value.v !== undefined) return `<${p}c r="${ref}"${value.formula ? '' : ''}>${value.formula ? `<${p}f>${xmlEscape(value.formula)}</${p}f>` : ''}<${p}v>${value.v}</${p}v></${p}c>`;
    if (value.s !== undefined) return `<${p}c r="${ref}" t="s"><${p}v>${strings.add(value.s)}</${p}v></${p}c>`;
    if (value.inline !== undefined) return `<${p}c r="${ref}" t="inlineStr"><${p}is><${p}t xml:space="preserve">${xmlEscape(value.inline)}</${p}t></${p}is></${p}c>`;
    if (value.rich !== undefined) return `<${p}c r="${ref}" t="inlineStr"><${p}is>${value.rich.map((r) => `<${p}r><${p}t>${xmlEscape(r)}</${p}t></${p}r>`).join('')}</${p}is></${p}c>`;
    if (value.str !== undefined) return `<${p}c r="${ref}" t="str"><${p}f>A1</${p}f><${p}v>${xmlEscape(value.str)}</${p}v></${p}c>`;
    if (value.b !== undefined) return `<${p}c r="${ref}" t="b"><${p}v>${value.b}</${p}v></${p}c>`;
    if (value.e !== undefined) return `<${p}c r="${ref}" t="e"><${p}v>${xmlEscape(value.e)}</${p}v></${p}c>`;
    if (value.d !== undefined) return `<${p}c r="${ref}" t="d"><${p}v>${value.d}</${p}v></${p}c>`;
    throw new Error('unknown fixture cell');
}

/** A shared-strings table that hands out indexes (each text once). */
function stringTable() {
    const list = [];
    const index = new Map();
    return {
        add(text) { if (!index.has(text)) { index.set(text, list.length); list.push(text); } return index.get(text); },
        list,
    };
}

/** The worksheet XML of rows (arrays of cells; a row may be { r: <row number>, cells: [...] }). `omitRef` leaves the r attributes out. */
export function sheetXml(rows, strings, { prefix = '', omitRef = false, extra = '' } = {}) {
    const p = prefix ? `${prefix}:` : '';
    const ns = prefix ? `xmlns:${prefix}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` : 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    let number = 0;
    const body = rows.map((row) => {
        const cells = Array.isArray(row) ? row : row.cells;
        number = !Array.isArray(row) && row.r !== undefined ? row.r : number + 1;
        const inner = cells.map((cell, col) => {
            const ref = omitRef ? '' : `${columnName(col)}${number}`;
            const xml = cellXml(cell, ref, strings, prefix);
            return omitRef ? xml.replace(/ r=""/, '').replace(/ r="[A-Z]+\d+"/, '') : xml;
        }).join('');
        return `<${p}row${omitRef ? '' : ` r="${number}"`}>${inner}</${p}row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${p}worksheet ${ns}>${extra}<${p}sheetData>${body}</${p}sheetData></${p}worksheet>`;
}

/**
 * A workbook: { sheets: [{ name, rows | xml, state, path, extra }], absoluteTargets, workbookPath: 'xl/workbook.xml', prefix, sharedStringsXml, extraParts: [{ name, data }],
 * omitRef, noRootRels, entryOptions (merged into every archive entry: the way to damage them all) }. Returns the archive. Strings in rows go to the shared strings part
 * unless a cell is { inline }. The package is a real one (content types, relationships), so a reader that checks them is satisfied by it.
 */
export function xlsx({ sheets = [{ name: 'Sheet1', rows: [['a']] }], absoluteTargets = false, workbookPath = 'xl/workbook.xml', prefix = '', sharedStringsXml = null, extraParts = [], omitRef = false, level = 6, entryOptions = {}, noRootRels = false } = {}) {
    const strings = stringTable();
    const dir = workbookPath.includes('/') ? workbookPath.slice(0, workbookPath.lastIndexOf('/')) : '';
    const inDir = (name) => `${dir ? `${dir}/` : ''}${name}`;
    const base = workbookPath.slice(workbookPath.lastIndexOf('/') + 1);
    const p = prefix ? `${prefix}:` : '';
    const nsDecl = prefix ? `xmlns:${prefix}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` : 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const sheetPaths = sheets.map((sheet, i) => sheet.path ?? inDir(`worksheets/sheet${i + 1}.xml`));
    // the sheets first: only then is it known whether there are shared strings at all
    const sheetXmls = sheets.map((sheet) => sheet.xml ?? sheetXml(sheet.rows, strings, { prefix, omitRef, extra: sheet.extra ?? '' }));
    const hasStrings = sharedStringsXml !== null || strings.list.length > 0;
    const parts = [];
    const overrides = [
        `<Override PartName="/${workbookPath}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
        ...sheetPaths.map((path) => `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
        ...(hasStrings ? [`<Override PartName="/${inDir('sharedStrings.xml')}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>`] : []),
    ];
    parts.push({ name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>` });
    if (!noRootRels) {
        parts.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${absoluteTargets ? '/' : ''}${workbookPath}"/></Relationships>` });
    }
    const sheetEntries = sheets.map((sheet, i) => `<${p}sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}"${sheet.state ? ` state="${sheet.state}"` : ''} r:id="rId${i + 1}"/>`).join('');
    parts.push({ name: workbookPath, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${p}workbook ${nsDecl} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><${p}sheets>${sheetEntries}</${p}sheets></${p}workbook>` });
    const relTargets = sheetPaths.map((path, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${absoluteTargets ? `/${path}` : path.slice(dir ? dir.length + 1 : 0)}"/>`);
    if (hasStrings) relTargets.push(`<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="${absoluteTargets ? `/${inDir('sharedStrings.xml')}` : 'sharedStrings.xml'}"/>`);
    parts.push({ name: inDir(`_rels/${base}.rels`), data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTargets.join('')}</Relationships>` });
    sheetPaths.forEach((path, i) => parts.push({ name: path, data: sheetXmls[i] }));
    if (hasStrings) {
        parts.push({
            name: inDir('sharedStrings.xml'),
            data: sharedStringsXml ?? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.list.length}" uniqueCount="${strings.list.length}">${strings.list.map((t) => `<si><t xml:space="preserve">${xmlEscape(t)}</t></si>`).join('')}</sst>`,
        });
    }
    parts.push(...extraParts);
    return zip(parts.map((part) => ({ ...part, ...entryOptions })), { level });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// CSV and text

/** CSV text from rows (arrays of values; a value with a delimiter, quote or line break is quoted). */
export function csvText(rows, { delimiter = ',', newline = '\r\n', trailing = true } = {}) {
    const field = (v) => {
        const s = String(v);
        return /["\r\n]/.test(s) || s.includes(delimiter) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const text = rows.map((row) => row.map(field).join(delimiter)).join(newline);
    return trailing ? text + newline : text;
}

/** Text as bytes in an encoding the readers detect: 'utf8', 'utf8-bom', 'utf16le-bom', 'utf16be-bom', 'gbk' (GB 2312/GBK bytes for the Chinese used in the fixtures). */
export function encodeText(text, encoding = 'utf8') {
    if (encoding === 'utf8') return Buffer.from(text, 'utf8');
    if (encoding === 'utf8-bom') return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
    if (encoding === 'utf16le-bom') return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    if (encoding === 'utf16be-bom') {
        const le = Buffer.from(text, 'utf16le');
        for (let i = 0; i + 1 < le.length; i += 2) { const t = le[i]; le[i] = le[i + 1]; le[i + 1] = t; }
        return Buffer.concat([Buffer.from([0xfe, 0xff]), le]);
    }
    if (encoding === 'gbk') return Buffer.from(gbkBytes(text));
    throw new Error(`unknown encoding ${encoding}`);
}

// GBK bytes for a few characters the fixtures use (looked up by hand, so the fixture does not depend on the decoder under test): enough to make a header row in Chinese.
const GBK = new Map(Object.entries({
    '日': [0xc8, 0xd5], '期': [0xc6, 0xda], '计': [0xbc, 0xc6], '划': [0xbb, 0xae], '消': [0xcf, 0xfb], '耗': [0xba, 0xc4], '展': [0xd5, 0xb9], '现': [0xcf, 0xd6], '点': [0xb5, 0xe3], '击': [0xbb, 0xf7],
    '名': [0xc3, 0xfb], '称': [0xb3, 0xc6], '数': [0xca, 0xfd], '据': [0xbe, 0xdd], '测': [0xb2, 0xe2], '试': [0xca, 0xd4],
}));
function gbkBytes(text) {
    const out = [];
    for (const ch of text) {
        if (ch.codePointAt(0) < 0x80) out.push(ch.codePointAt(0));
        else if (GBK.has(ch)) out.push(...GBK.get(ch));
        else throw new Error(`no GBK bytes for a fixture character (add it to the table in table-fixtures.mjs)`);
    }
    return out;
}

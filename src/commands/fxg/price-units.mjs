// Prices of the 抖店 goods pages: integers in FEN on the platform, shown in yuan with two decimals. A helper, not a command: no options / help / run,
// so it is never registered.
//
// EVIDENCE GRADE B (the pages' own code; no captured answer shows a SKU price). The goods app's helper module (ffa-goods, async/44170.7ffb7dab.js, raw
// offsets 1250-1689) exports `EQ = function(e, n) {… Number(o().div(e, 100)) …}` (fen to yuan) and `wg = function(e, n) {… Number(o().mul(e, 100)) …}`
// (yuan to fen); the 商品管理 price column prints `¥` + `EQ(price_lower)` (async/3243.8c263fc1.js, raw offset 52433 onward); the 库存管理 SKU picker prints
// `¥` + `eB(price)` with `eB = … Number(ez().div(e, 100))` (ffa-order stock-manage-entry.95a48ad1.js, raw offset 28946, used at raw offset 83052). The page does
// the arithmetic with decimal.js; here it is done on the digits, so 19.9 yuan is exactly 1990 fen (never 1990.0000000000002).
//
// Input accepted here is a yuan amount with at most two decimals ("19", "19.9", "19.90"), or a JSON number that prints that way; anything else (an
// exponent, a third decimal, a sign, spaces, a thousands separator, hex) is refused rather than rounded. A price of 0 is refused too: it is this tool's own
// sanity check on input (the page's own limits are in a script that is not in the store yet), not a business rule.

/** A yuan amount, as text or as a JSON number: at most 7 integer digits, at most 2 decimals, no leading zeros. */
const YUAN = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/;

/** The amount in FEN (a safe integer) for a yuan amount, or null when it is not one this tool accepts (see the header). */
export function yuanToFen(value) {
    let text;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return null;
        text = String(value);
    } else if (typeof value === 'string') {
        text = value;
    } else {
        return null;
    }
    const m = YUAN.exec(text);
    if (m === null) return null;
    const fen = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
    return fen > 0 && Number.isSafeInteger(fen) ? fen : null;
}

/** An amount in FEN as yuan text with two decimals ("1990" is "19.90"), or null when it is not a whole number of fen from 0 up. */
export function fenToYuan(fen) {
    if (!Number.isSafeInteger(fen) || fen < 0) return null;
    return `${Math.floor(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;
}

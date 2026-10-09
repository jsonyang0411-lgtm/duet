import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fenToYuan, yuanToFen } from '../src/commands/fxg/price-units.mjs';

// The unit conversion of the 抖店 goods pages (fen <-> yuan), done on the digits: the boundary values, the forms that must be refused instead of rounded,
// and a round trip over many amounts. Every number here is made up.

test('yuan to fen: whole yuan, one or two decimals, the smallest price, the largest this tool takes, and JSON numbers that print that way', () => {
    const table = [
        ['19', 1900], ['19.9', 1990], ['19.90', 1990], ['19.09', 1909], ['19.99', 1999], ['0.01', 1], ['0.1', 10], ['0.10', 10], ['0.99', 99], ['1', 100], ['1.00', 100],
        ['10', 1000], ['100.5', 10050], ['9999999', 999999900], ['9999999.99', 999999999], ['1234567.8', 123456780],
    ];
    for (const [text, fen] of table) assert.equal(yuanToFen(text), fen, text);
    for (const [num, fen] of [[19, 1900], [19.9, 1990], [0.07, 7], [0.1, 10], [1234.5, 123450], [4.35, 435], [1.1, 110], [8.2, 820]]) assert.equal(yuanToFen(num), fen, String(num));
    // the classic float traps are exact here: the digits are what is converted
    assert.equal(yuanToFen(1.15), 115);
    assert.equal(yuanToFen(4.35), 435);
    assert.equal(yuanToFen('0.29'), 29);
});

test('yuan to fen: everything else is refused (null), never rounded — zero, negatives, a third decimal, exponents, spaces, separators, other radixes, non-text', () => {
    const bad = [
        0, '0', '0.0', '0.00', '-1', '-0.5', '+5', '1.005', '1.999', '12.', '.5', ' 12', '12 ', ' 12 ', '1,000', '1 000', '0x10', '0b1', '1e3', '1E3', '5e-1', 'Infinity', 'NaN', '', ' ',
        '００', '１２', '01', '00', '007', '00.5', '10000000', '99999999.99', '1.2.3', '19,90', '¥19', '19元', '19\n', '\t19',
        NaN, Infinity, -Infinity, -1, -0.01, 1e21, 1e-7, 0.1 + 0.2, 12345678, 10000000.5, 2 ** 53,
        true, false, null, undefined, {}, [], ['19'], () => 19, 10n,
    ];
    for (const v of bad) assert.equal(yuanToFen(v), null, typeof v === 'symbol' ? 'symbol' : `${typeof v} ${String(v)}`);
    assert.equal(yuanToFen(Symbol('19')), null);
});

test('fen to yuan: two decimals always, zero is 0.00, the largest safe number works, and anything that is not a whole number of fen from 0 up is null', () => {
    const table = [[0, '0.00'], [1, '0.01'], [5, '0.05'], [9, '0.09'], [10, '0.10'], [99, '0.99'], [100, '1.00'], [101, '1.01'], [1990, '19.90'], [1909, '19.09'], [123456, '1234.56'],
        [999999999, '9999999.99'], [1000000000, '10000000.00']];
    for (const [fen, yuan] of table) assert.equal(fenToYuan(fen), yuan, String(fen));
    assert.equal(fenToYuan(Number.MAX_SAFE_INTEGER), '90071992547409.91');
    for (const v of [-1, -0.01, 1.5, 0.5, 2 ** 53, Number.MAX_SAFE_INTEGER + 2, NaN, Infinity, '5', '1990', null, undefined, true, {}, [], 10n]) assert.equal(fenToYuan(v), null, String(v));
});

test('round trip: every amount from 1 fen up to the tool\'s largest, over many values and the edges, survives fen -> yuan text -> fen exactly', () => {
    let n = 0;
    const check = (fen) => {
        const text = fenToYuan(fen);
        assert.equal(yuanToFen(text), fen, `${fen} -> ${text}`);
        n += 1;
    };
    for (let fen = 1; fen <= 3000; fen += 1) check(fen); // every amount up to thirty yuan
    for (const fen of [99, 100, 101, 999, 1000, 1001, 9999, 10000, 99999, 100000, 999999, 1000000, 9999999, 99999999, 999999999]) check(fen);
    let seed = 12345;
    for (let i = 0; i < 20000; i += 1) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        check(1 + (seed % 999999999));
    }
    assert.ok(n > 23000);
    // and the JSON-number route agrees with the text route for amounts that print without an exponent
    for (const fen of [1, 7, 10, 435, 1990, 123450, 99999999]) assert.equal(yuanToFen(Number(fenToYuan(fen))), fen, String(fen));
});

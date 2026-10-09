import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SECONDS_MAX, SECONDS_MIN, countValue, optionalBool, optionalId, optionalInt, optionalList, optionalNumber, optionalObject, optionalText, unixSeconds,
} from '../src/commands/qianchuan/record-fields.mjs';

// The field readers of the 千川 audit / repair / pre-audit reads (src/commands/qianchuan/record-fields.mjs): absent or null is null, the page's own kind is kept,
// anything else is SCHEMA_MISMATCH naming the record and the field. Every value here is made up.

const at = (field, v) => ({ [field]: v });
const refused = (fn, field, pattern = /SCHEMA_MISMATCH/) => assert.throws(fn, (e) => e.code === 'SCHEMA_MISMATCH' && pattern.test(e.message) && e.message.includes(`"${field}"`));

test('absent and null are null for every reader; the page\'s own kind comes back as sent', () => {
    for (const read of [optionalObject, optionalList, optionalInt, optionalText, optionalBool, optionalId, optionalNumber, unixSeconds]) {
        assert.equal(read({}, 'f', 'x', 'row'), null, read.name);
        assert.equal(read(at('f', null), 'f', 'x', 'row'), null, read.name);
    }
    const obj = { a: 1 };
    assert.equal(optionalObject(at('f', obj), 'f', 'x', 'row'), obj);
    const list = [1];
    assert.equal(optionalList(at('f', list), 'f', 'x', 'row'), list);
    assert.equal(optionalInt(at('f', -3), 'f', 'x', 'row'), -3);
    assert.equal(optionalText(at('f', ''), 'f', 'x', 'row'), '', 'an empty text is a text');
    assert.equal(optionalBool(at('f', false), 'f', 'x', 'row'), false);
    assert.equal(optionalNumber(at('f', '2.5'), 'f', 'x', 'row'), '2.5', 'a number as text is kept as sent');
    assert.equal(optionalNumber(at('f', 0), 'f', 'x', 'row'), 0);
});

test('another kind is SCHEMA_MISMATCH naming the record and the field', () => {
    refused(() => optionalObject(at('f', []), 'f', 'x', 'row 3'), 'f', /row 3: "f" is a list, not an object/);
    refused(() => optionalList(at('f', {}), 'f', 'x', 'row'), 'f', /not a list/);
    refused(() => optionalInt(at('f', 1.5), 'f', 'x', 'row'), 'f', /not a whole number/);
    refused(() => optionalInt(at('f', '1'), 'f', 'x', 'row'), 'f', /a string, not a whole number/);
    refused(() => optionalInt(at('f', 2 ** 60), 'f', 'x', 'row'), 'f', /not a whole number/);
    refused(() => optionalText(at('f', 5), 'f', 'x', 'row'), 'f', /not text/);
    refused(() => optionalBool(at('f', 1), 'f', 'x', 'row'), 'f', /not true\/false/);
    refused(() => optionalNumber(at('f', ''), 'f', 'x', 'row'), 'f', /not a number/);
    refused(() => optionalNumber(at('f', 'soon'), 'f', 'x', 'row'), 'f', /not a number/);
    refused(() => optionalNumber(at('f', Infinity), 'f', 'x', 'row'), 'f', /not a number/);
});

test('ids: "" is none, text as sent, a safe whole number as its digits; a number past 2^53, a boolean, an object or a list is refused', () => {
    assert.equal(optionalId(at('f', ''), 'f', 'x', 'row'), null);
    assert.equal(optionalId(at('f', 'v0200abc'), 'f', 'x', 'row'), 'v0200abc');
    assert.equal(optionalId(at('f', 0), 'f', 'x', 'row'), '0');
    assert.equal(optionalId(at('f', 9007199254740991), 'f', 'x', 'row'), '9007199254740991');
    refused(() => optionalId(at('f', 9007199254740992), 'f', 'x', 'row'), 'f', /cannot hold exactly/);
    refused(() => optionalId(at('f', 1.5), 'f', 'x', 'row'), 'f', /cannot hold exactly/);
    refused(() => optionalId(at('f', true), 'f', 'x', 'row'), 'f', /a boolean, not an id/);
    refused(() => optionalId(at('f', {}), 'f', 'x', 'row'), 'f', /an object, not an id/);
    refused(() => optionalId(at('f', []), 'f', 'x', 'row'), 'f', /a list, not an id/);
});

test('times: Unix seconds from 2001 to 2100 as digits; 0 is no time; milliseconds, a date text or a negative number are refused', () => {
    assert.deepEqual([SECONDS_MIN, SECONDS_MAX], [978307200, 4102444800]);
    assert.equal(unixSeconds(at('f', 1790647200), 'f', 'x', 'row'), '1790647200');
    assert.equal(unixSeconds(at('f', '01790647200'), 'f', 'x', 'row'), '1790647200', 'leading zeros dropped');
    assert.equal(unixSeconds(at('f', SECONDS_MIN), 'f', 'x', 'row'), String(SECONDS_MIN));
    assert.equal(unixSeconds(at('f', SECONDS_MAX), 'f', 'x', 'row'), String(SECONDS_MAX));
    assert.equal(unixSeconds(at('f', 0), 'f', 'x', 'row'), null);
    assert.equal(unixSeconds(at('f', '0'), 'f', 'x', 'row'), null);
    for (const bad of [SECONDS_MIN - 1, SECONDS_MAX + 1, 1790647200000, '1790647200000', '2026-09-29 10:00:00', -5, 1790647200.5, true]) {
        refused(() => unixSeconds(at('f', bad), 'f', 'x', 'row'), 'f', /not a Unix time in seconds/);
    }
});

test('a text value in a message is shown quoted and cut to its first 20 characters; another kind by its kind', () => {
    assert.throws(() => countValue('abcdefghijklmnopqrstuvwxyz', 'x', '"n"'), /"n" is "abcdefghijklmnopqrst", not a count/);
    assert.throws(() => unixSeconds(at('f', 'abcdefghijklmnopqrstuvwxyz'), 'f', 'x', 'row'), /row: "f" is "abcdefghijklmnopqrst", not a Unix time/);
    assert.throws(() => countValue([], 'x', '"n"'), /"n" is a list, not a count/);
});

test('counts: a whole number of 0 or more, or up to 15 digits; anything else is refused with the label', () => {
    assert.equal(countValue(0, 'x', 'n'), 0);
    assert.equal(countValue(42, 'x', 'n'), 42);
    assert.equal(countValue('17', 'x', 'n'), 17);
    assert.equal(countValue('999999999999999', 'x', 'n'), 999999999999999);
    for (const bad of [-1, 1.5, '1.5', '', '1000000000000000', 'many', null, true, {}]) {
        assert.throws(() => countValue(bad, 'x', '"total"'), /SCHEMA_MISMATCH|"total" is .* not a count/, JSON.stringify(bad));
    }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { platformName, cosRatioValue } from '../src/commands/buyin/coop-shop-orien-common.mjs';
import { orderRow, WORDS as ORDER_WORDS } from '../src/commands/buyin/sample-audit-common.mjs';
import { statusWord } from '../src/commands/buyin/coop-exclusive-common.mjs';
import { project as projectShopOrien } from '../src/commands/buyin/shop-orien-plans.mjs';

// Table lookups by a code the platform sends: a code that is not one of the table's own keys keeps its code, and a key of Object.prototype is never a name. Nothing is sent anywhere.

const PROTOTYPE_KEYS = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'];

test('a creator platform code is named only by the page\'s own column, never by a member of Object.prototype', () => {
    assert.equal(platformName(1128), '抖音');
    assert.equal(platformName(13), '头条');
    assert.equal(platformName(1112), '火山');
    assert.equal(platformName(5), null);
    assert.equal(platformName(-1), null);
    for (const key of PROTOTYPE_KEYS) assert.equal(platformName(key), null, key);
    // and the list's projection says null for a code the column does not name
    const row = { id: '1', userIdStr: '2', appId: 5, word: 'open', openStatus: 1, cosRatio: 1, cosRatioAd: null, lowCosLimit: null, raw: {} };
    assert.equal(projectShopOrien(row).platformName, null);
    assert.equal(projectShopOrien({ ...row, appId: 1128 }).platformName, '抖音');
});

test('an order status the page does not name keeps its code as `status-<n>`', () => {
    const base = (status) => ({ order_info: { order_id: '5000000000000000001', status_info: { status } } });
    assert.equal(orderRow(base(1), 0, 'x').word, 'pending-audit');
    assert.equal(orderRow(base(21), 0, 'x').word, 'pending-creator-order');
    assert.equal(orderRow(base(99), 0, 'x').word, 'status-99');
    assert.equal(orderRow(base('7'), 0, 'x').word, 'not-completed', 'a text of digits is read as the number the page reads');
    for (const key of PROTOTYPE_KEYS) {
        assert.throws(() => orderRow(base(key), 0, 'x'), /SCHEMA_MISMATCH/, `a status that is a word (${key}) is a changed answer, never a lookup`);
        assert.equal(Object.hasOwn(ORDER_WORDS, key), false, key);
    }
});

test('an exclusive-plan creator status keeps its code when the table does not name it', () => {
    assert.equal(statusWord(2), 'not-promotable');
    assert.equal(statusWord(0), 'status-0');
    for (const key of PROTOTYPE_KEYS) assert.equal(statusWord(key), `status-${key}`, key);
});

test('a commission is a whole number from 0 to 80 written without a leading zero, a sign, a fraction or blanks — "7" and "007" are not two spellings', () => {
    for (const [raw, want] of [['0', 0], ['7', 7], ['30', 30], ['80', 80], [0, 0], [30, 30], [80, 80]]) assert.equal(cosRatioValue(raw, 'x'), want, String(raw));
    for (const raw of ['', ' ', '00', '007', '030', '080', '81', '100', '999', '-1', '+5', '1.5', '1e1', '0x10', ' 12 ', '12 ', ' 12', 'NaN', 'Infinity', 81, -1, 1.5, NaN, Infinity, null, undefined, true, {}, [], '١٢']) {
        assert.throws(() => cosRatioValue(raw, 'x'), /must be a whole number of 0 to 80/, String(raw));
    }
});

test('no source file of this loop claims a level it does not have: a file whose module src/cli.mjs does not import yet does not say it is "registered and previewable"', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
    const cli = fs.readFileSync(path.join(root, 'src/cli.mjs'), 'utf8');
    const dir = path.join(root, 'src/commands/buyin');
    const checked = [];
    let seen = 0;
    for (const name of fs.readdirSync(dir).filter((f) => /^(coop-|plan-(targeting|stepped|exclusive|list)|sample-(audit|buy|free|auto|rules)|crm-(tags|followers)|exclusive-authors|shop-orien-plans)/.test(f) && f.endsWith('.mjs'))) {
        const text = fs.readFileSync(path.join(dir, name), 'utf8');
        seen += 1;
        if (new RegExp(`commands/buyin/${name.replace('.', '\\.')}`).test(cli)) continue; // registered: the claim may be true
        checked.push(name);
        assert.doesNotMatch(text, /Availability:\s*registered and previewable/, `${name} says it is registered, and src/cli.mjs does not import it`);
    }
    // the files of the loop are found whether they are registered or not (once src/cli.mjs imports the commands only the helper modules are left to check)
    assert.ok(seen >= 30, `the check found ${seen} files of the loop`);
});

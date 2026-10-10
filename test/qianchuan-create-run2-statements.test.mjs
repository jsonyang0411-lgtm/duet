// What the sources say of the REAL RUNS of `qianchuan plan-create-overall-product` is true after the SECOND real run (2026-10-10 15:38-15:42, main 80feaf4, docs/VALIDATION.md section 51; the first
// run, 07:43-07:47 on main da27c70, is section 49). Both on the same shape — one pair, 控成本, a start ten days ahead, 智能优惠券 off, --aigc off, --pause-after-create — plans 1878617689090128 and
// 1878647548477636. The second was the first run of the patient read of the listings after a create: 7 reads and 57.5 seconds of waiting (the 乘方 商品自选 listing 73 rows against a total of 72 in
// rounds 1-6, 73 against 73 in round 7), the closing read of the other five listings, all complete, the create row VERIFIED_SUCCESS.
//
// The pins of each statement sit in the test file of the module that says it (command, body builder, listings, read-back, pause kind, overall-table decision, plan-switch, plan-delete). This file holds the
// SWEEP: no source that speaks of those runs still says what the first run alone made true — "ONE real run", "ran for real ONCE", "accepted ... once", "the one real create", "seen on the first real
// create" — and none says more than the second run showed. It reads the sources as text (nothing runs, nothing is sent). A sentence about another command's real run is not touched by it: the patterns
// name this command's runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

/** A source file of src/commands/qianchuan as one line of text: the comment markers of a wrapped comment (// and * lines) and the line breaks of a template are one space. */
const flat = (name) => fs.readFileSync(new URL(`../src/commands/qianchuan/${name}`, import.meta.url), 'utf8').replace(/\n\/\/ ?/g, ' ').replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');

/** The sentences the first real run alone made true, as the sources said them; none of these stays in a file that speaks of the runs of this command. */
const FIRST_RUN_ALONE = [
    /ONE real run/, /plus ONE real/, /ran for real ONCE/, /--aigc off ran (?:for real once|once for real)/, /ran for real \(.*\) ONCE/,
    /ACCEPTED this tool's body once/, /accepted by the platform once/, /sent a 乘方 create ONCE/, /accepted the body of one pair \(/, /accepted the body\); what it accepts beyond that run/, /beyond that run is not known/,
    /the one real create/, /The one real create/, /the one real run of plan-create-overall-product/, /real run of 2026-10-10, docs\/VALIDATION\.md section 49: adId and orderId/,
    /was seen once \(the data held adId and orderId\)/, /seen ONCE \(the real run of 2026-10-10/, /SEEN ONCE/, /was read once \(2026-10-10/,
    /on the first real create/, /seen on the first real create/, /the first real create \(2026-10-10\)/, /the first real create read the/,
    /WAS sent on the real run of 2026-10-10/,
];

test('the command and its body builder say that the platform accepted this tool\'s 乘方 create twice (sections 49 and 51), not once', () => {
    for (const file of ['plan-create-overall-product.mjs', 'create-body-overall.mjs']) {
        const text = flat(file);
        for (const stale of FIRST_RUN_ALONE) assert.doesNotMatch(text, stale, `${file} still says ${stale}`);
        assert.match(text, /sections 49 and 51/, `${file} cites both records`);
    }
});

/** What the sources of the patient read said when the lag had been seen on the first real create alone. */
const LAG_SEEN_ONCE = [
    /seen on the first real create, 2026-10-10/, /the first real create \(2026-10-10\) had/, /on the first real create, 2026-10-10\)/, /did on the first real create/, /on the first real create \(2026-10-10\) the/, /SEEN ONCE/,
];

test('the sources of the patient read say the lag was seen on both real creates (sections 49 and 51) and that the patient read ran for real once (section 51)', () => {
    for (const file of ['create-listings-overall.mjs', 'create-readback-overall.mjs', 'read-back.mjs']) {
        const text = flat(file);
        for (const stale of LAG_SEEN_ONCE) assert.doesNotMatch(text, stale, `${file} still says ${stale}`);
        assert.match(text, /sections 49 and 51/, `${file} cites both records`);
    }
    // what the patient read met on the real platform is said once, where it is decided, with what it did not meet
    assert.match(flat('create-readback-overall.mjs'), /The patient read ran for real once \(the second real create, section 51\)/);
    assert.match(flat('create-readback-overall.mjs'), /NOT SEEN for real: the waits used up/);
});

test('the pause kind of the 乘方 create says the pause was sent for a 乘方 plan twice (sections 49 and 51), not once', () => {
    const text = flat('pause-after-create.mjs');
    for (const stale of [/it was sent for a 乘方 plan ONCE/, /the one real run of plan-create-overall-product/, /seen ONCE/, /real run of 2026-10-10, docs\/VALIDATION\.md section 49: adId and orderId/]) assert.doesNotMatch(text, stale, `pause-after-create.mjs still says ${stale}`);
    assert.match(text, /sections 49 and 51/);
});

test('overall-table.mjs, plan-switch.mjs and plan-delete.mjs say twice (sections 49 and 51) where they said that the pause request and the delete of one 乘方 plan on its own ran once', () => {
    const stale = {
        'overall-table.mjs': [/sent once for a 乘方 plan/, /one plan on its own \(docs\/VALIDATION\.md section 49/, /and section 49 for the later items/, /the first real plan-create-overall-product made a 乘方 plan:[^.]*VERIFIED_SUCCESS\. NOT run/],
        'plan-switch.mjs': [/was sent once for a 乘方 plan/, /section 49, VERIFIED_SUCCESS —/],
        'plan-delete.mjs': [/38, 39, 44 and 49,/, /on its own \(section 49/],
    };
    for (const [file, patterns] of Object.entries(stale)) {
        const text = flat(file);
        for (const pattern of patterns) assert.doesNotMatch(text, pattern, `${file} still says ${pattern}`);
        assert.match(text, /sections 49 and 51/, `${file} cites both records`);
    }
});

test('the availability helper of plan-common.mjs names the latest real test on a 乘方 plan as of the second real create: section 51, with sections 44 and 49 before it', () => {
    const text = flat('plan-common.mjs');
    assert.match(text, /the first real test was on 2026-09-30, the latest on a 乘方 plan on 2026-10-10 \(section 51; sections 44 and 49 before it\)/);
    assert.doesNotMatch(text, /the latest on a 乘方 plan on 2026-10-10 \(section 44\)/);
});

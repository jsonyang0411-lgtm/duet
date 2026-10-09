import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTCOME, makeItem, summarize } from '../src/outcome.mjs';

const item = (outcome, extra = {}) => ({ ...makeItem('planId', '1'), outcome, ...extra });

test('the headline never reads kinder than its rows', () => {
    assert.equal(summarize([item(OUTCOME.PREVIEW)]).overall, 'PREVIEW_ONLY');
    assert.equal(summarize([item(OUTCOME.VERIFIED_SUCCESS), item(OUTCOME.INDETERMINATE)]).overall, 'UNCERTAIN');
    assert.equal(summarize([item(OUTCOME.VERIFIED_SUCCESS), item(OUTCOME.STATE_CONFLICT)]).overall, 'PARTIAL');
    assert.equal(summarize([item(OUTCOME.STATE_CONFLICT)]).overall, 'REFUSED');
    assert.equal(summarize([item(OUTCOME.NO_CHANGE_NEEDED)]).overall, 'NO_CHANGE');
    // A preview next to rows that need no change is still a preview; only rows that need nothing at all are NO_CHANGE.
    assert.equal(summarize([item(OUTCOME.PREVIEW), item(OUTCOME.NO_CHANGE_NEEDED)]).overall, 'PREVIEW_ONLY');
    assert.equal(summarize([item(OUTCOME.OBSERVED_DESIRED_STATE)]).overall, 'UNCERTAIN');
    // A preview that already found a target a run would refuse is still a preview while some row would be sent; with nothing left to send it is REFUSED.
    assert.equal(summarize([item(OUTCOME.PREVIEW), item(OUTCOME.STATE_CONFLICT), item(OUTCOME.NO_CHANGE_NEEDED)]).overall, 'PREVIEW_ONLY');
    assert.equal(summarize([item(OUTCOME.STATE_CONFLICT), item(OUTCOME.NO_CHANGE_NEEDED)]).overall, 'REFUSED');
    // ... but anything that was written is never a preview.
    assert.equal(summarize([item(OUTCOME.PREVIEW), item(OUTCOME.STATE_CONFLICT), item(OUTCOME.INDETERMINATE)]).overall, 'UNCERTAIN');
});

test('a FAILED row that never left is not counted as a write', () => {
    assert.equal(summarize([item(OUTCOME.FAILED, { notSent: true })]).wroteToPlatform, false);
    assert.equal(summarize([item(OUTCOME.FAILED)]).wroteToPlatform, true);
});

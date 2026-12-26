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
    assert.equal(summarize([item(OUTCOME.OBSERVED_DESIRED_STATE)]).overall, 'UNCERTAIN');
});

test('a FAILED row that never left is not counted as a write', () => {
    assert.equal(summarize([item(OUTCOME.FAILED, { notSent: true })]).wroteToPlatform, false);
    assert.equal(summarize([item(OUTCOME.FAILED)]).wroteToPlatform, true);
});

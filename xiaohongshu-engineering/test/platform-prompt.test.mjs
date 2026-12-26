// promptFailure (src/ark/platform-prompt.mjs): what the stock / warehouse / channel-import writes show when the platform answers a refusal that carries a confirmation dialog.
// It only shows what the platform said; nothing here can answer the dialog.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptFailure } from '../src/ark/platform-prompt.mjs';

const answerOf = (json) => ({ env: { json } });

test('a refusal without a dialog adds nothing (null): the plain "the platform said no" of the row is all there is', () => {
    for (const json of [undefined, null, {}, { code: 500, success: false, msg: 'no' }, { code: 402, data: { message: 'x' } }, { data: { reject_dialog: 'text' } }, { data: { reject_dialog: ['a'] } }]) {
        assert.equal(promptFailure(answerOf(json)), null, JSON.stringify(json));
    }
    assert.equal(promptFailure(undefined), null);
    assert.equal(promptFailure({}), null);
});

test('a dialog in the answer body (at the body, in data, or in data.data) is shown with its title, content and buttons, and says that the continue request is never sent', () => {
    const dialog = { title: '确认继续？', content: '该操作有风险', operations: [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }, 'junk'] };
    for (const json of [{ code: 402, reject_dialog: dialog }, { code: 0, data: { code: 402, reject_dialog: dialog } }, { data: { data: { code: -22, reject_dialog: dialog } } }]) {
        const f = promptFailure(answerOf(json));
        assert.deepEqual(f.platformDialog.operations, [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }], JSON.stringify(json));
        assert.equal(f.platformDialog.title, '确认继续？');
        assert.equal(f.platformDialog.content, '该操作有风险');
        assert.match(f.detail, /^\[the platform asked for a confirmation: 确认继续？ — 该操作有风险; this tool never sends the continue request, and sent nothing again\]$/);
    }
    assert.equal(promptFailure(answerOf({ code: 402, reject_dialog: dialog })).platformDialog.code, 402);
    assert.equal(promptFailure(answerOf({ code: 0, data: { code: -22, reject_dialog: dialog } })).platformDialog.code, -22, 'a 0 falls through to the data\'s own code');
});

test('a dialog without a title or a content still says that the platform asked, and a very long text is cut', () => {
    const bare = promptFailure(answerOf({ reject_dialog: {} }));
    assert.equal(bare.detail, '[the platform asked for a confirmation; this tool never sends the continue request, and sent nothing again]');
    assert.deepEqual(bare.platformDialog, { code: null, title: null, content: null, operations: [] });
    const long = promptFailure(answerOf({ reject_dialog: { title: 'T'.repeat(1000), content: 'C'.repeat(1000) } }));
    assert.ok(long.platformDialog.title.length <= 401 && long.platformDialog.content.length <= 401);
});

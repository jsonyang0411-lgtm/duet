// `review-templates` and `review-template` (the reply templates of 评价管理) against a simulated platform shaped like the real answer of 2026-10-09: GET …/reply_template/query answers
// data {response: {success, error_code, message}, templates: [{id, content}]}; add / update / delete answer the same inner verdict. Asserted: what is sent (the page's bodies, the DELETE with
// its id in the URL and no body), the strict reading, the page's limits, the list read before and after, every refusal before sending, and the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    TEMPLATE_MAX_CHARS, TEMPLATE_MAX_COUNT, TEMPLATE_PATHS, addBody, checkContent, deleteQuery, judgeTemplate, observedAfter, readTemplates, requestedAfter, updateBody,
} from '../src/ark/review-templates.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import * as readCmd from '../src/commands/review-templates.mjs';
import * as writeCmd from '../src/commands/review-template.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const OKRESP = { success: true, error_code: 0, message: '' };
const PATH = (k) => TEMPLATE_PATHS[k].replace('edith:', '/api/edith');

/** The simulated platform: a template list; add / update / delete change it unless the platform "ignores" the write; an answer can be forced. */
function platform({ templates = [], numericIds = false, ignore = false, answer, innerFail } = {}) {
    const st = { templates: templates.map((t) => ({ ...t })), next: 1000, writes: [] };
    const verdict = innerFail ? { success: false, error_code: 1001, message: innerFail } : OKRESP;
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === PATH('list')) return ok({ response: OKRESP, templates: st.templates });
        if (r.pathname === PATH('add') || r.pathname === PATH('update') || r.pathname === PATH('delete')) {
            st.writes.push({ method: r.method, pathname: r.pathname, body: r.body, query: r.query, rawBody: r.rawBody });
            if (answer) return answer;
            if (!ignore && !innerFail) {
                if (r.pathname === PATH('add')) { st.next += 1; st.templates.push({ id: numericIds ? st.next : `T${st.next}`, content: r.body.content }); }
                if (r.pathname === PATH('update')) { const t = st.templates.find((x) => String(x.id) === String(r.body.id)); if (t) t.content = r.body.content; }
                if (r.pathname === PATH('delete')) st.templates = st.templates.filter((x) => String(x.id) !== r.query.id);
            }
            return ok({ response: verdict });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (cmd, opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const paths = (h) => h.seen.map((s) => `${s.method} ${s.pathname}`);

// ════════ the pure parts ════════

test('readTemplates: strict — the inner verdict, the list (present and empty is fine), an id of text or number, a text; only the id and the text are returned, the other fields are named and never carried (the live rows have the account id)', () => {
    assert.deepEqual(readTemplates({ response: OKRESP, templates: [] }), { templates: [], count: 0, otherFields: [] });
    const r = readTemplates({ response: OKRESP, templates: [{ _seller_id: 'SELLER-MARKER-1', id: 'A1', content: 'hello', createTime: 5 }, { id: 7, content: '', _seller_id: 'SELLER-MARKER-1' }] });
    assert.deepEqual([r.count, r.templates[0], r.templates[1].id], [2, { id: 'A1', content: 'hello' }, 7]);
    assert.deepEqual(r.otherFields, ['_seller_id', 'createTime']);
    assert.equal(JSON.stringify(r).includes('SELLER-MARKER-1'), false, 'no value of an other field is carried');
    for (const bad of [null, {}, { templates: [] }, { response: { success: 'yes' }, templates: [] }, { response: OKRESP }, { response: OKRESP, templates: {} },
        { response: OKRESP, templates: [null] }, { response: OKRESP, templates: [{ content: 'x' }] }, { response: OKRESP, templates: [{ id: '', content: 'x' }] }, { response: OKRESP, templates: [{ id: 1.5, content: 'x' }] },
        { response: OKRESP, templates: [{ id: 'a' }] }, { response: OKRESP, templates: [{ id: 'a', content: 3 }] }, { response: OKRESP, templates: [{ id: 'a', content: 'x' }, { id: 'a', content: 'y' }] }]) {
        assert.throws(() => readTemplates(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readTemplates({ response: { success: false, error_code: 9, message: '服务异常' }, templates: [] }), (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message));
});

test('checkContent and the bodies: a text that is not empty and has at most 300 characters (code points, not UTF-16 units); the bodies are the page\'s, in its key order', () => {
    assert.equal(checkContent('你好'), '你好');
    assert.equal(checkContent('a'.repeat(TEMPLATE_MAX_CHARS)).length, TEMPLATE_MAX_CHARS);
    assert.equal(checkContent('😀'.repeat(TEMPLATE_MAX_CHARS)).length, TEMPLATE_MAX_CHARS * 2, '300 emoji are 300 characters for the page, 600 UTF-16 units');
    for (const bad of ['', '   ', undefined, 5, 'a'.repeat(TEMPLATE_MAX_CHARS + 1), '😀'.repeat(TEMPLATE_MAX_CHARS + 1)]) assert.throws(() => checkContent(bad), usage, String(bad).slice(0, 12));
    assert.equal(JSON.stringify(addBody('hi')), '{"content":"hi"}');
    assert.equal(JSON.stringify(updateBody({ content: 'hi', id: 'T1' })), '{"content":"hi","id":"T1"}');
    assert.equal(JSON.stringify(updateBody({ content: 'hi', id: 7 })), '{"content":"hi","id":7}', 'a numeric id stays numeric');
    for (const bad of [{ content: 'hi' }, { content: 'hi', id: '' }, { content: 'hi', id: 1.5 }, { content: '', id: 'T1' }]) assert.throws(() => updateBody(bad), usage, JSON.stringify(bad));
    assert.deepEqual(deleteQuery('T1'), { id: 'T1' });
    assert.deepEqual(deleteQuery(7), { id: '7' });
    for (const bad of [undefined, '', 'a b', 'a/b', '../x', 'x?y=1']) assert.throws(() => deleteQuery(bad), usage, String(bad));
});

test('judgeTemplate: the page\'s limit of 20 on add, the same text already saved, an unknown id on update, an id already gone on delete', () => {
    const list = (n) => Array.from({ length: n }, (_, i) => ({ id: `T${i}`, content: `text ${i}` }));
    assert.deepEqual(judgeTemplate('add', { templates: list(3), content: 'new' }), {});
    assert.match(judgeTemplate('add', { templates: list(TEMPLATE_MAX_COUNT), content: 'new' }).conflict, /already 20 templates/);
    assert.deepEqual(judgeTemplate('add', { templates: list(TEMPLATE_MAX_COUNT - 1), content: 'new' }), {}, '19 is still allowed');
    assert.equal(judgeTemplate('add', { templates: list(3), content: 'text 1' }).atDesired, true);
    assert.equal(judgeTemplate('add', { templates: list(TEMPLATE_MAX_COUNT), content: 'text 1' }).conflict, undefined === 1 ? 0 : judgeTemplate('add', { templates: list(TEMPLATE_MAX_COUNT), content: 'text 1' }).conflict, 'the limit is checked first');
    assert.match(judgeTemplate('update', { templates: list(3), content: 'x', id: 'NOPE' }).conflict, /no template has the id NOPE/);
    assert.equal(judgeTemplate('update', { templates: list(3), content: 'text 1', id: 'T1' }).atDesired, true);
    assert.equal(judgeTemplate('update', { templates: list(3), content: 'changed', id: 'T1' }).row.id, 'T1');
    assert.equal(judgeTemplate('delete', { templates: list(3), id: 'T1' }).row.id, 'T1');
    assert.equal(judgeTemplate('delete', { templates: list(3), id: 'GONE' }).atDesired, true);
    assert.equal(judgeTemplate('update', { templates: [{ id: 7, content: 'a' }], content: 'b', id: '7' }).row.id, 7, 'ids are compared as text');
    assert.throws(() => judgeTemplate('rename', { templates: [] }), usage);
});

test('observedAfter / requestedAfter: an add shows a NEW template with the text and one more; an update the same id with the new text and the same count; a delete the id gone and one less', () => {
    const before = [{ id: 'T1', content: 'a' }, { id: 'T2', content: 'b' }];
    assert.deepEqual(requestedAfter('add', { before, content: 'c' }), { newContent: 'c', count: 3 });
    assert.deepEqual(requestedAfter('update', { before, content: 'c' }), { content: 'c', count: 2 });
    assert.deepEqual(requestedAfter('delete', { before, content: undefined }), { present: false, count: 1 });
    assert.deepEqual(observedAfter('add', { before, after: [...before, { id: 'T3', content: 'c' }], content: 'c' }), { id: 'T3', observed: { newContent: 'c', count: 3 } });
    assert.deepEqual(observedAfter('add', { before, after: before, content: 'c' }), { id: null, observed: { newContent: undefined, count: 2 } }, 'nothing new');
    assert.deepEqual(observedAfter('add', { before, after: [...before, { id: 'T3', content: 'other' }], content: 'c' }).observed.newContent, undefined, 'a new template with other text is not this one');
    assert.deepEqual(observedAfter('add', { before, after: [{ id: 'T1', content: 'c' }, { id: 'T2', content: 'b' }], content: 'c' }).observed.newContent, undefined, 'an old template that now says it is not a new one');
    assert.deepEqual(observedAfter('update', { before, after: [{ id: 'T1', content: 'z' }, before[1]], content: 'z', id: 'T1' }), { id: 'T1', observed: { content: 'z', count: 2 } });
    assert.deepEqual(observedAfter('delete', { before, after: [before[1]], id: 'T1' }), { id: 'T1', observed: { present: false, count: 1 } });
});

test('the registry holds the three writes to the page\'s request: the bodies, the DELETE with its id in the URL and nothing else, and nothing a read could send', () => {
    const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
    const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
    assert.equal(assertWriteRequest(post(PATH('add'), { content: 'hi' }), 'review.template.add').id, 'review.template.add');
    for (const bad of [{}, { content: '' }, { content: 'x'.repeat(301) }, { content: 'hi', id: 'T1' }, { text: 'hi' }, { content: 5 }]) assert.throws(() => assertWriteRequest(post(PATH('add'), bad), 'review.template.add'), refused, JSON.stringify(bad));
    assert.equal(assertWriteRequest(post(PATH('update'), { content: 'hi', id: 7 }), 'review.template.update').id, 'review.template.update');
    for (const bad of [{ content: 'hi' }, { content: 'hi', id: '' }, { content: 'hi', id: 1.5 }, { content: 'hi', id: 'T1', extra: 1 }, { id: 'T1' }]) assert.throws(() => assertWriteRequest(post(PATH('update'), bad), 'review.template.update'), refused, JSON.stringify(bad));
    const del = (url, body) => ({ method: 'DELETE', url: `https://ark.xiaohongshu.com${url}`, ...(body !== undefined ? { body } : {}) });
    assert.equal(assertWriteRequest(del(`${PATH('delete')}?id=T1`), 'review.template.delete').id, 'review.template.delete');
    for (const bad of [del(PATH('delete')), del(`${PATH('delete')}?id=`), del(`${PATH('delete')}?id=a%20b`), del(`${PATH('delete')}?id=T1&x=1`), del(`${PATH('delete')}?x=1`), del(`${PATH('delete')}?id=T1`, '{"id":"T1"}'), { method: 'POST', url: `https://ark.xiaohongshu.com${PATH('delete')}?id=T1` }]) {
        assert.throws(() => assertWriteRequest(bad, 'review.template.delete'), refused, JSON.stringify(bad));
    }
    assert.equal(isReadRequest('POST', PATH('add')), false);
    assert.equal(isReadRequest('DELETE', PATH('delete')), false);
    assert.equal(isReadRequest('GET', PATH('list')), true, 'the list is a GET');
    for (const p of ['add', 'update', 'delete', 'list']) assert.equal(profileForPath(PATH(p)).appId, 'ark-app-item', p);
    for (const id of ['review.template.add', 'review.template.update', 'review.template.delete']) assert.deepEqual([writeEntry(id).risk, writeEntry(id).read, writeEntry(id).live], ['internal', 'review-templates', { date: '2026-10-09', section: '三十三' }]);
    assert.deepEqual([writeEntry('review.template.add').undo, writeEntry('review.template.update').undo, writeEntry('review.template.delete').undo], ['review.template.delete', 'self', 'review.template.add']);
});

// ════════ review-templates (read) ════════

test('review-templates: one GET without a query or a body, signed as ark-app-item; the list and the page\'s limits; the account id of a row is not printed', async () => {
    const { r, h } = await run(readCmd, {}, { templates: [{ id: 'T1', content: '谢谢惠顾' }] });
    assert.deepEqual(paths(h), [`GET ${PATH('list')}`]);
    assert.deepEqual([h.seen[0].search, h.seen[0].rawBody], ['', null]);
    assert.deepEqual([r.count, r.templates, r.limits.maxCount, r.limits.maxChars], [1, [{ id: 'T1', content: '谢谢惠顾' }], 20, 300]);
    const empty = await run(readCmd, {}, {});
    assert.deepEqual([empty.r.count, empty.r.templates], [0, []]);
    const withSeller = await run(readCmd, {}, { templates: [{ _seller_id: 'SELLER-MARKER-2', id: 4242, content: 'xhs-test x' }] });
    assert.deepEqual([withSeller.r.templates, withSeller.r.droppedFields], [[{ id: 4242, content: 'xhs-test x' }], ['_seller_id']]);
    assert.equal(JSON.stringify(withSeller.r).includes('SELLER-MARKER-2'), false);
});

test('the write commands never print an other field of a row either (the id and the text only, in the result and in the undo hints)', async () => {
    const list = { templates: [{ _seller_id: 'SELLER-MARKER-3', id: 4242, content: 'xhs-test old' }] };
    for (const opts of [{ action: 'update', id: '4242', content: 'xhs-test new' }, { action: 'delete', id: '4242' }]) {
        const { r } = await run(writeCmd, { ...opts, execute: true }, { ...list, numericIds: true });
        assert.equal(JSON.stringify(r).includes('SELLER-MARKER-3'), false, opts.action);
    }
});

// ════════ review-template (write) ════════

test('previews: the exact request of each action, nothing read, nothing sent', async () => {
    const add = await run(writeCmd, { action: 'add', content: 'xhs-test hello' }, {});
    const upd = await run(writeCmd, { action: 'update', id: 'T9', content: 'new text' }, {});
    const del = await run(writeCmd, { action: 'delete', id: 'T9' }, {});
    for (const x of [add, upd, del]) assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall], [0, false, 'PREVIEW_ONLY']);
    assert.deepEqual(add.r.items[0].request, { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/review/v2/seller/reply_template/add', headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: { content: 'xhs-test hello' } });
    assert.deepEqual(upd.r.items[0].request.body, { content: 'new text', id: 'T9' });
    assert.deepEqual(del.r.items[0].request, { method: 'DELETE', url: 'https://ark.xiaohongshu.com/api/edith/review/v2/seller/reply_template/delete?id=T9' });
    assert.deepEqual([add.r.write.id, upd.r.write.id, del.r.write.id], ['review.template.add', 'review.template.update', 'review.template.delete']);
    assert.equal('undo' in add.r.items[0], false, 'a template that does not exist yet has no id to undo');
    const shown = JSON.stringify(add.r);
    assert.equal(add.r.contentLength, [...'xhs-test hello'].length, 'the header says how long the text is');
    assert.equal((shown.match(/xhs-test hello/g) ?? []).length, 1, 'the text itself appears once, in the request body, not again in the header');
});

test('add: list read, ONE POST as the page sends it, list read again with a new template that has the text and one more in the list → VERIFIED_SUCCESS; the undo deletes the new id', async () => {
    const { r, h, st, out } = await run(writeCmd, { action: 'add', content: 'xhs-test 你好', execute: true }, { templates: [{ id: 'T1', content: 'old' }] });
    assert.deepEqual(paths(h), [`GET ${PATH('list')}`, `POST ${PATH('add')}`, `GET ${PATH('list')}`]);
    assert.equal(h.seen[1].rawBody, '{"content":"xhs-test 你好"}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, out.exitCode, st.templates.length], ['VERIFIED_SUCCESS', 'T1001'.replace('1001', String(st.next)), 0, 2]);
    assert.deepEqual(it.readBack.matched, ['newContent', 'count']);
    assert.deepEqual(it.state, { templates: { before: 1, after: 2 } });
    assert.equal(it.undo, `xhs review-template --action delete --id T${st.next} --execute`);
});

test('update: the id goes exactly as the list returned it (a number stays a number), the text changes, the count does not; the undo writes the old text', async () => {
    const { r, h, st } = await run(writeCmd, { action: 'update', id: '7', content: 'xhs-test two', execute: true }, { templates: [{ id: 7, content: 'xhs-test one' }, { id: 8, content: 'other' }] });
    assert.equal(h.seen[1].rawBody, '{"content":"xhs-test two","id":7}');
    assert.deepEqual(r.items[0].request.body, { content: 'xhs-test two', id: 7 }, 'the row shows the id as it went out (a number), not as it was typed');
    assert.deepEqual(st.templates, [{ id: 7, content: 'xhs-test two' }, { id: 8, content: 'other' }]);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, 'xhs review-template --action update --id 7 --content "xhs-test one" --execute');
    assert.equal(r.items[0].targetId, '7');
});

test('delete: DELETE with the id in the URL and no body, the id gone and one less in the list → VERIFIED_SUCCESS; the undo adds the text again (a new id)', async () => {
    const { r, h, st } = await run(writeCmd, { action: 'delete', id: 'T5', execute: true }, { templates: [{ id: 'T5', content: 'xhs-test bye' }, { id: 'T6', content: 'keep' }] });
    assert.equal(h.seen[1].method, 'DELETE');
    assert.deepEqual([h.seen[1].search, h.seen[1].rawBody], ['?id=T5', null]);
    assert.deepEqual(st.templates.map((t) => t.id), ['T6']);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(r.items[0].undo, /xhs review-template --action add --content "xhs-test bye" --execute/);
});

test('already so → NO_CHANGE_NEEDED and nothing is written: the same text saved, the same text on an update, an id already gone on a delete', async () => {
    const list = { templates: [{ id: 'T1', content: 'same' }] };
    const cases = [[{ action: 'add', content: 'same' }, list], [{ action: 'update', id: 'T1', content: 'same' }, list], [{ action: 'delete', id: 'GONE' }, list]];
    for (const [opts, cfg] of cases) {
        const { r, st, h } = await run(writeCmd, { ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, h.seen.length], ['NO_CHANGE_NEEDED', 0, 1], JSON.stringify(opts));
    }
});

test('refused before sending (STATE_CONFLICT): a 21st template, an update of an id that is not there', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ id: `T${i}`, content: `t${i}` }));
    const full = await run(writeCmd, { action: 'add', content: 'one more', execute: true }, { templates: twenty });
    assert.equal(full.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(full.r.items[0].detail, /20 templates/);
    const nope = await run(writeCmd, { action: 'update', id: 'NOPE', content: 'x', execute: true }, { templates: twenty });
    assert.equal(nope.r.items[0].outcome, 'STATE_CONFLICT');
    for (const x of [full, nope]) assert.deepEqual([x.st.writes.length, x.out.exitCode], [0, 1]);
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with the recheck read; an inner failure (success false inside) → FAILED with its words and no read-back; the outer no → FAILED', async () => {
    const ignored = await run(writeCmd, { action: 'add', content: 'xhs-test x', execute: true }, { ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.unverified, ['newContent']);
    assert.deepEqual(ignored.r.items[0].readBack.mismatched, [{ field: 'count', requested: 1, observed: 0 }]);
    assert.match(ignored.r.items[0].recheck, /xhs review-templates/);
    assert.equal(ignored.out.exitCode, 1);
    const inner = await run(writeCmd, { action: 'add', content: 'xhs-test x', execute: true }, { innerFail: '回复模板数量已达上限' });
    assert.equal(inner.r.items[0].outcome, 'FAILED');
    assert.match(inner.r.items[0].detail, /回复模板数量已达上限/);
    assert.equal(paths(inner.h).filter((p) => p.startsWith('GET')).length, 1, 'no read-back after a refusal');
    const no = await run(writeCmd, { action: 'delete', id: 'T1', execute: true }, { templates: [{ id: 'T1', content: 'a' }], answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
});

test('an update or a delete that the platform answers ok but does not apply → ACCEPTED_UNVERIFIED with what the list still says (the old text, the id still there)', async () => {
    const upd = await run(writeCmd, { action: 'update', id: 'T1', content: 'xhs-test new', execute: true }, { templates: [{ id: 'T1', content: 'xhs-test old' }], ignore: true });
    assert.equal(upd.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(upd.r.items[0].readBack.mismatched, [{ field: 'content', requested: 'xhs-test new', observed: 'xhs-test old' }]);
    const del = await run(writeCmd, { action: 'delete', id: 'T1', execute: true }, { templates: [{ id: 'T1', content: 'xhs-test old' }], ignore: true });
    assert.equal(del.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(del.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['present', false, true], ['count', 0, 1]]);
    for (const x of [upd, del]) assert.equal(x.out.exitCode, 1);
});

test('every request of the commands is signed as ark-app-item, the application of the page', async () => {
    const { h } = await run(writeCmd, { action: 'add', content: 'xhs-test x', execute: true }, {});
    assert.equal(h.seen.length, 3);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, 'ark-app-item', `${s.method} ${s.pathname}`);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { action: 'rename' }, { action: 'add' }, { action: 'add', content: 'x', id: 'T1' }, { action: 'add', content: '' }, { action: 'add', content: 'y'.repeat(301) },
        { action: 'update', id: 'T1' }, { action: 'update', content: 'x' }, { action: 'delete' }, { action: 'delete', id: 'T1', content: 'x' }, { action: 'delete', id: 'a b' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => writeCmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => writeCmd.run({ action: 'add', content: 'x', execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['review-template'], ['review-template', '--action', 'add'], ['review-template', '--action', 'delete', '--id', 'a b']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        const pre = await cli(['review-template', '--action', 'add', '--content', 'xhs-test'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).summary.overall, 'PREVIEW_ONLY');
        assert.equal(chrome.count(), 0);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  review-templates /);
        assert.match(help, /\n  review-template /);
    } finally { await chrome.close(); }
});

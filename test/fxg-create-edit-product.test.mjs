import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as productEdit from '../src/commands/fxg/create-edit-product.mjs';
import { buildEdit, readEditRequest } from '../src/commands/fxg/create-edit-product.mjs';
import { CHECK_STATUS, parseSchema } from '../src/commands/fxg/create-schema.mjs';
import { readCreateSpec } from '../src/commands/fxg/create-spec.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    ACTIONS, GLOBAL, OTHER_SHOP, SALT, SHOP, SIGN_KEY, SOURCE, SOURCE_B, answered, createPlatform, formModel, runCli, schemaBody, sourceValues,
} from './fxg-create-helpers.mjs';

// fxg product-edit: the create command's twin for a product that exists — editWithSchema, the page's own submit for the edit URL. The whole matrix of
// test/write-reference.test.mjs for one UPDATE command (compare-and-set, conflict, restore included), through the real dispatch over a stateful fake platform that
// answers only in the shapes the page's code shows and checks the request_extra signature by decoding it independently. Grade B: nothing here was seen on the wire.

const COMMANDS = { fxg: { 'product-edit': productEdit } };
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const SCHEMA = 'POST /product/tproduct/getSchema';
const WRITE = 'POST /product/tproduct/editWithSchema';
const NEW_TITLE = '测试新标题：一二三四五六七八九十十一';
const OLD_TITLE = sourceValues().title;
const fresh = (over = {}) => ({ sources: new Map([[SOURCE, sourceValues()], [SOURCE_B, sourceValues({ title: '测试另一个商品的标题甲乙丙丁戊己庚辛', freight_id: '7000002' })]]), ...over });
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const tmpFile = (name, content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-edit-')), name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};
const go = async (argv, state = fresh(), { env } = {}) => {
    const p = createPlatform(state);
    const r = await runCli(['fxg', 'product-edit', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|${OTHER_SHOP}|FAKE-|${SIGN_KEY}":"[A-Za-z0-9+/=]{20,}`));
const signature = (rounds = 3) => {
    let text = `${SHOP}${SALT}`;
    for (let i = 0; i < rounds; i += 1) text = Buffer.from(text, 'latin1').toString('base64');
    return `${text.slice(0, 5)}${rounds}${text.slice(5)}`;
};
const canon = (o) => JSON.stringify(o);
const EDIT = ['--product-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`];

test('a preview reads the shop and the product\'s form and writes nothing: current and requested values side by side, the exact body in edit.requestBody, the way back only as what it WOULD be', async () => {
    const { r, p, state } = await go(EDIT);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA]);
    assert.deepEqual(state.edits, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).outcome], ['product_id', SOURCE, 'PREVIEW']);
    assert.equal(item(r).currentValue, canon({ title: OLD_TITLE }));
    assert.equal(item(r).desiredValue, canon({ title: NEW_TITLE }));
    assert.match(item(r).detail, /save a draft version of this product with 1 value\(s\) changed: the form has 10 nodes/);
    assert.deepEqual(res.edit.changes, [{ path: 'title', from: OLD_TITLE, fromAbsent: false, to: NEW_TITLE, valueKind: 'text(18)', unchanged: false }]);
    assert.equal(res.request.path, '/product/tproduct/editWithSchema');
    assert.deepEqual(res.request.query, { check_status: '1', appid: '1', _bid: 'ffa_goods' });
    // the shared request field carries an outline (it masks every run of six or more digits); the exact body is edit.requestBody
    assert.equal(res.request.body.outline, true);
    assert.equal(res.request.body.exactBodyIn, 'edit.requestBody');
    assert.deepEqual(res.request.body.keys.slice(0, 3), ['product_id', 'schema', 'category_id']);
    const exact = res.edit.requestBody;
    assert.deepEqual(Object.keys(exact).slice(0, 3), ['product_id', 'schema', 'category_id']);
    assert.equal(exact.product_id, SOURCE, 'the product\'s id is shown as it is');
    assert.equal(exact.schema.model.title.value, NEW_TITLE);
    assert.equal(exact.schema.model.freight_id.value, sourceValues().freight_id, 'a form value is shown, not masked');
    assert.equal('request_extra' in exact, false, 'no request_extra unless --with-request-extra is given');
    assert.match(exact.context.feature.session_publish_id, /^<shop id>1790000000000\d{2}$/);
    assert.deepEqual(exact.session, { token: `<text: ${'session-token-made-up'.length} chars>` });
    // the way back: nothing was written, so there is no spec to run — only what it would be if the edit were applied
    assert.equal(res.undo.spec, null);
    assert.deepEqual(res.undo.ifApplied, { source: { product: SOURCE }, mode: 'draft', set: { title: OLD_TITLE }, from: { title: NEW_TITLE } });
    assert.deepEqual(res.undo.cannotRestore, []);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.match(r.err, /warning: the request goes without the page's request_extra field/);
    assert.ok(res.edit.differences.some((d) => /getExtraParams\(\)/.test(d) && /this body has none/.test(d)), res.edit.differences.join('\n'));
    noSecrets(r);
});

/** The body the page code builds for the fixture product's form with the title set, written out by hand — not by the command's own builder. */
const expectedBody = ({ publishId, checkStatus = 1, extra = null, title = NEW_TITLE }) => {
    const source = sourceValues();
    const context = { category_id: '77001', operation_type: 'normal', model_type: 'normal', feature: { session_publish_id: publishId }, product_id: SOURCE };
    return {
        product_id: SOURCE,
        schema: {
            model: {
                goods_category: { value: source.goods_category }, title: { value: title }, pic: { value: source.pic }, sku_detail: { value: source.sku_detail.map(({ internal, ...row }) => row) },
                freight_id: { value: source.freight_id }, brand_id: { value: null }, description: { value: source.description }, session: { value: { token: 'session-token-made-up' } },
                product_id: { value: SOURCE },
            },
            context: { ...context, gray_components: ['gray-a'] },
        },
        category_id: '77001', context, pass_through_extra: {}, ...(extra === null ? {} : { request_extra: extra }), check_status: checkStatus, session: { token: 'session-token-made-up' }, appid: 1, _bid: 'ffa_goods',
    };
};

test('request fidelity: the edit request is, literally, the create body with product_id in front — URL, headers, JSON body — and the reads ask the edit context with one publish id; no request_extra unless asked for', async () => {
    const { r, p, state } = await go([...EDIT, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.edits.length, 1);
    const sent = p.requests.find((x) => new URL(x.url).pathname === '/product/tproduct/editWithSchema');
    assert.equal(sent.method, 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/editWithSchema?check_status=1&appid=1&_bid=ffa_goods');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    const body = JSON.parse(sent.body);
    const publishId = state.schemaGets[0].feature.session_publish_id;
    assert.match(publishId, new RegExp(`^${SHOP}1790000000000\\d{2}$`));
    assert.deepEqual(body, expectedBody({ publishId }));
    assert.deepEqual(Object.keys(body).slice(0, 3), ['product_id', 'schema', 'category_id']);
    // the reads: the plan's, the one right before the send, the read-back — all the edit context with the SAME publish id
    assert.deepEqual(state.schemaGets, Array(3).fill({ product_id: SOURCE, feature: { session_publish_id: publishId } }));
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(added in body, false, added);
    assert.equal(r.json().request.body.bytes, Buffer.byteLength(sent.body));
    noSecrets(r);
    // with --with-request-extra the page's field is in the body, after pass_through_extra, like the page's own
    const signed = await go([...EDIT, '--with-request-extra', '--execute']);
    const signedBody = JSON.parse(signed.p.requests.find((x) => new URL(x.url).pathname === '/product/tproduct/editWithSchema').body);
    assert.deepEqual(signedBody, expectedBody({ publishId: signed.state.schemaGets[0].feature.session_publish_id, extra: { [SIGN_KEY]: signature(3) } }));
    assert.deepEqual(Object.keys(signedBody).slice(0, 7), ['product_id', 'schema', 'category_id', 'context', 'pass_through_extra', 'request_extra', 'check_status']);
    assert.deepEqual(signed.r.json().edit.requestBody.request_extra, { [SIGN_KEY]: '<signature: 61 chars>' });
    assert.equal(signed.r.json().edit.withRequestExtra, true);
    assert.deepEqual(signed.r.json().edit.signature, { key: SIGN_KEY, rounds: 3, degraded: false });
    noSecrets(signed.r);
});

test('a real write: identity, shop, form, ONE edit, the same form read back — VERIFIED_SUCCESS; the restore is the previous values, and the undo spec puts them back through the same command', async () => {
    const { r, p, state } = await go([...EDIT, '--execute', '--expect-shop-id', SHOP]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, IDENTITY, SCHEMA, SCHEMA, WRITE, SCHEMA], 'identity, the shop, the plan\'s read, the read right before the send, the write, the read-back');
    assert.equal(state.sources.get(SOURCE).title, NEW_TITLE);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, canon({ title: NEW_TITLE }));
    assert.deepEqual(res.restore, [{ targetId: SOURCE, to: canon({ title: OLD_TITLE }), from: canon({ title: NEW_TITLE }) }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 6);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'request', 'write', 'request']);
    assert.equal(res.undo.ifApplied, undefined, 'a run has a spec, not a "would be"');
    assert.deepEqual(res.undo.spec, { source: { product: SOURCE }, mode: 'draft', set: { title: OLD_TITLE }, from: { title: NEW_TITLE } });
    assert.deepEqual(res.edit.readBack, { confirmed: true, named: 'both', weak: false });
    // the undo spec is a spec this command reads, and running it puts the old title back
    const undo = tmpFile('undo.json', res.undo.spec);
    assert.deepEqual(readCreateSpec(undo, { sourceKinds: ['product'], allowFrom: true }).froms.map((f) => f.value), [NEW_TITLE]);
    const back = await go(['--spec', undo, '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.equal(state.sources.get(SOURCE).title, OLD_TITLE, 'restored');
    assert.equal(item(back.r).outcome, 'VERIFIED_SUCCESS');
    // and the guard of the undo holds: if the title changed meanwhile it is not overwritten
    state.sources.get(SOURCE).title = '测试被别人改过的标题一二三四五六七八九十';
    const stale = await go(['--spec', undo, '--execute'], state);
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.equal(state.sources.get(SOURCE).title, '测试被别人改过的标题一二三四五六七八九十');
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const { r, p, state } = await go([...EDIT, '--execute', '--expect-shop-id', SHOP], fresh({ shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.edits, []);
    const plain = await go([...EDIT, '--execute']);
    assert.equal(plain.r.code, 0, plain.r.err);
    assert.match(plain.r.err, /no identity check was requested for this write/);
});

test('values that already read as requested are NO_CHANGE_NEEDED: nothing is sent, no token step, exit 0', async () => {
    const { r, p, state } = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', `title="${OLD_TITLE}"`, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA]);
    assert.deepEqual(state.edits, []);
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.equal(r.json().edit.changes[0].unchanged, true);
    // a value in another key order is the same value
    const same = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'goods_category={"category_leaf_id":77001,"fourth_cname":"","third_cname":"测试三级类目","second_cname":"测试二级类目","first_cname":"测试一级类目","fourth_cid":0,"third_cid":77001,"second_cid":100,"first_cid":10}', '--execute']);
    assert.equal(item(same.r).outcome, 'FAILED', 'goods_category is disabled in the form: asking to set it is refused even when the value is the same — a no-op does not hide it');
    assert.match(item(same.r).detail, /shows node "goods_category" disabled/);
});

test('a place that carries no value at all is ABSENT, which is not null: setting null there is a change (with a warning), setting a value shows (absent) as the current one, and the undo cannot put "nothing" back', async () => {
    const noted = () => fresh({ model: (values) => ({ ...formModel(values), extra_note: { label: '备注' } }) });
    // null where there is no value: a change, warned about — a re-read that shows no value cannot confirm it
    const same = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'extra_note=null'], noted());
    assert.equal(same.r.code, 0, same.r.err);
    assert.equal(item(same.r).outcome, 'PREVIEW');
    assert.equal(item(same.r).currentValue, '{"extra_note":(absent)}');
    assert.equal(item(same.r).desiredValue, '{"extra_note":null}');
    assert.match(same.r.json().edit.warnings.join('\n'), /extra_note: the served form holds no value there \(absent is not null\)/);
    assert.deepEqual(same.r.json().edit.changes, [{ path: 'extra_note', from: null, fromAbsent: true, to: null, valueKind: 'null', unchanged: false }]);
    const run = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'extra_note=null', '--execute'], noted());
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).outcome, 'ACCEPTED_UNVERIFIED', 'it was sent, and the re-read shows no value where null was asked for');
    assert.equal(run.state.edits.length, 1);
    // a value where there was none: (absent) is the current one, and the undo says it cannot be restored
    const set = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'extra_note="测试备注"'], noted());
    assert.equal(set.r.code, 0, set.r.err);
    assert.equal(item(set.r).currentValue, '{"extra_note":(absent)}');
    assert.equal(item(set.r).desiredValue, '{"extra_note":"测试备注"}');
    assert.deepEqual(set.r.json().edit.changes[0], { path: 'extra_note', from: null, fromAbsent: true, to: '测试备注', valueKind: 'text(4)', unchanged: false });
    assert.equal(set.r.json().undo.ifApplied, null, 'nothing to put back: the previous state was "no value"');
    assert.deepEqual(set.r.json().undo.cannotRestore.map((c) => c.path), ['extra_note']);
    assert.doesNotMatch(set.r.json().edit.warnings.join('\n'), /absent is not null/);
    // null where the form holds null is a no-op; null where it holds another value is a change without that warning
    const known = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'brand_id=null', '--execute'], noted());
    assert.equal(item(known.r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(known.r.json().edit.changes[0].unchanged, true);
    assert.deepEqual(known.state.edits, []);
    const clear = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'description=null']);
    assert.equal(item(clear.r).outcome, 'PREVIEW');
    assert.doesNotMatch(clear.r.json().edit.warnings.join('\n'), /absent is not null/);
    // a member the row does not have
    const member = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'sku_detail[0].note=null']);
    assert.match(member.r.json().edit.warnings.join('\n'), /sku_detail\[0\]\.note: the served form holds no value there/);
});

test('the approved current values are a guard: they must hold now (STATE_CONFLICT, nothing sent, a preview says so and exits 0) and again just before the send', async () => {
    const good = await go([...EDIT, '--from', `title="${OLD_TITLE}"`, '--execute']);
    assert.equal(good.r.code, 0, good.r.err);
    assert.equal(item(good.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(paths(good.p).filter((x) => x === SCHEMA).length, 3, 'the plan\'s read, the re-read before the send, the read-back');
    const stale = await go([...EDIT, '--from', 'title="测试并非当前的标题一二三四五六七八九十"', '--execute']);
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /the approved baseline was .*, but this target currently reads/);
    assert.deepEqual(stale.state.edits, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const preview = await go([...EDIT, '--from', 'title="测试并非当前的标题一二三四五六七八九十"']);
    assert.equal(preview.r.code, 0);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    // the form changes between the plan's read and the send: the re-read catches it
    const moving = fresh({ onRead: null });
    let reads = 0;
    moving.schemaAnswer = (url, context) => {
        reads += 1;
        if (reads === 2) moving.sources.get(SOURCE).title = '测试中途被改的标题甲乙丙丁戊己庚辛壬癸';
        const values = moving.sources.get(context.product_id);
        return answered(url.href, { ...schemaBody(values), data: { ...schemaBody(values).data, context: { product_id: context.product_id, category_id: '77001' } } });
    };
    const drift = await go([...EDIT, '--from', `title="${OLD_TITLE}"`, '--execute'], moving);
    assert.equal(drift.r.code, 1);
    assert.equal(item(drift.r).outcome, 'STATE_CONFLICT');
    assert.match(item(drift.r).detail, /state changed after approval/);
    assert.deepEqual(drift.state.edits, []);
});

/** A platform whose form of the product changes at the Nth read of it (1 = the run\'s first): `change(values)` edits the stored values just before that answer. */
const changingAt = (n, change, over = {}) => {
    const state = fresh(over);
    let reads = 0;
    state.schemaAnswer = (url, context) => {
        reads += 1;
        if (reads === n) change(state.sources.get(context.product_id));
        const values = state.sources.get(context.product_id);
        return answered(url.href, {
            code: 0, msg: 'success',
            data: {
                model: { ...formModel(values), product_id: { label: '商品ID', value: context.product_id } }, actions: ACTIONS, global: GLOBAL,
                context: { category_id: '77001', operation_type: 'normal', model_type: 'normal', feature: context.feature, gray_components: ['gray-a'], product_id: context.product_id },
            },
        });
    };
    return state;
};

test('an edit submits the WHOLE form: a node somebody else changed between this run\'s read and its send is not overwritten — the form is read again right before the send, and nothing is sent when anything moved', async () => {
    // (the plan's read is the first, the read right before the send the second)
    for (const [label, change, pattern] of [
        ['another node (the freight template)', (v) => { v.freight_id = '7999999'; }, /the form of the product changed since this run read it \(node:freight_id\): the edit submits the whole form, so sending it would overwrite that change; nothing was sent/],
        ['another node, in part (the second sku row)', (v) => { v.sku_detail[1].stock = 77; }, /\(node:sku_detail\)/],
        ['a node the platform recalculates (an action target)', (v) => { v.description = '测试描述被别人改了'; }, /\(node:description\)/],
        ['a node that is gone', (v) => { delete v.freight_id; }, /\(node:freight_id\)/],
    ]) {
        for (const guard of [[], ['--from', `title="${OLD_TITLE}"`]]) {
            const moving = changingAt(2, change);
            const { r, p } = await go([...EDIT, ...guard, '--execute'], moving);
            const what = `${label}${guard.length ? ' (with --from)' : ''}`;
            assert.equal(r.code, 1, what);
            assert.equal(item(r).outcome, 'STATE_CONFLICT', what);
            assert.match(item(r).detail, pattern, what);
            assert.deepEqual(moving.edits, [], `${what}: nothing was sent`);
            assert.equal(paths(p).includes(WRITE), false, what);
            assert.equal(r.json().platformWrites, 0, what);
            assert.equal(r.json().undo.spec, null, `${what}: nothing was written, so there is no way back to offer`);
            assert.doesNotMatch(r.out + r.err, /7999999|测试描述被别人改了/, `${what}: no value is printed`);
        }
    }
    // the values you are changing moved: that is a conflict as well, with or without --from
    const title = changingAt(2, (v) => { v.title = '测试中途被别人改的标题甲乙丙丁戊己庚辛壬癸'; });
    const t = await go([...EDIT, '--execute'], title);
    assert.equal(item(t.r).outcome, 'STATE_CONFLICT');
    assert.match(item(t.r).detail, /the values you are changing read differently now than when this run read the form/);
    assert.deepEqual(title.edits, []);
    // nothing moved: it goes out (the same read serves the approved-value guard and the pre-send check: three reads, not four)
    const calm = await go([...EDIT, '--from', `title="${OLD_TITLE}"`, '--execute']);
    assert.equal(calm.r.code, 0, calm.r.err);
    assert.equal(paths(calm.p).filter((x) => x === SCHEMA).length, 3);
    // a form that changes only after the send is the read-back's business, not the check's
    const later = changingAt(3, (v) => { v.freight_id = '7999999'; });
    const l = await go([...EDIT, '--execute'], later);
    assert.equal(later.edits.length, 1);
    assert.notEqual(item(l.r).outcome, 'VERIFIED_SUCCESS');
});

test('the pre-send check reads the change as the run does: a member you ADD exists only after it is put in, so it is no conflict; a form that no longer accepts the change is one', async () => {
    const add = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'sku_detail[0].note="备注"', '--execute']);
    assert.equal(add.r.code, 0, add.r.err);
    assert.equal(item(add.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(add.state.sources.get(SOURCE).sku_detail[0].note, '备注');
    // the node the change goes into became hidden / disabled after the plan was made
    const hidden = fresh();
    let reads = 0;
    hidden.schemaAnswer = (url, context) => {
        reads += 1;
        const values = hidden.sources.get(context.product_id);
        const model = { ...formModel(values), product_id: { label: '商品ID', value: context.product_id } };
        if (reads >= 2) model.title = { ...model.title, disabled: true };
        return answered(url.href, { code: 0, msg: 'success', data: { model, actions: [], global: GLOBAL, context: { category_id: '77001', product_id: context.product_id } } });
    };
    const { r } = await go([...EDIT, '--execute'], hidden);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the form as it reads now no longer accepts the change \("title": the platform shows node "title" disabled in this form\); nothing was sent/);
    assert.deepEqual(hidden.edits, []);
});

test('undo.spec is offered only where a write may have changed the form: never after a preview, a block, a refusal, a conflict or a request that did not leave — and after a lost answer, an unconfirmed or a verified write', async () => {
    const spec = { source: { product: SOURCE }, mode: 'draft', set: { title: OLD_TITLE }, from: { title: NEW_TITLE } };
    const cases = [
        ['a preview', EDIT, fresh(), null, spec],
        ['a blocked edit', ['--product-id', SOURCE, '--mode', 'draft', '--set', 'nope=1', '--execute'], fresh(), null, undefined],
        ['the platform refused', [...EDIT, '--execute'], fresh({ mode: 'refuse' }), null, undefined],
        ['a state conflict (--from)', [...EDIT, '--from', 'title="测试并非当前的标题一二三四五六七八九十"', '--execute'], fresh(), null, undefined],
        ['the anti-forgery token step stopped it', [...EDIT, '--execute'], fresh({ mode: 'token-wall' }), null, undefined],
        ['the request was never started', [...EDIT, '--execute'], fresh({ mode: 'not-started' }), null, undefined],
        ['a verified write', [...EDIT, '--execute'], fresh(), spec, undefined],
        ['the answer was lost after it applied', [...EDIT, '--execute'], fresh({ mode: 'lost' }), spec, undefined],
        ['accepted and not applied', [...EDIT, '--execute'], fresh({ mode: 'ignored' }), spec, undefined],
        ['a wall in the answer', [...EDIT, '--execute'], fresh({ mode: 'wall' }), spec, undefined],
    ];
    for (const [label, argv, state, expectSpec, expectIfApplied] of cases) {
        const { r } = await go(argv, state);
        assert.deepEqual(r.json().undo.spec, expectSpec, label);
        assert.deepEqual(r.json().undo.ifApplied, expectIfApplied, label);
        assert.equal(r.json().undo.spec !== null, r.json().restore.length > 0, `${label}: the spec is there exactly when the run keeps a way back`);
    }
});

test('how the re-read names the product is reported: both the answer\'s context and the form\'s node, the node alone, or the context alone — which is weak evidence and says so', async () => {
    const both = await go([...EDIT, '--execute']);
    assert.deepEqual(both.r.json().edit.readBack, { confirmed: true, named: 'both', weak: false });
    const node = await go([...EDIT, '--execute'], fresh({ noContextEcho: true }));
    assert.deepEqual(node.r.json().edit.readBack, { confirmed: true, named: 'node', weak: false });
    const context = await go([...EDIT, '--execute'], fresh({ noProductNode: true }));
    assert.equal(context.r.code, 0, context.r.err);
    assert.equal(item(context.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(context.r.json().edit.readBack, { confirmed: true, named: 'context', weak: true });
    assert.match(context.r.err, /note: the re-read form names the product only through the answer's own context/);
    const none = await go([...EDIT, '--execute'], fresh({ noEcho: true }));
    assert.deepEqual(none.r.json().edit.readBack, { confirmed: false, named: null, weak: false });
    assert.equal(item(none.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual((await go(EDIT)).r.json().edit.readBack, { confirmed: null, named: null, weak: null }, 'a preview reads nothing back');
});

test('the agreement file carries the edit: --agreement, and --spec under its earlier name; a "from" in it is the approved-value guard', async () => {
    const agreement = { source: { product: SOURCE }, mode: 'draft', set: { title: NEW_TITLE }, from: { title: OLD_TITLE }, note: '测试用' };
    const a = await go(['--agreement', tmpFile('a.json', agreement), '--execute']);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.r.json().edit.note, '测试用');
    const b = await go(['--spec', tmpFile('b.json', agreement), '--execute']);
    assert.equal(b.r.code, 0, b.r.err);
    const stale = await go(['--agreement', tmpFile('c.json', { ...agreement, from: { title: '测试并非当前的标题一二三四五六七八九十' } }), '--execute']);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.deepEqual(stale.state.edits, []);
});

test('what cannot be changed blocks the edit, in a preview and a run: an unknown node, a hidden one, a disabled one, a broken rule on a node you changed, a required node left empty', async () => {
    const cases = [
        [['--set', 'nope=1'], /the form has no node "nope"/],
        [['--set', 'hidden_field="x"'], /hides node "hidden_field"/],
        [['--set', 'goods_category={"category_leaf_id":1}'], /shows node "goods_category" disabled/],
        [['--set', `title="${'测'.repeat(31)}"`], /rule max_length — 标题最长30个汉字/],
        [['--set', 'pic=[]'], /pic \(商品主图\): required, but it is empty/],
    ];
    for (const [extra, pattern] of cases) {
        const { r, state } = await go(['--product-id', SOURCE, '--mode', 'draft', ...extra, '--execute']);
        assert.equal(r.code, 1, extra.join(' '));
        assert.equal(item(r).outcome, 'FAILED', extra.join(' '));
        assert.equal(item(r).notSent, true);
        assert.match(item(r).detail, pattern, extra.join(' '));
        assert.deepEqual(state.edits, [], extra.join(' '));
        const preview = await go(['--product-id', SOURCE, '--mode', 'draft', ...extra]);
        assert.equal(preview.r.code, 0, `${extra.join(' ')}: a preview does not fail`);
        assert.equal(item(preview.r).blocked, true);
    }
});

test('the platform refuses: FAILED with its own words (a shop id masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go([...EDIT, '--execute'], fresh({ mode: 'refuse' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 标题含违禁词 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(state.sources.get(SOURCE).title, OLD_TITLE);
    noSecrets(r);
});

test('the answer is lost after the platform applied the edit: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent; lost before it applied stays INDETERMINATE', async () => {
    const { r, p, state } = await go([...EDIT, '--execute'], fresh({ mode: 'lost' }));
    assert.equal(state.sources.get(SOURCE).title, NEW_TITLE);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().restore.length, 1, 'the way back is kept');
    const unapplied = await go([...EDIT, '--execute'], fresh({ mode: 'lost-unapplied' }));
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.match(item(unapplied.r).detail, /a later read still shows the previous value/);
});

test('an empty 200 is not an answer: INDETERMINATE → read back → observed; accepted but not applied is ACCEPTED_UNVERIFIED (the form still shows the old value)', async () => {
    const empty = await go([...EDIT, '--execute'], fresh({ mode: 'empty' }));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go([...EDIT, '--execute'], fresh({ mode: 'ignored' }));
    assert.equal(ignored.r.code, 1);
    assert.equal(item(ignored.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored.r).detail, /a later read still shows the previous value/);
});

test('the stored value differs from the requested one: ACCEPTED_UNVERIFIED showing what was read — never a success', async () => {
    const { r } = await go([...EDIT, '--execute'], fresh({ mode: 'title-changed' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows .*（平台改写）.*neither the previous value/);
    assert.equal(item(r).observedValue, canon({ title: `${NEW_TITLE}（平台改写）` }));
    const typed = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', 'freight_id=7000009', '--execute'], fresh({ mode: 'numbers-as-text' }));
    assert.equal(item(typed.r).outcome, 'ACCEPTED_UNVERIFIED', 'the platform stored text where a number was sent');
});

test('the answer may name no product (the edit answer\'s shape is open) — the read-back decides; one that names ANOTHER product is an anomaly; the re-read must be this product\'s form', async () => {
    const none = await go([...EDIT, '--execute'], fresh({ mode: 'no-id' }));
    assert.equal(none.r.code, 0, none.r.err);
    assert.equal(item(none.r).outcome, 'VERIFIED_SUCCESS');
    for (const mode of ['other-id', 'huge-id']) {
        const { r } = await go([...EDIT, '--execute'], fresh({ mode }));
        assert.equal(r.code, 1, mode);
        assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    const other = await go([...EDIT, '--execute'], fresh({ mode: 'other-product-readback' }));
    assert.equal(other.r.code, 1);
    assert.equal(item(other.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(other.r).detail, /^accepted by the platform; not yet re-read — verification read failed: \[SCHEMA_MISMATCH\].*another product/);
    const noEcho = await go([...EDIT, '--execute'], fresh({ noEcho: true }));
    assert.equal(item(noEcho.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noEcho.r).detail, /the re-read does not confirm it is this product's form/);
});

test('a wall in the answer: INDETERMINATE, no read-back, exit 76; a verification challenge is a wall; a login that is gone is 77; a server error is INDETERMINATE', async () => {
    const wall = await go([...EDIT, '--execute'], fresh({ mode: 'wall' }));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const verify = await go([...EDIT, '--execute'], fresh({ mode: 'verify' }));
    assert.equal(verify.r.code, 76);
    assert.equal(verify.state.edits.length, 1, 'never sent again with the verification id');
    const login = await go([...EDIT, '--execute'], fresh({ mode: 'login' }));
    assert.equal(login.r.code, 77);
    const server = await go([...EDIT, '--execute'], fresh({ mode: 'server-error' }));
    assert.equal(server.r.code, 1);
    assert.equal(item(server.r).outcome, 'INDETERMINATE');
});

test('the anti-forgery token step stops the edit: it was NOT sent (FAILED, notSent, no write counted), at a login page (77), at a wall (76), or before it started', async () => {
    const login = await go([...EDIT, '--execute'], fresh({ mode: 'token-login' }));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    const wall = await go([...EDIT, '--execute'], fresh({ mode: 'token-wall' }));
    assert.equal(wall.r.code, 76);
    const before = await go([...EDIT, '--execute'], fresh({ mode: 'not-started' }));
    assert.equal(before.r.code, 1);
    assert.equal(item(before.r).notSent, true);
    assert.deepEqual(before.state.edited, [], 'the fake saw the request the transport says it never started, and applied nothing');
});

test('request_extra is the page\'s and only sent when asked for: a platform that requires it refuses a request without it in its words, accepts the right one and refuses a wrong one; a form with no usable edit_sign_info blocks only when it is asked for', async () => {
    const plain = await go([...EDIT, '--execute'], fresh({ requireSignature: false }));
    assert.equal(plain.r.code, 0, plain.r.err);
    assert.equal('request_extra' in plain.state.edits[0].body, false);
    assert.equal(plain.r.json().edit.withRequestExtra, false);
    const refused = await go([...EDIT, '--execute'], fresh({ requireSignature: true }));
    assert.equal(refused.r.code, 1);
    assert.equal(item(refused.r).outcome, 'FAILED');
    assert.match(item(refused.r).detail, /code 40010 — 请求校验失败/);
    assert.equal(refused.state.sources.get(SOURCE).title, OLD_TITLE);
    assert.equal(refused.state.edits.length, 1, 'never retried');
    const signed = await go([...EDIT, '--with-request-extra', '--execute'], fresh({ requireSignature: true }));
    assert.equal(signed.r.code, 0, signed.r.err);
    assert.equal(item(signed.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(signed.state.edits[0].body.request_extra[SIGN_KEY], signature(3));
    const wrong = await go([...EDIT, '--with-request-extra', '--execute'], fresh({ mode: 'signature-wrong', requireSignature: true }));
    assert.match(item(wrong.r).detail, /code 40010 — 请求校验失败/);
    const broken = await go([...EDIT, '--with-request-extra', '--execute'], fresh({ global: { edit_sign_info: { p_id: SALT } } }));
    assert.match(item(broken.r).detail, /request_extra cannot be made: edit_sign_info.p_key is missing/);
    assert.deepEqual(broken.state.edits, []);
    const unaffected = await go([...EDIT, '--execute'], fresh({ global: { edit_sign_info: { p_id: SALT } } }));
    assert.equal(unaffected.r.code, 0, unaffected.r.err);
    assert.equal(unaffected.state.edits.length, 1);
    const old = await go([...EDIT, '--unsigned']);
    assert.equal(old.r.code, 2);
    assert.match(old.r.err, /unknown option --unsigned/);
});

test('a product the platform does not know: its own words, exit 1, nothing else is sent; a form that names another product stops the run before the write', async () => {
    const { r, p, state } = await go(['--product-id', '3000000000000000999', '--mode', 'draft', '--set', 'title="x"', '--execute']);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 50001 — 商品不存在/);
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA]);
    assert.deepEqual(state.edits, []);
    const wrong = fresh();
    wrong.schemaAnswer = (url) => answered(url.href, { ...schemaBody(sourceValues()), data: { ...schemaBody(sourceValues()).data, context: { product_id: SOURCE_B } } });
    const w = await go([...EDIT, '--execute'], wrong);
    assert.equal(w.r.code, 1);
    assert.match(w.r.err, /\[SCHEMA_MISMATCH\].*another product/);
    assert.deepEqual(w.state.edits, []);
});

test('usage errors come before anything is opened or sent: the product, the mode, the values, the guard, the spec, the transport', async () => {
    const good = tmpFile('good.json', { source: { product: SOURCE }, mode: 'draft', set: { title: 'x' } });
    const cases = [
        [[], /give the product: --product-id/],
        [['--product-id', SOURCE], /give --mode draft or --mode publish/],
        [['--product-id', SOURCE, '--mode', 'Draft', '--set', 'a=1'], /--mode must be "draft" or "publish"/],
        [['--product-id', SOURCE, '--mode', 'draft'], /give at least one value to change/],
        [['--product-id', '007', '--mode', 'draft', '--set', 'a=1'], /--product-id must be an id/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--set', 'a.b=2'], /write the same place/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--from', 'b=1'], /--from b: it is not a path that is set/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--set', 'b=2', '--from', 'a=1'], /--from is given for 1 of the 2 paths that are set: give it for every path or for none/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--from', 'a=1', '--from', 'a=2'], /write the same place/],
        [['--spec', good, '--product-id', SOURCE], /the product is given twice/],
        [['--spec', good, '--mode', 'publish'], /the mode is given twice/],
        [['--agreement', good, '--product-id', SOURCE], /the product is given twice/],
        [['--agreement', good, '--spec', good], /give --agreement or --spec, not both/],
        [['--agreement', good, '--agreement', good], /--agreement is given 2 times; give it once/],
        [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement \/nonexistent/],
        [['--spec', '/nonexistent/agreement.json'], /cannot read --spec \/nonexistent/],
        [['--agreement', tmpFile('copy.json', { source: { copy: SOURCE }, mode: 'draft', set: { a: 1 } })], /agreement "source" must have exactly one key: "product"/],
        [['--agreement', tmpFile('from.json', { source: { product: SOURCE }, mode: 'draft', set: { a: 1 }, from: { b: 1 } })], /agreement from "b": it is not a path that "set" changes/],
        [['--agreement', tmpFile('twice.json', '{"set":{"a":1,"a":2}}')], /names the same key twice \(set\.a\)/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a={"k":1,"k":2}'], /--set a: the value names the same key twice \(k\)/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--from', 'a={"k":1,"k":2}'], /--from a: the value names the same key twice \(k\)/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--from', 'a'], /--from needs <path>=<JSON value>/],
        [['--product-id', SOURCE, '--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1'], /--product-id is given 2 times; give it once/],
        [['--product-id', SOURCE, '--mode', 'draft', '--mode', 'publish', '--set', 'a=1'], /--mode is given 2 times; give it once/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--unsigned'], /unknown option --unsigned/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--transport', 'http'], /--transport http is not available for this write command/],
        [['--product-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--copy-id', SOURCE], /unknown option --copy-id/],
    ];
    for (const [argv, pattern] of cases) {
        const { r, p } = await go(argv, fresh());
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(p.requests, [], argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
    // the create command's spec still refuses the edit's source kind and the edit-only key
    assert.throws(() => readCreateSpec(tmpFile('p.json', { source: { product: SOURCE } })), /exactly one key: "copy" or "category"/);
    assert.throws(() => readCreateSpec(tmpFile('f.json', { from: { a: 1 } })), /unknown key\(s\): from/);
});

test('--out: an unwritable path is refused before anything is read or made; a writable one gets the whole result, undo included', async () => {
    for (const out of ['/nonexistent-dir-for-the-result/x/result.json', os.tmpdir()]) {
        const { r, p } = await go([...EDIT, '--execute', '--out', out]);
        assert.equal(r.code, 2, out);
        assert.match(r.err, /--out .*(its directory does not exist|is a directory)/, out);
        assert.deepEqual(p.requests, [], out);
        assert.equal(p.made, 0, out);
    }
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-edit-out-')), 'result.json');
    const { r, state } = await go([...EDIT, '--execute', '--out', file]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(written.undo.spec, { source: { product: SOURCE }, mode: 'draft', set: { title: OLD_TITLE }, from: { title: NEW_TITLE } });
    assert.equal(state.sources.get(SOURCE).title, NEW_TITLE);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), new RegExp(`${SHOP}|session-token-made-up`));
});

test('DY_TRANSPORT never turns a write into an HTTP write; over HTTP with an injected fetch the command is refused before a single request', async () => {
    const { r, p } = await go(EDIT, fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(p.made, 1);
    const fetch = fakeFetch(() => ({ code: 999 }));
    const h = await httpRun(['fxg', 'product-edit', ...EDIT, '--execute', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 2);
    assert.equal(fetch.calls.length, 0);
});

test('buildEdit is pure and readEditRequest is strict: the current and requested values are canonical JSON of the paths that are set; a no-op is noChange', () => {
    const schema = parseSchema(schemaBody(), 'form');
    const before = JSON.stringify([...schema.nodes]);
    const req = readEditRequest({ 'product-id': SOURCE, mode: 'publish', set: ['title="新的标题"', 'sku_detail[0].price="12.34"'], from: [`title=${JSON.stringify(OLD_TITLE)}`, 'sku_detail[0].price="10.00"'] });
    assert.equal(req.mode, 'publish');
    assert.deepEqual(req.froms.map((f) => f.path), ['title', 'sku_detail[0].price']);
    assert.equal(req.withRequestExtra, false);
    assert.equal(readEditRequest({ 'product-id': SOURCE, mode: 'draft', set: ['a=1'], 'with-request-extra': true }).withRequestExtra, true);
    const built = buildEdit({ schema, req, shopId: SHOP, productId: SOURCE });
    assert.equal(built.current, '{"sku_detail[0].price":"10.00","title":' + JSON.stringify(OLD_TITLE) + '}', 'canonical: keys sorted');
    assert.equal(built.desired, '{"sku_detail[0].price":"12.34","title":"新的标题"}');
    assert.equal(built.noChange, false);
    assert.equal(built.checkStatus, 2);
    assert.equal(built.body.product_id, SOURCE);
    assert.equal(built.body.check_status, 2);
    assert.equal('request_extra' in built.body, false);
    assert.equal(JSON.stringify([...schema.nodes]), before, 'the platform\'s answer is never changed');
    const same = buildEdit({ schema, req: { ...req, sets: [{ path: 'title', segments: ['title'], value: OLD_TITLE }], froms: [] }, shopId: SHOP, productId: SOURCE });
    assert.equal(same.noChange, true);
    // the shop id matters only for the page's request_extra
    assert.notEqual(buildEdit({ schema, req, shopId: 'x', productId: SOURCE }).body, null);
    const wanted = { ...req, withRequestExtra: true };
    const noShop = buildEdit({ schema, req: wanted, shopId: 'x', productId: SOURCE });
    assert.equal(noShop.body, null);
    assert.ok(noShop.blockers.some((b) => /request_extra cannot be made/.test(b)));
    assert.ok(noShop.blockers.some((b) => /rule min_length/.test(b)), 'the new title is too short by the platform\'s own rule, and that blocks too');
    assert.deepEqual(buildEdit({ schema, req: wanted, shopId: SHOP, productId: SOURCE }).body.request_extra, { [SIGN_KEY]: signature(3) });
    assert.equal(CHECK_STATUS[req.mode], built.checkStatus);
});

test('the help: first line as `dy` lists it, the platform function, the guard, the way back, what is not covered and not verified', () => {
    assert.match(productEdit.help.split('\n')[0], /^dy fxg product-edit — .* \(WRITE: a preview unless --execute\)$/);
    for (const flag of ['--product-id', '--mode draft|publish', '--agreement', '--spec', '--set', '--from', '--with-request-extra', '--execute']) assert.ok(productEdit.help.includes(flag), flag);
    assert.match(productEdit.help, /sends the edit ONCE \(never retried\)/);
    assert.match(productEdit.help, /`undo` in the result is a spec\s+that writes them back/);
    assert.match(productEdit.help, /undo\.spec exists only where a write may have changed the form/);
    assert.match(productEdit.help, /Not verified: every request and answer on the wire/);
    assert.match(productEdit.help, /edit\.requestBody/);
    assert.match(productEdit.help, /submits the WHOLE form/);
    for (const key of ['transport', 'expect-shop-id', 'execute', 'no-open', 'out', 'product-id', 'mode', 'agreement', 'spec', 'set', 'from', 'with-request-extra']) assert.ok(key in productEdit.options, key);
    assert.equal('unsigned' in productEdit.options, false);
});

test('the differences from the page\'s request name the TYPE of appid in the body as a reading, with its evidence — in a preview and in a run', async () => {
    for (const argv of [EDIT, [...EDIT, '--execute']]) {
        const { r } = await go(argv);
        const { differences } = r.json().edit;
        const found = differences.filter((d) => /appid/.test(d));
        assert.equal(found.length, 1, `said once\n${differences.join('\n')}`);
        assert.match(found[0], /is a reading, not a citation/);
        assert.match(found[0], /this body carries the number 1 and the query the text "1"/);
        assert.match(found[0], /evidence request E2/);
        assert.strictEqual(r.json().edit.requestBody.appid, 1, 'what is built is what the difference says');
    }
});

test('the mapping of --mode to the page\'s two buttons is said to be an inference (the function and event names, no capture of the click): in the help and in every result', async () => {
    assert.match(productEdit.help, /draft = the page's saveGoods \(check_status 1, 保存草稿\); publish = its publishGoods \(check_status 2, 发布商品\)/);
    assert.match(productEdit.help, /That these are what the two buttons do is inferred\s+from the function and event names: no capture shows the click/);
    for (const argv of [EDIT, ['--product-id', SOURCE, '--mode', 'publish', '--set', `title="${NEW_TITLE}"`, '--execute']]) {
        const { r } = await go(argv);
        assert.match(r.json().gradeB, /which button sends which check_status \(保存草稿 = 1, 发布商品 = 2\) is an inference from function and event names, not from a capture of the click/, argv.join(' '));
    }
});

test('a run that may have changed the form says once, on stderr, that its restore is the previous VALUES and not an earlier version of the product — in either mode; a preview and a run that changed nothing say nothing', async () => {
    const pattern = /note: the run's restore holds the previous VALUES of the paths you set, not an earlier version of the product: the platform's version and review state are not restored \(writing the values back in publish mode is another submission for review\); see undo\.what/;
    for (const mode of ['draft', 'publish']) {
        const { r } = await go(['--product-id', SOURCE, '--mode', mode, '--set', `title="${NEW_TITLE}"`, '--execute']);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().restore.length, 1, mode);
        assert.equal((r.err.match(pattern) ?? []).length, 1, `${mode}: said once\n${r.err}`);
        assert.match(r.json().undo.what, /It is not a restore of the product/);
    }
    const preview = await go(EDIT);
    assert.doesNotMatch(preview.r.err, /restore holds the previous VALUES/, 'a preview writes nothing');
    const noChange = await go(['--product-id', SOURCE, '--mode', 'draft', '--set', `title="${OLD_TITLE}"`, '--execute']);
    assert.equal(noChange.r.json().restore.length, 0);
    assert.doesNotMatch(noChange.r.err, /restore holds the previous VALUES/, 'nothing was written');
    const refused = await go([...EDIT, '--execute'], fresh({ mode: 'refuse' }));
    assert.equal(refused.r.json().restore.length, 0);
    assert.doesNotMatch(refused.r.err, /restore holds the previous VALUES/, 'a refused write changed nothing');
});

test('a served value equal to the shop id as a NUMBER is hidden in edit.requestBody as well, as the text form of it is — nothing else is changed', async () => {
    // a shop id a JSON number can carry (the suite\'s SHOP is above 2^53)
    const shop = '123456789';
    const state = fresh({ shop, model: (values) => ({ ...formModel(values), shop_ref: { label: 'x', value: 123456789 }, shop_txt: { label: 'y', value: 'shop-123456789-x' }, other_ref: { label: 'z', value: 123456790 } }) });
    const { r } = await go(EDIT, state);
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.out + r.err, /123456789/, 'the shop id is nowhere on the terminal');
    const { schema } = r.json().edit.requestBody;
    assert.equal(schema.model.shop_ref.value, '<shop id>');
    assert.equal(schema.model.shop_txt.value, 'shop-<shop id>-x');
    assert.equal(schema.model.other_ref.value, 123456790, 'another number is shown as it is sent');
    assert.match(productEdit.help, /\(the shop id, wherever it stands — in the page's publish id or another text, in a key, or as a number of its own —,\s+the signature and the session values are hidden; nothing else is changed\)/, 'the help says what the printed body hides');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive.

test('at most 200 values in one edit; a form whose product_id node names another product (or none, or a number that is not exact) is judged by that node — pure', () => {
    const sets = (n) => Array.from({ length: n }, (_, i) => `n${i}=${i}`);
    assert.equal(readEditRequest({ 'product-id': SOURCE, mode: 'draft', set: sets(200) }).sets.length, 200);
    assert.throws(() => readEditRequest({ 'product-id': SOURCE, mode: 'draft', set: sets(201) }), (err) => err.exitCode === 2 && /201 values to set; at most 200/.test(err.message));
    const req = readEditRequest({ 'product-id': SOURCE, mode: 'draft', set: ['description="新描述"'] });
    const form = (node) => parseSchema(schemaBody(sourceValues(), { model: { ...formModel(sourceValues()), ...(node === undefined ? {} : { product_id: node }) } }), 'form');
    const other = buildEdit({ schema: form({ value: SOURCE_B }), req, shopId: SHOP, productId: SOURCE });
    assert.match(other.blockers.join('\n'), /the form served for this product carries a product_id node that names ANOTHER product than --product-id: this is not the form of the product you named, so nothing is sent/);
    const same = buildEdit({ schema: form({ value: SOURCE }), req, shopId: SHOP, productId: SOURCE });
    assert.deepEqual(same.blockers, []);
    assert.doesNotMatch(same.warnings.join('\n'), /product_id node/);
    const empty = buildEdit({ schema: form({ value: '' }), req, shopId: SHOP, productId: SOURCE });
    assert.deepEqual(empty.blockers, []);
    assert.match(empty.warnings.join('\n'), /the served form's product_id node is empty: the page chooses editWithSchema or addWithSchema by that node's value \(a create would follow there\)/);
    assert.match(buildEdit({ schema: form(undefined), req, shopId: SHOP, productId: SOURCE }).warnings.join('\n'), /the served form's product_id node is empty/, 'no node at all reads as empty');
    const big = buildEdit({ schema: form({ value: 3000000000000000001 }), req, shopId: SHOP, productId: SOURCE });
    assert.match(big.warnings.join('\n'), /the form's product_id node holds a number too large to be read exactly, so it could not be compared with --product-id/);
    assert.equal(big.blockers.some((b) => /ANOTHER product/.test(b)), false, 'a number that cannot be read is not "another product"');
    assert.match(big.blockers.join('\n'), /product_id: the platform served a number that JSON cannot carry exactly/, 'and it cannot go back as it is either');
    const safeNumber = buildEdit({ schema: form({ value: Number(SOURCE.slice(-6)) }), req, shopId: SHOP, productId: SOURCE });
    assert.match(safeNumber.blockers.join('\n'), /ANOTHER product/, 'a number that is exact and different is another product');
});

test('a form that names two different products is SCHEMA_MISMATCH before anything is planned; an edit answer that names a product by a number that is not exact says so', async () => {
    const two = fresh({ model: (values) => ({ ...formModel(values), product_id: { label: '商品ID', value: SOURCE_B } }) });
    const { r, p, state } = await go([...EDIT, '--execute'], two);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer names two different products \(its context and its product_id node\)/);
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA]);
    assert.deepEqual(state.edits, []);
    const huge = await go([...EDIT, '--execute'], fresh({ mode: 'huge-id' }));
    assert.equal(huge.r.code, 1);
    assert.notEqual(item(huge.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(huge.r).detail, /the edit answer names a product by a number too large to be read exactly/);
    const other = await go([...EDIT, '--execute'], fresh({ mode: 'other-id' }));
    assert.match(item(other.r).detail, /the edit answer names another product than the one that was edited/);
    // the default run is not weak: no note about naming
    const plain = await go([...EDIT, '--execute']);
    assert.doesNotMatch(plain.r.err, /only through the answer's own context/);
});

test('long lists are cut exactly where they say: ten warnings on stderr, five blockers in the preview detail, eight moved nodes in a conflict', async () => {
    const noisy = (n) => fresh({ model: (values) => ({ ...formModel(values), ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${i}`, { label: `节点${i}`, value: 'x', error: `平台说${i}` }])) }) });
    const many = await go(EDIT, noisy(14));
    const shown = many.r.err.split('\n').filter((l) => l.startsWith('warning:'));
    const all = many.r.json().edit.warnings;
    assert.equal(shown.length, 11);
    assert.equal(shown[10], `warning: … ${all.length - 10} more in the result (edit.warnings)`);
    assert.equal(all.length > 10, true);
    const limit = await go(EDIT, noisy(0));
    const base = limit.r.json().edit.warnings.length;
    const exactly = await go(EDIT, noisy(10 - base));
    assert.equal(exactly.r.json().edit.warnings.length, 10);
    assert.equal(exactly.r.err.split('\n').filter((l) => /^warning: … \d+ more/.test(l)).length, 0, 'ten warnings are all shown');
    // blockers
    const bad = (n) => ['--product-id', SOURCE, '--mode', 'draft', ...Array.from({ length: n }, (_, i) => ['--set', `nope${i}=1`]).flat()];
    const seven = await go(bad(7));
    assert.equal(seven.r.json().edit.blockers.length, 7);
    assert.match(item(seven.r).detail, /^blocked \(.*; … 2 more\); nothing would be sent for it$/);
    const five = await go(bad(5));
    assert.equal(five.r.json().edit.blockers.length, 5);
    assert.doesNotMatch(item(five.r).detail, /more\)/);
    // moved nodes in a conflict: the first eight are named, the rest counted
    const withExtras = (movedAt, n, count) => {
        const state = fresh();
        for (const values of state.sources.values()) for (let i = 0; i < count; i += 1) values[`x${i}`] = `v${i}`;
        let reads = 0;
        state.schemaAnswer = (url, context) => {
            reads += 1;
            const values = state.sources.get(context.product_id);
            if (reads === movedAt) for (let i = 0; i < n; i += 1) values[`x${i}`] = `moved${i}`;
            const extras = Object.fromEntries(Array.from({ length: count }, (_, i) => [`x${i}`, { label: `x${i}`, value: values[`x${i}`] }]));
            return answered(url.href, { code: 0, msg: 'success', data: { model: { ...formModel(values), ...extras, product_id: { label: '商品ID', value: context.product_id } }, actions: [], global: GLOBAL, context: { category_id: '77001', product_id: context.product_id } } });
        };
        return state;
    };
    const nine = await go([...EDIT, '--execute'], withExtras(2, 9, 9));
    assert.match(item(nine.r).detail, /\(node:x0, node:x1, node:x2, node:x3, node:x4, node:x5, node:x6, node:x7, … 1 more\)/);
    const eight = await go([...EDIT, '--execute'], withExtras(2, 8, 9));
    assert.match(item(eight.r).detail, /\(node:x0, node:x1, node:x2, node:x3, node:x4, node:x5, node:x6, node:x7\)/);
    assert.doesNotMatch(item(eight.r).detail, /more\)/);
    assert.deepEqual(nine.state.edits, []);
});

// The example agreement the docs ship (docs/examples/fxg-product-edit-agreement.json — added with the registration): it must be an agreement this command's own reader accepts.
const EXAMPLE_EDIT = new URL('../docs/examples/fxg-product-edit-agreement.json', import.meta.url);
test('the example agreement in docs/examples is one this command reads: a product, draft mode, one value and the approved current value (skipped until the file is there)', { skip: !fs.existsSync(EXAMPLE_EDIT) }, () => {
    const req = readEditRequest({ agreement: [EXAMPLE_EDIT.pathname] });
    assert.deepEqual(req.source, { kind: 'product', id: '3000000000000000001' });
    assert.equal(req.mode, 'draft');
    assert.deepEqual(req.sets.map((s) => s.path), ['title']);
    assert.equal(req.froms.length, 1);
});

// `product-templates` (read) and `product-template` (create / rename / delete) — the 发布商品 page's 「模板」 select — against a simulated platform: the list per leaf category and type, create (an
// EMPTY 基础信息 template), rename and delete. Asserted: the page's bodies in its key order, the list read before and after, what is printed (id, type, name — never a template's content), the
// outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    TEMPLATE_NAME_MAX, TEMPLATE_PATHS, checkName, createBody, deleteBody, judgeProductTemplate, listBody, observedAfter, readProductTemplates, renameBody, requestedAfter,
} from '../src/ark/product-templates.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as readCmd from '../src/commands/product-templates.mjs';
import * as writeCmd from '../src/commands/product-template.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const CAT = 'CAT-LEAF-1';
const PATH = (k) => TEMPLATE_PATHS[k].replace('edith:', '/api/edith');
const OKR = { success: true, code: 200 };
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

/** The simulated platform: templates per category and type; create / update / delete change them unless the platform "ignores" the write; failure rows and answers can be forced. */
function platform({ templates = [], numericIds = false, ignore = false, failData, answer, innerFail } = {}) {
    const st = { templates: templates.map((t) => ({ category: CAT, ...t })), next: 700, writes: [] };
    const mapOf = (category, types) => {
        const map = {};
        for (const t of st.templates.filter((x) => x.category === category && types.includes(x.type))) {
            (map[String(t.type)] ??= []).push({ id: t.id, name: t.name, basicInfo: { attributesInfo: [{ attributeId: 'SECRET-ATTR', attributeValue: 'SECRET-VALUE' }], brandInfo: { brandName: 'SECRET-BRAND' } } });
        }
        return map;
    };
    const handler = (r) => {
        if (r.pathname === PATH('list')) return ok({ response: innerFail ? { success: false, code: 500, msg: innerFail } : OKR, productTemplateInfoMap: mapOf(r.body.categoryId, r.body.templateTypeList) });
        if ([PATH('create'), PATH('update'), PATH('delete')].includes(r.pathname)) {
            st.writes.push({ pathname: r.pathname, method: r.method, body: r.body, rawBody: r.rawBody });
            if (answer) return answer;
            const done = ignore ? null : (() => {
                if (r.pathname === PATH('create')) { st.next += 1; const id = numericIds ? st.next : `TPL${st.next}`; st.templates.push({ category: r.body.categoryId, type: r.body.templateType, id, name: r.body.name }); return { templateBasicInfo: { id } }; }
                if (r.pathname === PATH('update')) { const t = st.templates.find((x) => String(x.id) === String(r.body.templateId)); if (t) t.name = r.body.name; return {}; }
                st.templates = st.templates.filter((x) => String(x.id) !== String(r.body.templateId));
                return {};
            })();
            return ok({ response: OKR, ...(failData ? { failData } : {}), ...(done ?? {}) });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (cmd, opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ category: CAT, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const paths = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/product/', '')}`);
const tpl = (id, name, type = 1) => ({ id, name, type });

// ════════ the pure parts ════════

test('checkName / the bodies: a name that is not empty and has at most 20 characters (code points); the bodies are the page\'s, in its key order, camelCase', () => {
    assert.equal(checkName('你好'), '你好');
    assert.equal(checkName('x'.repeat(TEMPLATE_NAME_MAX)).length, 20);
    assert.equal(checkName('😀'.repeat(20)).length, 40, '20 code points are 40 UTF-16 units: the limit counts characters');
    for (const bad of [undefined, null, '', '   ', 5, 'x'.repeat(21), '😀'.repeat(21)]) assert.throws(() => checkName(bad), usage, String(bad));
    assert.equal(JSON.stringify(createBody({ categoryId: CAT, name: 'xhs-test' })), `{"categoryId":"${CAT}","name":"xhs-test","templateType":1,"templateInfo":{"basicInfo":{}}}`);
    assert.equal(JSON.stringify(renameBody({ categoryId: CAT, templateId: 'T1', name: 'new', templateType: 3 })), `{"categoryId":"${CAT}","templateId":"T1","name":"new","templateType":3}`);
    assert.equal(JSON.stringify(renameBody({ categoryId: CAT, templateId: 77, name: 'new', templateType: 1 })), `{"categoryId":"${CAT}","templateId":77,"name":"new","templateType":1}`, 'a numeric id stays a number');
    assert.equal(JSON.stringify(deleteBody({ categoryId: CAT, templateId: 'T1' })), `{"categoryId":"${CAT}","templateId":"T1"}`);
    assert.equal(JSON.stringify(listBody(CAT, [1, 2])), `{"categoryId":"${CAT}","templateTypeList":[1,2]}`);
    for (const bad of [{ categoryId: '', name: 'x' }, { categoryId: 'a b', name: 'x' }, { categoryId: 7, name: 'x' }, { categoryId: CAT, name: '' }]) assert.throws(() => createBody(bad), usage, JSON.stringify(bad));
    for (const bad of [{ templateId: '', name: 'x', templateType: 1 }, { templateId: 'a b', name: 'x', templateType: 1 }, { templateId: 'T', name: 'x', templateType: 8 }, { templateId: 'T', name: 'x', templateType: 0 }, { templateId: 'T', name: 'x', templateType: 'one' }]) {
        assert.throws(() => renameBody({ categoryId: CAT, ...bad }), usage, JSON.stringify(bad));
    }
    assert.throws(() => listBody(CAT, [9]), usage);
});

test('readProductTemplates: strict — the inner verdict, the map (present and empty is fine), type keys 1..7 with lists, a text or numeric id, a name, no id twice; the content is never carried, its field names are', () => {
    assert.deepEqual(readProductTemplates({ response: OKR, productTemplateInfoMap: {} }), { templates: [], count: 0, otherFields: [] });
    const r = readProductTemplates({ response: OKR, productTemplateInfoMap: { 1: [{ id: 'A', name: 'a', basicInfo: { x: 'SECRET' } }], 3: [{ id: 7, name: 'b', sizeTableInfo: { y: 'SECRET' } }], 2: [] } });
    assert.deepEqual(r.templates, [{ type: 1, id: 'A', name: 'a' }, { type: 3, id: 7, name: 'b' }]);
    assert.deepEqual([r.count, r.otherFields], [2, ['basicInfo', 'sizeTableInfo']]);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    const m = (map) => ({ response: OKR, productTemplateInfoMap: map });
    for (const bad of [null, {}, { productTemplateInfoMap: {} }, { response: { success: 'yes' }, productTemplateInfoMap: {} }, { response: OKR }, { response: OKR, productTemplateInfoMap: [] }, m({ 9: [] }), m({ x: [] }), m({ 1: {} }), m({ 1: [null] }),
        m({ 1: [{ name: 'a' }] }), m({ 1: [{ id: '', name: 'a' }] }), m({ 1: [{ id: 1.5, name: 'a' }] }), m({ 1: [{ id: 'A' }] }), m({ 1: [{ id: 'A', name: 3 }] }), m({ 1: [{ id: 'A', name: 'a' }, { id: 'A', name: 'b' }] }), m({ 1: [{ id: 5, name: 'a' }], 2: [{ id: '5', name: 'b' }] })]) {
        assert.throws(() => readProductTemplates(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readProductTemplates({ response: { success: false, code: 9, msg: '服务异常' }, productTemplateInfoMap: {} }), (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message));
});

test('judgeProductTemplate: create is at desired when the name is there; rename needs the id, and is at desired for the name it has; delete of an id that is gone is at desired', () => {
    const list = [tpl('T1', 'a'), tpl('T2', 'b'), tpl('T3', 'c', 3)];
    assert.equal(judgeProductTemplate('create', { templates: list, name: 'a' }).atDesired, true);
    assert.deepEqual(judgeProductTemplate('create', { templates: list, name: 'new' }), {});
    assert.deepEqual(judgeProductTemplate('create', { templates: list, name: 'c' }), {}, 'a name in another type is another template');
    assert.equal(judgeProductTemplate('rename', { templates: list, type: 1, id: 'T1', name: 'a' }).atDesired, true);
    assert.equal(judgeProductTemplate('rename', { templates: list, type: 1, id: 'T1', name: 'z' }).row.id, 'T1');
    assert.match(judgeProductTemplate('rename', { templates: list, type: 1, id: 'NOPE', name: 'z' }).conflict, /no template of type 1 has the id NOPE/);
    assert.match(judgeProductTemplate('rename', { templates: list, type: 1, id: 'T3', name: 'z' }).conflict, /type 1/, 'the id of another type is not found');
    assert.equal(judgeProductTemplate('rename', { templates: [tpl(7, 'a')], type: 1, id: '7', name: 'z' }).row.id, 7, 'ids are compared as text');
    assert.equal(judgeProductTemplate('delete', { templates: list, type: 1, id: 'T1' }).row.id, 'T1');
    assert.equal(judgeProductTemplate('delete', { templates: list, type: 1, id: 'GONE' }).atDesired, true);
    assert.throws(() => judgeProductTemplate('move', { templates: list }), usage);
});

test('observedAfter / requestedAfter: a create shows a NEW template of type 1 with the name and one more; a rename the same id with the new name and the same count; a delete the id gone and one less', () => {
    const before = [tpl('T1', 'a')];
    assert.deepEqual(requestedAfter('create', { before, name: 'b' }), { newName: 'b', count: 2 });
    assert.deepEqual(observedAfter('create', { before, after: [...before, tpl('T2', 'b')], name: 'b' }), { id: 'T2', observed: { newName: 'b', count: 2 } });
    assert.deepEqual(observedAfter('create', { before, after: before, name: 'b' }), { id: null, observed: { newName: undefined, count: 1 } });
    assert.equal(observedAfter('create', { before: [tpl('T1', 'b')], after: [tpl('T1', 'b')], name: 'b' }).id, null, 'a template that was already there is not the new one');
    assert.equal(observedAfter('create', { before, after: [...before, tpl('T2', 'other')], name: 'b' }).id, null);
    assert.deepEqual(requestedAfter('rename', { before, name: 'z' }), { name: 'z', count: 1 });
    assert.deepEqual(observedAfter('rename', { before, after: [tpl('T1', 'z')], type: 1, id: 'T1' }), { id: 'T1', observed: { name: 'z', count: 1 } });
    assert.equal(observedAfter('rename', { before, after: [], type: 1, id: 'T1' }).observed.name, undefined);
    assert.deepEqual(requestedAfter('delete', { before }), { present: false, count: 0 });
    assert.deepEqual(observedAfter('delete', { before, after: [], type: 1, id: 'T1' }), { id: 'T1', observed: { present: false, count: 0 } });
    assert.equal(observedAfter('delete', { before, after: before, type: 1, id: 'T1' }).observed.present, true);
});

test('the registry holds the three writes to the page\'s request: the bodies, the rename without the content, and nothing a read could send; the list is a registered read', () => {
    const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
    const create = { categoryId: CAT, name: 'xhs-test', templateType: 1, templateInfo: { basicInfo: {} } };
    assert.equal(assertWriteRequest(post(PATH('create'), create), 'product.template.create').id, 'product.template.create');
    for (const bad of [{ ...create, categoryId: '' }, { ...create, name: '' }, { ...create, name: 'x'.repeat(21) }, { ...create, templateType: 2 }, { ...create, templateType: '1' }, { ...create, templateInfo: {} },
        { ...create, templateInfo: { saleInfo: {} } }, { ...create, templateInfo: { basicInfo: {}, saleInfo: {} } }, { ...create, templateInfo: { basicInfo: [] } }, { ...create, templateInfo: null }, { ...create, extra: 1 }, { name: 'x' }]) {
        assert.throws(() => assertWriteRequest(post(PATH('create'), bad), 'product.template.create'), refused, JSON.stringify(bad));
    }
    const rename = { categoryId: CAT, templateId: 'T1', name: 'new', templateType: 1 };
    assert.equal(assertWriteRequest(post(PATH('update'), rename), 'product.template.rename').id, 'product.template.rename');
    assert.equal(assertWriteRequest(post(PATH('update'), { ...rename, templateId: 77 }), 'product.template.rename').id, 'product.template.rename');
    for (const bad of [{ ...rename, templateInfo: { basicInfo: {} } }, { categoryId: CAT, templateId: 'T1', templateInfo: { basicInfo: {} }, templateType: 1 }, { ...rename, name: '' }, { ...rename, name: 'x'.repeat(21) }, { ...rename, templateId: '' },
        { ...rename, templateId: 'a b' }, { ...rename, templateId: 1.5 }, { ...rename, templateType: 0 }, { ...rename, templateType: 8 }, { ...rename, templateType: 1.5 }, { ...rename, categoryId: 'a b' }, { ...rename, extra: 1 }]) {
        assert.throws(() => assertWriteRequest(post(PATH('update'), bad), 'product.template.rename'), refused, JSON.stringify(bad));
    }
    const del = { categoryId: CAT, templateId: 'T1' };
    assert.equal(assertWriteRequest(post(PATH('delete'), del), 'product.template.delete').id, 'product.template.delete');
    for (const bad of [{ categoryId: CAT }, { templateId: 'T1' }, { ...del, templateId: '' }, { ...del, categoryId: '' }, { ...del, templateType: 1 }, { ...del, templateId: 'a/b' }]) assert.throws(() => assertWriteRequest(post(PATH('delete'), bad), 'product.template.delete'), refused, JSON.stringify(bad));
    assert.throws(() => assertWriteRequest({ method: 'DELETE', url: `https://ark.xiaohongshu.com${PATH('delete')}?templateId=T1` }, 'product.template.delete'), refused, 'it is a POST');
    for (const k of ['create', 'update', 'delete']) assert.equal(isReadRequest('POST', PATH(k)), false, k);
    assert.equal(isReadRequest('POST', PATH('list')), true);
    for (const id of ['product.template.create', 'product.template.rename', 'product.template.delete']) assert.deepEqual([writeEntry(id).risk, writeEntry(id).read], ['internal', 'product-templates'], id);
    assert.deepEqual([writeEntry('product.template.create').undo, writeEntry('product.template.rename').undo, writeEntry('product.template.delete').undo], ['product.template.delete', 'self', null]);
});

// ════════ product-templates (read) ════════

test('product-templates: one POST with the page\'s body; id, type and name only — the content never leaves; the field names do', async () => {
    const { r, h } = await run(readCmd, {}, { templates: [tpl('T1', 'xhs-test a'), tpl('T3', 'sizes', 3)] });
    assert.deepEqual(paths(h), ['POST get_product_template_list']);
    assert.deepEqual(h.seen[0].body, { categoryId: CAT, templateTypeList: [1] });
    assert.deepEqual([r.count, r.types, r.templates], [1, [1], [{ type: 1, id: 'T1', name: 'xhs-test a', typeName: '基础信息' }]]);
    assert.deepEqual(r.contentFields, ['basicInfo']);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    const all = await run(readCmd, { type: ['all'] }, { templates: [tpl('T1', 'a'), tpl('T3', 'c', 3)] });
    assert.deepEqual([all.h.seen[0].body.templateTypeList, all.r.count], [[1, 2, 3, 4, 5, 6, 7], 2]);
    const some = await run(readCmd, { type: ['1,3'] }, { templates: [tpl('T1', 'a'), tpl('T3', 'c', 3)] });
    assert.deepEqual(some.h.seen[0].body.templateTypeList, [1, 3]);
    const none = await run(readCmd, {}, {});
    assert.deepEqual([none.r.count, none.r.templates, 'contentFields' in none.r], [0, [], false]);
    for (const bad of [{ category: '' }, { category: 'a b' }, { type: ['9'] }, { type: ['x'] }]) {
        const h2 = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => readCmd.run({ category: CAT, ...bad }, h2.ctx), usage, JSON.stringify(bad));
        assert.equal(h2.seen.length, 0);
    }
});

// ════════ product-template (write) ════════

test('previews: the exact request of each action, nothing read, nothing sent', async () => {
    const c = await run(writeCmd, { action: 'create', name: 'xhs-test 基础信息' }, {});
    const m = await run(writeCmd, { action: 'rename', id: 'T9', name: 'new' }, {});
    const d = await run(writeCmd, { action: 'delete', id: 'T9', type: '3' }, {});
    for (const x of [c, m, d]) assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall], [0, false, 'PREVIEW_ONLY']);
    assert.deepEqual(c.r.items[0].request.body, { categoryId: CAT, name: 'xhs-test 基础信息', templateType: 1, templateInfo: { basicInfo: {} } });
    assert.equal(c.r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/product/create_product_template');
    assert.deepEqual(m.r.items[0].request.body, { categoryId: CAT, templateId: 'T9', name: 'new', templateType: 1 });
    assert.deepEqual(d.r.items[0].request.body, { categoryId: CAT, templateId: 'T9' });
    assert.deepEqual([c.r.write.id, m.r.write.id, d.r.write.id], ['product.template.create', 'product.template.rename', 'product.template.delete']);
    assert.equal('undo' in c.r.items[0], false, 'a template that does not exist yet has no id to undo');
    assert.equal(d.r.typeName, '标准尺码表');
});

test('create: the list is read, ONE POST as the page sends it, the list is read again with a new template of that name and one more → VERIFIED_SUCCESS; the undo deletes the new id', async () => {
    const { r, h, st, out } = await run(writeCmd, { action: 'create', name: 'xhs-test 基础信息', execute: true }, { templates: [tpl('T1', 'old')] });
    assert.deepEqual(paths(h), ['POST get_product_template_list', 'POST create_product_template', 'POST get_product_template_list']);
    assert.equal(h.seen[1].rawBody, `{"categoryId":"${CAT}","name":"xhs-test 基础信息","templateType":1,"templateInfo":{"basicInfo":{}}}`);
    assert.deepEqual(h.seen[0].body, { categoryId: CAT, templateTypeList: [1] });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.templates.length, it.targetId], ['VERIFIED_SUCCESS', 0, 2, `TPL${st.next}`]);
    assert.deepEqual(it.readBack.matched, ['newName', 'count']);
    assert.deepEqual(it.answer.dataKeys, ['response', 'templateBasicInfo']);
    assert.deepEqual(it.state, { templates: { before: 1, after: 2 } });
    assert.deepEqual([r.nameLength, 'name' in r], [[...'xhs-test 基础信息'].length, false], 'the header says how long the name is, not the name');
    assert.equal(it.undo, `xhs product-template --action delete --category ${CAT} --id TPL${st.next} --execute`);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('rename: the id goes exactly as the list returned it (a number stays a number), the name changes, the count does not; the undo writes the old name', async () => {
    const { r, h, st } = await run(writeCmd, { action: 'rename', id: '7', name: 'xhs-test two', execute: true }, { templates: [tpl(7, 'xhs-test one'), tpl(8, 'other')], numericIds: true });
    assert.equal(h.seen[1].rawBody, `{"categoryId":"${CAT}","templateId":7,"name":"xhs-test two","templateType":1}`);
    assert.deepEqual(st.templates.map((t) => t.name), ['xhs-test two', 'other']);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, `xhs product-template --action rename --category ${CAT} --id 7 --type 1 --name "xhs-test one" --execute`);
    assert.equal(r.items[0].targetId, '7');
    assert.deepEqual(r.items[0].request.body.templateId, 7, 'the row shows the id as it went out');
});

test('delete: the POST with the ids, the id gone and one less → VERIFIED_SUCCESS; there is no undo (the content is gone)', async () => {
    const { r, h, st } = await run(writeCmd, { action: 'delete', id: 'T5', execute: true }, { templates: [tpl('T5', 'xhs-test bye'), tpl('T6', 'keep')] });
    assert.equal(h.seen[1].method, 'POST');
    assert.equal(h.seen[1].rawBody, `{"categoryId":"${CAT}","templateId":"T5"}`);
    assert.deepEqual(st.templates.map((t) => t.id), ['T6']);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal('undo' in r.items[0], false);
});

test('another type: rename and delete read the list of that type, and an id of another type is not found', async () => {
    const list = { templates: [tpl('T3', 'sizes', 3), tpl('T1', 'basic', 1)] };
    const ok3 = await run(writeCmd, { action: 'rename', id: 'T3', type: '3', name: 'sizes 2', execute: true }, list);
    assert.deepEqual([ok3.r.items[0].outcome, ok3.h.seen[0].body.templateTypeList, ok3.h.seen[1].body.templateType], ['VERIFIED_SUCCESS', [3], 3]);
    const wrong = await run(writeCmd, { action: 'rename', id: 'T3', name: 'x', execute: true }, list);
    assert.equal(wrong.r.items[0].outcome, 'STATE_CONFLICT');
    assert.equal(wrong.st.writes.length, 0);
});

test('already so → NO_CHANGE_NEEDED and nothing is written: the same name saved, a rename to the name it has, an id already gone', async () => {
    const list = { templates: [tpl('T1', 'same')] };
    for (const opts of [{ action: 'create', name: 'same' }, { action: 'rename', id: 'T1', name: 'same' }, { action: 'delete', id: 'GONE' }]) {
        const { r, st, h } = await run(writeCmd, { ...opts, execute: true }, list);
        assert.deepEqual([r.items[0].outcome, st.writes.length, h.seen.length], ['NO_CHANGE_NEEDED', 0, 1], JSON.stringify(opts));
    }
    const nope = await run(writeCmd, { action: 'rename', id: 'NOPE', name: 'x', execute: true }, list);
    assert.deepEqual([nope.r.items[0].outcome, nope.st.writes.length, nope.out.exitCode], ['STATE_CONFLICT', 0, 1]);
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with the recheck read; an answer with a failure row is read back all the same; the outer no → FAILED', async () => {
    const ignored = await run(writeCmd, { action: 'create', name: 'xhs-test x', execute: true }, { ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.unverified, ['newName']);
    assert.match(ignored.r.items[0].recheck, /xhs product-templates --category CAT-LEAF-1 --type 1/);
    assert.equal(ignored.out.exitCode, 1);
    const row = [{ id: 'T1', name: 'SECRET-NAME', message: '类目下模板数量已达上限', extendAttrs: { errCode: '309' } }];
    const applied = await run(writeCmd, { action: 'create', name: 'xhs-test y', execute: true }, { failData: row });
    assert.equal(applied.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    const notApplied = await run(writeCmd, { action: 'create', name: 'xhs-test y', execute: true }, { failData: row, ignore: true });
    assert.equal(notApplied.r.items[0].outcome, 'FAILED');
    assert.match(notApplied.r.items[0].detail, /refused the object: T1: 类目下模板数量已达上限 \[309\]/);
    assert.equal(JSON.stringify(notApplied.r).includes('SECRET'), false);
    const no = await run(writeCmd, { action: 'delete', id: 'T1', execute: true }, { templates: [tpl('T1', 'a')], answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
});

test('a list that cannot be read stops the write before anything is sent', async () => {
    const { r, st } = await run(writeCmd, { action: 'create', name: 'xhs-test x', execute: true }, { innerFail: '服务异常' });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /could not be read.*服务异常/);
});

test('every request of the commands is made as itemark, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await writeCmd.run({ category: CAT, action: 'create', name: 'xhs-test z', execute: true }, h.ctx);
    assert.equal(apps.length, 3);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { action: 'move' }, { action: 'create' }, { action: 'create', name: '' }, { action: 'create', name: 'x'.repeat(21) }, { action: 'create', name: 'x', id: 'T1' }, { action: 'create', name: 'x', type: '1' },
        { action: 'rename', id: 'T1' }, { action: 'rename', name: 'x' }, { action: 'rename', id: 'T1', name: 'x', type: '9' }, { action: 'delete' }, { action: 'delete', id: 'T1', name: 'x' }, { action: 'delete', id: 'a b' },
        { action: 'create', name: 'x', category: '' }, { action: 'create', name: 'x', category: 'a b' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => writeCmd.run({ category: CAT, ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => writeCmd.run({ category: CAT, action: 'create', name: 'x', execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['product-template'], ['product-template', '--action', 'create'], ['product-template', '--action', 'create', '--category', CAT], ['product-templates'], ['product-templates', '--category', 'a b']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['product-template', '--action', 'create', '--category', CAT, '--name', 'xhs-test'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.templateType, 1);
        assert.equal(chrome.count(), 0);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  product-templates /);
        assert.match(help, /\n  product-template /);
    } finally { await chrome.close(); }
});

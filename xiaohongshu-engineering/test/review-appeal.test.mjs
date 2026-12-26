// `review-appeal` (appeal one review: create an ARK_EVALUATION_APPEAL ticket through the shared ticket SDK) against a simulated platform whose template is the SHAPE the real platform
// answered on 2026-10-14 (test/fixtures/review-appeal-template.json, with made-up numbers and names): the business line, the template list, the template's fields, the form the SDK
// builds from the review (what it fills, what the seller types, what cannot be built), the body (camelCase, `filedNo` / `filedType`), the platform's gates, the read-back, and what is
// never printed (the review's words — only their length —, the buyer, the staff names of the template).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPEAL_BUSINESS_TYPE, appealCreateProblem } from '../src/ark/review-ops.mjs';
import {
    ALIAS, appealBody, appealDetailText, appealSource, buildAppealForm, chooseBusinessLine, chooseTemplate, judgeAppealButton, maskAppealRequest, parseFieldArgs, readBusinessLines,
    readTemplate, readTemplates, readTicketNumber,
} from '../src/ark/review-appeal.mjs';
import { readReviewInfo } from '../src/ark/review-reply.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/review-appeal.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import { FIELD, TEMPLATE, TEMPLATE_NO, platform, reviewRow } from './support/review-ops-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const clone = (o) => JSON.parse(JSON.stringify(o));
const REASON = '该评价与实际购买体验不符，请平台核实';
const FIELDS = [`${FIELD.reason}=${REASON}`];
const createdAt = '2026-09-21 22:13:20';        // 1790000000000 ms, Beijing time

const run = async (opts, cfg = {}, tweak) => {
    const p = platform({ reviews: { 'R-1': reviewRow() }, ...cfg });
    const h = harness(p.handler);
    if (tweak) tweak(h);
    const out = await cmd.run({ 'review-id': 'R-1', 'review-type': '4', field: FIELDS, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const REVIEW = 'GET review/seller/get_review_info_by_review_id';
const LINES = 'GET cs/businessline/list';
const TEMPLATES = 'GET cs/ticket/templates';
const TEMPLATE_READ = 'GET cs/ticket/template';
const CREATE = 'POST cs/ticket/create';
const DETAIL = 'GET cs/ticket/detail';
const post = (body) => ({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/cs/ticket/create', body: JSON.stringify(body) });
const entry = (o = {}) => ({ name: '评论ID', value: 'R-1', filedNo: 'fld00000000000000000000000000004', filedType: '9', ...o });
const goodBody = (o = {}) => ({ businessLineId: 3, ticketTemplateNo: TEMPLATE_NO, fieldValues: [entry(), entry({ name: '申诉原因', value: REASON, filedNo: FIELD.reason, filedType: '2' })], businessType: 'ARK_EVALUATION_APPEAL', sourceType: 'ark', ...o });
const info = (o = {}) => ({
    review_info: { content: { text: '商品破损', images: [] }, anonymous: false, review_id: 'R-1', sku_score: 1, logistics_score: 5, service_score: 5, descendants: [], review_type: 4, create_time: 1790000000000, order_id: 'P-ORDER-1', ...o.review_info },
    button_list: [{ button_type: 9, disabled: 0, text: '回复评价' }, { text: '申诉评价', status: 0, button_type: 7, disabled: 0 }], tags: [], sku_info: { sku_id: 'SKU-0001', variants: [] }, user_info: { name: 'SECRET-BUYER' }, ...o.top,
});
const source = (o = {}) => {
    const data = info(o);
    return appealSource({ review: readReviewInfo(data, { reviewId: 'R-1' }), data });
};
const tpl = (edit) => { const t = clone(TEMPLATE); edit?.(t); return readTemplate(t, { templateNo: TEMPLATE_NO }); };
const field = (t, no) => t.baseFields.find((f) => f.fieldNo === no);

// ════════ the pure parts ════════

test('appealDetailText: the three scores, then — only when the review has words — the words, as the page builds it', () => {
    assert.equal(appealDetailText({ scores: { sku: 1, logistics: 5, service: 3 }, text: '商品破损' }), '商品1分，物流5分，服务3分;\n评价内容：商品破损');
    assert.equal(appealDetailText({ scores: { sku: 5, logistics: 5, service: 5 }, text: '' }), '商品5分，物流5分，服务5分;\n');
});

test('appealSource: the review\'s number and time, the order and SKU, the earlier ticket (absent key = none), the detail; the words are only a length', () => {
    const s = source();
    assert.deepEqual([s.reviewId, s.createdAt, s.orderId, s.skuId, s.ticketNo, s.textLength], ['R-1', createdAt, 'P-ORDER-1', 'SKU-0001', null, 4]);
    assert.equal(s.detail, '商品1分，物流5分，服务5分;\n评价内容：商品破损');
    assert.equal(source({ top: { ticket_no: 'T-OLD-9' } }).ticketNo, 'T-OLD-9');
    assert.equal(source({ top: { ticket_no: '' } }).ticketNo, null);
    for (const [bad, why] of [[{ review_info: { order_id: undefined } }, 'no order id'], [{ top: { sku_info: {} } }, 'no sku id'], [{ top: { sku_info: undefined } }, 'no sku_info'], [{ top: { ticket_no: 7 } }, 'a number ticket_no']]) {
        assert.throws(() => source(bad), mismatch, why);
    }
});

test('judgeAppealButton: the 申诉评价 button (type 7) must be there and enabled; 申诉失败 (status 3) is the page\'s 不支持再次提交', () => {
    const review = (button) => readReviewInfo(info({ top: { button_list: button === null ? [] : [{ button_type: 7, text: '申诉评价', ...button }] } }), { reviewId: 'R-1' });
    assert.equal(judgeAppealButton(review({ status: 0, disabled: 0 })).button.type, 7);
    assert.match(judgeAppealButton(review(null)).conflict, /no 申诉评价 button/);
    assert.match(judgeAppealButton(review({ status: 2, disabled: 1 })).conflict, /disabled/);
    assert.match(judgeAppealButton(review({ status: 3, disabled: 1 })).conflict, /申诉失败.*不支持再次提交/);
    assert.match(judgeAppealButton(review({ status: 3, disabled: 0 })).conflict, /申诉失败.*不支持再次提交/);
});

test('readBusinessLines / readTemplates: strict; only the id and name / the template number, name and line are carried (the staff and times are not)', () => {
    assert.deepEqual(readBusinessLines({ entryList: [{ id: 3, name: 'B端', creatorId: 'SECRET', createTime: 1 }] }), [{ id: 3, name: 'B端' }]);
    assert.deepEqual(readBusinessLines({ entryList: [] }), []);
    for (const bad of [null, {}, { entryList: 'x' }, { entryList: [{ id: '3', name: 'x' }] }, { entryList: [{ id: 0, name: 'x' }] }, { entryList: [{ id: 3 }] }, { entryList: [{ id: 3, name: 'a' }, { id: 3, name: 'b' }] }]) {
        assert.throws(() => readBusinessLines(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readBusinessLines(null), (e) => mismatch(e) && /data is not an object/.test(e.message), 'the first check says so itself');
    assert.deepEqual(readBusinessLines({ entryList: [{ id: 1, name: 'x' }] }), [{ id: 1, name: 'x' }], 'line number 1 is a line');
    const row = { templateNo: TEMPLATE_NO, ticketTemplateName: '评价申诉', businessLineId: 3, creator: 'SECRET' };
    assert.deepEqual(readTemplates({ list: [row], total: 1, baseResponse: { success: true } }, { businessLineId: 3 }), [{ templateNo: TEMPLATE_NO, name: '评价申诉', businessLineId: 3 }]);
    assert.deepEqual(readTemplates({ list: [] }, { businessLineId: 3 }), []);
    for (const bad of [null, {}, { list: [{ ...row, templateNo: 'x' }] }, { list: [{ ...row, businessLineId: 4 }] }, { list: [row, row] }, { list: [row], baseResponse: { success: 'yes' } }, { list: [null] }, { list: ['x'] }]) {
        assert.throws(() => readTemplates(bad, { businessLineId: 3 }), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
    assert.throws(() => readTemplates({ list: [null] }, { businessLineId: 3 }), (e) => mismatch(e) && /row 1 has no templateNo/.test(e.message), 'a null row is a changed answer, not a crash');
    assert.throws(() => readTemplates({ list: [row], baseResponse: { success: false, message: '服务异常' } }, { businessLineId: 3 }),
        (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message) && e.platformStated === true && e.responseReceived === true);
});

test('readTemplate: the real shape — 13 base fields, 9 of them CREATE; the alias is read from refField.systemConfig or from systemConfig; staff and times are not carried', () => {
    const t = tpl();
    assert.deepEqual([t.templateNo, t.businessLineId, t.fields.length, t.fields.filter((f) => f.stage === 'CREATE').length, t.issueCount], [TEMPLATE_NO, 3, 13, 9, 1]);
    const by = Object.fromEntries(t.fields.map((f) => [f.fieldNo, f]));
    assert.deepEqual([by[FIELD.evaluationId].alias, by[FIELD.evaluationId].fieldType, by[FIELD.evaluationId].required, by[FIELD.evaluationId].visibleRange], [ALIAS.evaluationId, '9', true, null]);
    assert.deepEqual([by[FIELD.package].alias, by[FIELD.package].visibleRange], [ALIAS.package, 'PLATFORM']);
    assert.deepEqual([by[FIELD.reason].alias, by[FIELD.reason].fieldType, by[FIELD.reason].required], [null, '2', true]);
    assert.deepEqual([by[FIELD.image].fieldType, by[FIELD.image].required], ['5', false]);
    assert.equal(by['fld00000000000000000000000000002'].alias, 'HANDLE_RESULT', 'a systemConfig on the field itself (no refField)');
    assert.deepEqual(by[FIELD.category].options.slice(0, 2), ['不正当谋利-利用中差评骗赔', '不正当谋利-利用中差评谋取不正当售后']);
    assert.equal(by[FIELD.category].options.length, 21);
    assert.equal(JSON.stringify(t).includes('SECRET'), false);
    for (const [edit, why] of [
        [(x) => { delete x.ticketTemplateDto; }, 'no dto'], [(x) => { x.ticketTemplateDto.templateNo = 'other0000000000'; }, 'another template'], [(x) => { x.ticketTemplateDto.businessLineId = '3'; }, 'a text line'],
        [(x) => { delete x.baseFields; }, 'no fields'], [(x) => { x.baseFields[3].require = 'true'; }, 'require not boolean'], [(x) => { delete x.baseFields[3].fieldNo; }, 'no fieldNo'],
        [(x) => { delete x.baseFields[3].fieldType; }, 'no fieldType'], [(x) => { delete x.baseFields[3].stageType; }, 'no stage'], [(x) => { x.baseFields[4].fieldNo = x.baseFields[3].fieldNo; }, 'a duplicate fieldNo'],
        [(x) => { x.baseFields[3].visibleRange = 5; }, 'a visibleRange that is not text'], [(x) => { x.baseResponse = { success: false, msg: 'x' }; }, 'an inner failure'],
    ]) assert.throws(() => tpl(edit), (e) => ['SCHEMA_MISMATCH', 'PLATFORM_ERROR'].includes(e.code), why);
    // a field whose config cannot be read has no options (a value cannot be checked against them), not a crash
    const odd = tpl((x) => { x.baseFields[12].config = 'not json'; });
    assert.equal(odd.fields[12].options, null);
    const unnamed = tpl((x) => { x.baseFields[12].config = '{"options":["a",null]}'; });
    assert.equal(unnamed.fields[12].options, null, 'an option without a name is not guessed');
    const object = tpl((x) => { x.baseFields[12].config = { options: ['甲', { name: '乙', description: '' }] }; });
    assert.deepEqual(object.fields[12].options, ['甲', '乙'], 'a config that is already an object');
    const missing = tpl((x) => { delete x.baseFields[12].config; });
    assert.equal(missing.fields[12].options, null, 'no config at all');
    // the plain facts the form is planned from
    assert.equal(t.name, '评价申诉（测试模板）');
    assert.deepEqual([by[FIELD.evaluationId].refType, by[FIELD.reason].refType, by['fld00000000000000000000000000001'].refType], ['1', null, '3']);
    assert.equal(tpl((x) => { field(x, FIELD.evaluationId).visibleRange = ''; }).fields[3].visibleRange, null, 'an empty range is none');
    assert.equal(tpl((x) => { x.ticketTemplateDto.businessLineId = 1; }).businessLineId, 1);
    assert.throws(() => tpl((x) => { x.ticketTemplateDto.businessLineId = 0; }), mismatch);
    assert.throws(() => tpl((x) => { x.baseFields[2] = null; }), (e) => mismatch(e) && /field 3 is not an object/.test(e.message));
    assert.equal(tpl((x) => { delete x.issues; }).issueCount, null);
});

test('chooseBusinessLine / chooseTemplate: the only one, the one asked for; several without a choice is the page\'s selector, which a command cannot press', () => {
    const lines = [{ id: 3, name: 'B端' }];
    assert.deepEqual(chooseBusinessLine(lines, undefined), { line: lines[0] });
    assert.deepEqual(chooseBusinessLine(lines, 3), { line: lines[0] });
    assert.match(chooseBusinessLine(lines, 9).conflict, /business line 9 is not one the platform lists for ARK_EVALUATION_APPEAL \(3 B端\)/);
    assert.match(chooseBusinessLine([], undefined).conflict, /no business line/);
    assert.match(chooseBusinessLine([...lines, { id: 4, name: 'C端' }], undefined).conflict, /2 business lines.*--business-line/);
    const one = [{ templateNo: TEMPLATE_NO, name: '评价申诉', businessLineId: 3 }];
    assert.deepEqual(chooseTemplate(one, undefined), { template: one[0] });
    assert.match(chooseTemplate(one, 'zzzzzzzzzz').conflict, /not one the platform lists/);
    assert.match(chooseTemplate([], undefined).conflict, /no ticket template/);
    assert.match(chooseTemplate([...one, { templateNo: 'tpl2tpl2tpl2', name: 'x', businessLineId: 3 }], undefined).conflict, /2 ticket templates.*--template/);
});

test('parseFieldArgs: <fieldNo>=<text>, trimmed as the SDK trims, the first = splits, an empty text, a bad number and a field given twice are refused', () => {
    const m = parseFieldArgs([`${FIELD.reason}= a=b, c  `, 'fld00000000000000000000000000010=第二条']);
    assert.deepEqual([...m.entries()], [[FIELD.reason, 'a=b, c'], ['fld00000000000000000000000000010', '第二条']]);
    assert.equal(parseFieldArgs(undefined).size, 0);
    for (const bad of ['nofield', '=x', `${FIELD.reason}=`, `${FIELD.reason}=   `, 'a b=x']) assert.throws(() => parseFieldArgs([bad]), usage, bad);
    assert.throws(() => parseFieldArgs(['nofield']), (e) => usage(e) && /write it as <fieldNo>=<text>/.test(e.message));
    assert.throws(() => parseFieldArgs(['=x']), (e) => usage(e) && /write it as <fieldNo>=<text>/.test(e.message), 'no field number before the =');
    assert.throws(() => parseFieldArgs(['a=x']), (e) => usage(e) && /is not a field number/.test(e.message), 'a one-character number is a number that is too short, not a missing =');
    assert.throws(() => parseFieldArgs([`${FIELD.reason}=  `]), (e) => usage(e) && /the text is empty/.test(e.message));
    assert.throws(() => parseFieldArgs([`${FIELD.reason}=x`, `${FIELD.reason}=y`]), (e) => usage(e) && /given twice/.test(e.message), 'a field given twice');
});

test('buildAppealForm on the real template: the page\'s system fields are filled from the review in the template\'s order, the seller\'s reason is typed, the optional image is left out and said so', () => {
    const f = buildAppealForm({ template: tpl(), source: source(), given: parseFieldArgs(FIELDS) });
    assert.deepEqual(f.conflicts, []);
    assert.deepEqual(f.fieldValues, [
        { name: '评论ID', value: 'R-1', filedNo: FIELD.evaluationId, filedType: '9' },
        { name: '商品ID', value: 'SKU-0001', filedNo: FIELD.goods, filedType: '9' },
        { name: '点评时间', value: createdAt, filedNo: FIELD.evaluationTime, filedType: '9' },
        { name: '订单号', value: 'P-ORDER-1', visibleRange: 'PLATFORM', filedNo: FIELD.package, filedType: '9' },
        { name: '申诉原因', value: REASON, filedNo: FIELD.reason, filedType: '2' },
        { name: '评分详情', value: '商品1分，物流5分，服务5分;\n评价内容：商品破损', filedNo: FIELD.detail, filedType: '9' },
    ]);
    assert.deepEqual(f.detailFieldNos, [FIELD.detail]);
    const by = Object.fromEntries(f.rows.map((r) => [r.fieldNo, r]));
    assert.equal(by[FIELD.evaluationId].source, `row:${ALIAS.evaluationId}`);
    assert.equal(by[FIELD.reason].source, '--field');
    assert.match(by[FIELD.image].why, /needs an upload/);
    assert.equal(by[FIELD.image].source, 'omitted');
    assert.equal(by[FIELD.subEvaluated].source, 'omitted');
    assert.match(by[FIELD.ticket].why, /TICKET_ID has no value/, 'a review that was never appealed has no earlier ticket');
    // the earlier ticket is filled in (and sent with its visibleRange) when the review has one
    const again = buildAppealForm({ template: tpl(), source: source({ top: { ticket_no: 'T-OLD-9' } }), given: parseFieldArgs(FIELDS) });
    assert.deepEqual(again.fieldValues.at(-1), { name: '相关工单', value: 'T-OLD-9', visibleRange: 'PLATFORM', filedNo: FIELD.ticket, filedType: '9' });
});

test('buildAppealForm refuses, with every reason: a required field left empty, a --field the template has no place for, a field the page fills itself, a required image, a value that does not fit', () => {
    const base = { template: tpl(), source: source() };
    const reasons = (given, template = base.template) => buildAppealForm({ template, source: base.source, given: parseFieldArgs(given) }).conflicts;
    assert.match(reasons([]).join(';'), new RegExp(`required field ${FIELD.reason} \\(申诉原因\\): give it with --field ${FIELD.reason}=<text>`));
    assert.match(reasons([...FIELDS, 'fld99999999999999999999999999999=x']).join(';'), /--field fld99999999999999999999999999999: the template has no CREATE-stage field/);
    assert.match(reasons([...FIELDS, `${FIELD.evaluationId}=other`]).join(';'), /filled from the review by the page and is read-only/);
    assert.match(reasons([...FIELDS, `${FIELD.package}=x`]).join(';'), /read-only/, 'a hidden field that the page fills');
    assert.match(reasons([...FIELDS, `${FIELD.category}=x`]).join(';'), /no CREATE-stage field/, 'a CLOSE-stage field belongs to the platform\'s side');
    assert.match(reasons([...FIELDS, `${FIELD.image}=x`]).join(';'), /takes images, which need an upload/);
    const requiredImage = tpl((x) => { field(x, FIELD.image).require = true; });
    assert.match(reasons(FIELDS, requiredImage).join(';'), /需要上传证据，本命令不支持/);
    // a single choice (the real CLOSE-stage field made a CREATE one): its options are checked
    const choice = tpl((x) => { field(x, FIELD.category).stageType = 'CREATE'; });
    assert.match(reasons([...FIELDS], choice).join(';'), new RegExp(`required field ${FIELD.category} \\(申诉原因分类\\)`));
    assert.match(reasons([...FIELDS, `${FIELD.category}=不存在的选项`], choice).join(';'), /not one of the field's options/);
    const ok = buildAppealForm({ template: choice, source: base.source, given: parseFieldArgs([...FIELDS, `${FIELD.category}=广告评价`]) });
    assert.deepEqual([ok.conflicts, ok.fieldValues.at(-1)], [[], { name: '申诉原因分类', value: '广告评价', filedNo: FIELD.category, filedType: '3' }]);
    // lengths: 5000 for a text area, 100 for an input (one line)
    assert.match(reasons([`${FIELD.reason}=${'x'.repeat(5001)}`]).join(';'), /5001 characters; a field of type 2 takes 5000/);
    assert.deepEqual(reasons([`${FIELD.reason}=${'字'.repeat(5000)}`]), []);
    const input = tpl((x) => { field(x, FIELD.reason).fieldType = '1'; });
    assert.match(reasons([`${FIELD.reason}=${'x'.repeat(101)}`], input).join(';'), /101 characters; a field of type 1 takes 100/);
    assert.match(reasons([`${FIELD.reason}=第一行\n第二行`], input).join(';'), /one line/);
    // a required field hidden from the seller that nothing fills; a type this command cannot fill
    const hidden = tpl((x) => { const f = field(x, FIELD.reason); f.visibleRange = 'PLATFORM'; });
    assert.match(reasons([], hidden).join(';'), /hidden from the seller/);
    assert.match(reasons([`${FIELD.reason}=x`], hidden).join(';'), /hidden from the seller/);
    const table = tpl((x) => { field(x, FIELD.reason).fieldType = '8'; });
    assert.match(reasons([], table).join(';'), /type 8 is not one this command can fill/);
    // a template with nothing to fill is not a ticket
    const empty = tpl((x) => { for (const f of x.baseFields) f.stageType = 'CLOSE'; });
    assert.match(buildAppealForm({ template: empty, source: base.source, given: new Map() }).conflicts.join(';'), /no CREATE-stage field this command can fill/);
});

test('buildAppealForm: a text area takes several lines; a field the seller may see (ALL / SELLER) is typed and sent with its range; a choice whose options cannot be read is a conflict, not a crash; a hidden field says so', () => {
    const base = { source: source() };
    const form = (edit, given) => buildAppealForm({ template: tpl(edit), source: base.source, given: parseFieldArgs(given) });
    const lines = form(() => {}, [`${FIELD.reason}=第一行\n第二行`]);
    assert.deepEqual(lines.conflicts, []);
    assert.equal(lines.fieldValues.find((x) => x.filedNo === FIELD.reason).value, '第一行\n第二行');
    for (const range of ['ALL', 'SELLER']) {
        const f = form((x) => { field(x, FIELD.reason).visibleRange = range; }, FIELDS);
        assert.deepEqual(f.conflicts, [], range);
        assert.deepEqual(f.fieldValues.find((x) => x.filedNo === FIELD.reason), { name: '申诉原因', value: REASON, visibleRange: range, filedNo: FIELD.reason, filedType: '2' });
    }
    const noOptions = form((x) => { const c = field(x, FIELD.category); c.stageType = 'CREATE'; c.config = 'not json'; }, [...FIELDS, `${FIELD.category}=广告评价`]);
    assert.match(noOptions.conflicts.join(';'), /options could not be read from its config/);
    const hidden = form((x) => { field(x, FIELD.reason).visibleRange = 'PLATFORM'; }, FIELDS);
    assert.match(hidden.conflicts.join(';'), new RegExp(`--field ${FIELD.reason}: the field is hidden from the seller \\(visibleRange PLATFORM\\); the page does not let it be filled`));
    assert.equal(hidden.rows.find((r) => r.fieldNo === FIELD.reason).source, 'omitted');
});

test('buildAppealForm: a system field with no value on the review (no order id) is a conflict when required, omitted when optional', () => {
    const noDetail = { ...source(), detail: '' };
    const f = buildAppealForm({ template: tpl(), source: noDetail, given: parseFieldArgs(FIELDS) });
    assert.equal(f.fieldValues.some((x) => x.filedNo === FIELD.detail), false, 'an optional system field with no value is left out');
    const noOrder = { ...source(), orderId: '' };
    assert.match(buildAppealForm({ template: tpl(), source: noOrder, given: parseFieldArgs(FIELDS) }).conflicts.join(';'), /PACKAGE_ID has no value on this review/);
});

test('appealBody: the SDK\'s key order (line, template, fields, businessType, sourceType), no issue levels; maskAppealRequest replaces the review\'s words by their length and leaves the original alone', () => {
    const fv = [entry()];
    assert.equal(JSON.stringify(appealBody({ businessLineId: 3, ticketTemplateNo: TEMPLATE_NO, fieldValues: fv })),
        `{"businessLineId":3,"ticketTemplateNo":"${TEMPLATE_NO}","fieldValues":[{"name":"评论ID","value":"R-1","filedNo":"${FIELD.evaluationId}","filedType":"9"}],"businessType":"ARK_EVALUATION_APPEAL","sourceType":"ark"}`);
    const req = { method: 'POST', url: 'u', body: appealBody({ businessLineId: 3, ticketTemplateNo: TEMPLATE_NO, fieldValues: [entry(), entry({ filedNo: FIELD.detail, name: '评分详情', value: '商品1分;\n评价内容：很长的买家文字' })] }) };
    const masked = maskAppealRequest(req, { detailFieldNos: [FIELD.detail], textLength: 6 });
    assert.equal(masked.body.fieldValues[1].value, '含买家评价文字（6 字）');
    assert.equal(masked.body.fieldValues[0].value, 'R-1');
    assert.match(req.body.fieldValues[1].value, /很长的买家文字/);
    assert.equal(maskAppealRequest(req, { detailFieldNos: [], textLength: 0 }), req);
});

test('readTicketNumber: the SDK reads ticketNumber — a text or a whole number; anything else is "none"', () => {
    assert.deepEqual([readTicketNumber({ ticketNumber: ' T-1 ' }), readTicketNumber({ ticketNumber: 12345 }), readTicketNumber({}), readTicketNumber(null), readTicketNumber({ ticketNumber: '' }), readTicketNumber({ ticketNumber: 1.5 })],
        ['T-1', '12345', null, null, null, null]);
    assert.deepEqual([readTicketNumber({ ticketNumber: 1 }), readTicketNumber({ ticketNumber: 0 }), readTicketNumber({ ticketNumber: -3 }), readTicketNumber([])], ['1', null, null, null]);
});

test('the registry holds the appeal to what the SDK sends: the evaluation-appeal business type, source "ark", fields {name, value, visibleRange, filedNo, filedType}, no issue levels, no image or file, no continue flag', () => {
    assert.equal(assertWriteRequest(post(goodBody()), 'review.appeal.create').id, 'review.appeal.create');
    assert.equal(assertWriteRequest(post(goodBody({ fieldValues: [entry({ visibleRange: 'PLATFORM' })] })), 'review.appeal.create').id, 'review.appeal.create');
    const withEntry = (o) => goodBody({ fieldValues: [entry(o)] });
    for (const [bad, re, why] of [
        [goodBody({ businessType: 'ARK_NOTE_APPEAL' }), /businessType must be ARK_EVALUATION_APPEAL/, 'a note appeal'],
        [goodBody({ businessType: 'ARK_TICKET_CENTER' }), /businessType/, 'another ticket'],
        [goodBody({ businessType: undefined }), /businessType/, 'no business type'],
        [goodBody({ sourceType: 'mojito' }), /sourceType/, 'another source'],
        [goodBody({ businessLineId: '3' }), /businessLineId/, 'a text line number'],
        [goodBody({ businessLineId: 0 }), /businessLineId/, 'line 0'],
        [goodBody({ businessLineId: '(read from cs/businessline/list when --execute or --check runs)' }), /businessLineId/, 'the preview\'s placeholder'],
        [goodBody({ ticketTemplateNo: 'x' }), /ticketTemplateNo/, 'a short template number'],
        [goodBody({ ticketTemplateNo: '(read from cs/ticket/templates when --execute or --check runs)' }), /ticketTemplateNo/, 'the preview\'s placeholder'],
        [goodBody({ fieldValues: [] }), /1 to 50/, 'no field'],
        [goodBody({ fieldValues: '(built from the template)' }), /list/, 'the preview\'s placeholder'],
        [goodBody({ fieldValues: [entry(), entry()] }), /twice/, 'a field twice'],
        [goodBody({ issueLevelOneNo: 'abc' }), /issueLevel/, 'an issue level'],
        [goodBody({ issueLevelTwoNo: 'abc' }), /issueLevel/, 'an issue level'],
        [goodBody({ ignoreWarning: true }), /continue \/ bypass flag/, 'a continue flag'],
        [goodBody({ confirmDelivery: true }), /continue \/ bypass flag/, 'confirmDelivery'],
        [goodBody({ force: true }), /continue \/ bypass flag/, 'force'],
        [goodBody({ extra: 1 }), /extra/, 'a key the SDK never sends'],
        [withEntry({ fieldNo: 'fld1' }), /fieldNo/, 'the pre-rename spelling the SDK sends as filedNo'],
        [withEntry({ filedType: '5' }), /filedType/, 'an image field'],
        [withEntry({ filedType: '6' }), /filedType/, 'a file field'],
        [withEntry({ filedType: 9 }), /filedType/, 'a number type'],
        [withEntry({ value: '' }), /value/, 'an empty value'],
        [withEntry({ value: '   ' }), /value/, 'a blank value'],
        [withEntry({ value: ['a'] }), /value/, 'a list value'],
        [withEntry({ value: JSON.stringify([{ name: 'a.png', cdnUrl: 'x' }]), filedType: '5' }), /filedType/, 'an uploaded image'],
        [withEntry({ filedType: '1', value: 'x'.repeat(101) }), /takes 100/, 'an input over 100'],
        [withEntry({ filedType: '2', value: 'x'.repeat(5001) }), /takes 5000/, 'a text area over 5000'],
        [withEntry({ visibleRange: 'EVERYONE' }), /visibleRange/, 'an unknown range'],
        [withEntry({ name: '' }), /name/, 'no name'],
        [withEntry({ filedNo: 'a b' }), /filedNo/, 'a bad number'],
        [withEntry({ ignore: true }), /ignore/, 'a flag inside a field value'],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'review.appeal.create'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(appealCreateProblem(goodBody()), null);
    assert.equal(APPEAL_BUSINESS_TYPE, 'ARK_EVALUATION_APPEAL');
    // each field type has its own limit (the SDK's helper texts): the limit is accepted and one more is refused; a field name of 100 characters is accepted, 101 refused
    const only = (o) => goodBody({ fieldValues: [entry(o)] });
    for (const [type, max] of [['1', 100], ['2', 5000], ['2.5', 5000], ['3', 100], ['7', 100], ['9', 5000]]) {
        assert.equal(appealCreateProblem(only({ filedType: type, value: 'x'.repeat(max) })), null, `type ${type} at ${max}`);
        assert.match(appealCreateProblem(only({ filedType: type, value: 'x'.repeat(max + 1) })), new RegExp(`takes ${max}`), `type ${type} at ${max + 1}`);
    }
    assert.equal(appealCreateProblem(only({ name: '字'.repeat(100) })), null);
    assert.match(appealCreateProblem(only({ name: '字'.repeat(101) })), /name/);
    // the checks on their own (the key list would refuse most of these too, with another message)
    for (const k of ['ignoreWarning', 'confirm_delivery', 'bypassCheck', 'force', 'skipCheck']) assert.match(appealCreateProblem({ ...goodBody(), [k]: true }), /continue \/ bypass flag/, k);
    for (const k of ['issueLevelOneNo', 'issueLevelTwoNo', 'issueLevelThreeNo']) assert.match(appealCreateProblem({ ...goodBody(), [k]: 'x' }), /issueLevel\*No must be absent/, k);
    assert.equal(appealCreateProblem(goodBody({ businessLineId: 1 })), null);
    assert.match(appealCreateProblem(goodBody({ businessLineId: 0 })), /businessLineId/);
    const many = (n) => goodBody({ fieldValues: Array.from({ length: n }, (_, i) => entry({ filedNo: `fld${String(i).padStart(6, '0')}` })) });
    assert.equal(appealCreateProblem(many(50)), null);
    assert.match(appealCreateProblem(many(51)), /1 to 50/);
    for (const bad of [null, 'x', 5, [], undefined]) assert.match(appealCreateProblem(goodBody({ fieldValues: [bad] })), /must be an object/, String(bad));
    const e = writeEntry('review.appeal.create');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.path, e.method], ['buyer-visible', null, 'review', null, '/api/edith/cs/ticket/create', 'POST']);
    assert.equal(isReadRequest('POST', '/api/edith/cs/ticket/create', '{}'), false);
    // the request layer's spelling: the camelCase page keys are refused by the key list (snake_case is the other apps' wire, not this SDK's)
    assert.throws(() => assertWriteRequest(post({ business_line_id: 3, ticket_template_no: TEMPLATE_NO, field_values: [], business_type: 'ARK_EVALUATION_APPEAL', source_type: 'ark' }), 'review.appeal.create'), refused);
});

// ════════ the command ════════

test('preview: the exact request as far as it is known — the line, the template and the fields are read when --execute (or --check) runs — nothing read, nothing sent', async () => {
    const { r, h, out } = await run({});
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, out.exitCode, r.businessType], [0, false, 'PREVIEW_ONLY', 'review.appeal.create', 0, 'ARK_EVALUATION_APPEAL']);
    const it = r.items[0];
    assert.equal(it.request.url, 'https://ark.xiaohongshu.com/api/edith/cs/ticket/create');
    assert.equal(it.request.headers['x-subsystem'], 'ark');
    assert.match(it.request.body.businessLineId, /read from cs\/businessline\/list/);
    assert.match(it.request.body.fieldValues, new RegExp(FIELD.reason));
    assert.deepEqual(r.fieldsGiven, [{ fieldNo: FIELD.reason, length: [...REASON].length }]);
    assert.equal('undo' in it, false, 'an appeal cannot be withdrawn from the page');
});

test('--check: the review, the business line, the templates and the template are read (read only); the form is shown with where every value comes from; nothing is sent; the review\'s words are only a length', async () => {
    const { r, h, st } = await run({ check: true });
    assert.deepEqual(seq(h), [REVIEW, LINES, TEMPLATES, TEMPLATE_READ]);
    assert.equal(st.writes.length, 0);
    const c = r.check;
    assert.deepEqual(c.executeWould, { outcome: 'SEND', write: 'review.appeal.create', fields: 6 });
    assert.deepEqual([c.form.businessLine, c.form.template.templateNo, c.form.template.createFields, c.form.template.otherFields], [{ id: 3, name: 'B端' }, TEMPLATE_NO, 9, 4]);
    assert.deepEqual(c.form.fields.map((x) => [x.fieldNo === FIELD.reason ? 'reason' : x.name, x.source]), [
        ['评论ID', 'row:EVALUATION_ID'], ['子评论ID', 'omitted'], ['商品ID', 'row:GOODS_ID'], ['点评时间', 'row:EVALUATION_TIME'], ['订单号', 'row:PACKAGE_ID'], ['reason', '--field'],
        ['其他凭证截图', 'omitted'], ['评分详情', 'row:APPEAL_DETAIL'], ['相关工单', 'omitted']]);
    assert.deepEqual(c.form.review, { createdAt, textLength: 4, relatedTicket: false });
    assert.deepEqual(c.button, { text: '申诉评价', status: 0, disabled: 0 });
    const body = r.items[0].request.body;
    assert.equal(body.fieldValues.find((x) => x.filedNo === FIELD.detail).value, '含买家评价文字（4 字）');
    const printed = JSON.stringify(r);
    for (const secret of ['商品破损', 'SECRET-BUYER', 'SECRET-STAFF', 'SECRET-TICKET']) assert.equal(printed.includes(secret), false, secret);
    // the SDK's reads carry x-subsystem: ark; the review read does not
    assert.deepEqual(h.seen.map((s) => s.headers['x-subsystem']), [undefined, 'ark', 'ark', 'ark']);
    assert.deepEqual(h.seen[2].query, { businessLineId: '3', businessType: 'ARK_EVALUATION_APPEAL', pageNo: '1', pageSize: '30' });
    assert.deepEqual(h.seen[1].query, { businessType: 'ARK_EVALUATION_APPEAL' });
    assert.deepEqual(h.seen[3].query, { ticketTemplateNo: TEMPLATE_NO });
});

test('--check: the header echoes --business-line and --template only when they were given; each filled field says how long its value is; a disabled button is shown with its state', async () => {
    const plain = await run({ check: true });
    assert.deepEqual(['businessLine' in plain.r, 'template' in plain.r], [false, false]);
    const given = await run({ check: true, 'business-line': '3', template: TEMPLATE_NO });
    assert.deepEqual([given.r.businessLine, given.r.template], [3, TEMPLATE_NO]);
    const f = Object.fromEntries(plain.r.check.form.fields.map((x) => [x.fieldNo, x]));
    assert.deepEqual([f[FIELD.evaluationId].valueLength, f[FIELD.reason].valueLength, f[FIELD.package].valueLength], [3, [...REASON].length, 'P-ORDER-1'.length]);
    assert.equal('valueLength' in f[FIELD.image], false, 'an omitted field has no value');
    const off = await run({ check: true }, { reviews: { 'R-1': reviewRow({ appealDisabled: 1, appealStatus: 2 }) } });
    assert.deepEqual(off.r.check.button, { text: '申诉评价', status: 2, disabled: 1 });
    assert.equal(off.r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.equal('form' in off.r.check, false, 'no form was built');
    // the preview request of a check that found a conflict is still a POST with the evaluation-appeal body: nothing is built from what was not read
    assert.deepEqual([off.r.items[0].request.method, off.r.items[0].request.body.businessType], ['POST', 'ARK_EVALUATION_APPEAL']);
    assert.match(off.r.items[0].request.body.businessLineId, /read from cs\/businessline\/list/);
});

test('--check with a field still needed says STATE_CONFLICT and names it', async () => {
    const { r } = await run({ check: true, field: [] });
    assert.equal(r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(r.check.executeWould.why, new RegExp(`required field ${FIELD.reason}`));
    assert.equal(r.check.form.fields.find((x) => x.fieldNo === FIELD.reason).source, 'missing');
});

test('execute: the review and the template are read, ONE POST as the SDK sends it (camelCase, filedNo / filedType, x-subsystem: ark), the review and the ticket are read again → the ticket number matches, the ticket\'s content cannot be read back (ACCEPTED_UNVERIFIED); the review\'s words are only a length', async () => {
    const { r, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [REVIEW, LINES, TEMPLATES, TEMPLATE_READ, CREATE, REVIEW, DETAIL]);
    assert.equal(st.writes.length, 1);
    const sent = h.seen[4];
    assert.equal(sent.headers['x-subsystem'], 'ark');
    assert.equal(sent.rawBody, JSON.stringify({
        businessLineId: 3, ticketTemplateNo: TEMPLATE_NO,
        fieldValues: [
            { name: '评论ID', value: 'R-1', filedNo: FIELD.evaluationId, filedType: '9' },
            { name: '商品ID', value: 'SKU-0001', filedNo: FIELD.goods, filedType: '9' },
            { name: '点评时间', value: createdAt, filedNo: FIELD.evaluationTime, filedType: '9' },
            { name: '订单号', value: 'P-ORDER-1', visibleRange: 'PLATFORM', filedNo: FIELD.package, filedType: '9' },
            { name: '申诉原因', value: REASON, filedNo: FIELD.reason, filedType: '2' },
            { name: '评分详情', value: '商品1分，物流5分，服务5分;\n评价内容：商品破损', filedNo: FIELD.detail, filedType: '9' },
        ],
        businessType: 'ARK_EVALUATION_APPEAL', sourceType: 'ark',
    }));
    const it = r.items[0];
    // the ticket number is read back; what the ticket says is not (no read of it has been seen): at best ACCEPTED_UNVERIFIED, with the gap named
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['ACCEPTED_UNVERIFIED', 1, 'R-1']);
    assert.deepEqual(it.readBack.matched, ['appealTicketNo']);
    assert.deepEqual(it.readBack.mismatched, []);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['ticket content (businessLineId, ticketTemplateNo, fieldValues, businessType, sourceType)']);
    assert.match(it.detail, /sent but not verifiable: ticket content/);
    assert.deepEqual(it.readBack.info.appealButton, { before: { status: 0, disabled: 0 }, after: { status: 2, disabled: 1 } });
    assert.deepEqual(it.readBack.info.ticketNumber, 'T-1001');
    assert.deepEqual(it.readBack.info.ticketDetail, { read: true, keys: ['content', 'status', 'ticketNumber'] });
    assert.deepEqual(it.state, { appeal: { fields: 6, ticketNumber: 'T-1001' } });
    assert.equal('undo' in it, false);
    const printed = JSON.stringify(r) + h.notes.join('\n');
    for (const secret of ['商品破损', 'SECRET-BUYER', 'SECRET-STAFF', 'SECRET-TICKET-WORDS']) assert.equal(printed.includes(secret), false, secret);
    assert.equal(it.request.body.fieldValues.at(-1).value, '含买家评价文字（4 字）');
    assert.equal(it.request.body.fieldValues.at(-2).value, REASON, 'the seller\'s own words are shown');
});

test('a review whose ticket_no does not show the new ticket (a read that lags, or one that never does) is ACCEPTED_UNVERIFIED after the re-reads; the POST was sent once', async () => {
    const stuck = await run({ execute: true }, { ticket: { keep: false } });
    assert.deepEqual([stuck.r.items[0].outcome, stuck.st.writes.length, stuck.r.items[0].readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 4]);
    assert.deepEqual(stuck.r.items[0].readBack.unverified, ['appealTicketNo']);
    assert.match(stuck.r.items[0].recheck, /xhs review --review-id R-1 --review-type 4/);
    const through = await run({ execute: true });
    assert.deepEqual([through.r.items[0].outcome, through.r.items[0].readBack.unverified, through.r.items[0].readBack.reads], ['ACCEPTED_UNVERIFIED', [], undefined], 'the ticket number is there at once: nothing is "not found", and only the content gap keeps it from VERIFIED');
});

test('a review read that lags the create is read again, with a wait; the ticket is created once; an empty ticket_no is "not shown", not a different ticket', async () => {
    const lagging = await run({ execute: true }, { lag: 1 });
    assert.deepEqual([lagging.r.items[0].outcome, lagging.st.writes.length, lagging.r.items[0].readBack.reads, lagging.h.sleeps, lagging.r.items[0].readBack.matched], ['ACCEPTED_UNVERIFIED', 1, 2, [2000], ['appealTicketNo']]);
    const empty = await run({ execute: true }, { ticket: { shown: '' } });
    assert.deepEqual([empty.r.items[0].readBack.unverified, empty.r.items[0].readBack.mismatched, empty.r.items[0].readBack.matched], [['appealTicketNo'], [], []]);
    const other = await run({ execute: true }, { ticket: { shown: 'T-9999' } });
    assert.deepEqual(other.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['appealTicketNo', 'T-1001', 'T-9999']], 'another ticket is a mismatch');
});

test('the ticket detail read is information only: its keys when it answers an object, none for anything else; a platform "no" there is said on the row; a login that ends there stops the run', async () => {
    const keys = async (answer) => (await run({ execute: true }, { ticket: { detailAnswer: answer } })).r.items[0].readBack.info.ticketDetail;
    assert.deepEqual(await keys(ok({ ticketNumber: 'T-1001', stage: 'x' })), { read: true, keys: ['stage', 'ticketNumber'] });
    assert.deepEqual(await keys({ code: 0, success: true, msg: '成功' }), { read: true, keys: [] }, 'an answer with no data');
    assert.deepEqual(await keys(ok('text')), { read: true, keys: [] });
    assert.deepEqual(await keys(ok(['a', 'b'])), { read: true, keys: [] });
    const no = await run({ execute: true }, { ticket: { detailAnswer: { code: 999, success: false, msg: '工单不存在', data: {} } } });
    assert.deepEqual([no.r.items[0].outcome, no.r.items[0].readBack.matched, no.r.items[0].readBack.info.ticketDetail.read], ['ACCEPTED_UNVERIFIED', ['appealTicketNo'], false]);
    assert.match(no.r.items[0].readBack.info.ticketDetail.reason, /工单不存在/);
    assert.equal(no.out.exitCode, 1);
    // a login that ended is not swallowed as "information": the run stops with the login code and the row says the read-back failed
    const login = await run({ execute: true }, { ticket: { detailAnswer: { code: -1, success: false, msg: '登录已过期，请重新登录' } } });
    assert.deepEqual([login.out.exitCode, login.r.stopped.code, login.r.items[0].outcome, login.st.writes.length], [77, 'SESSION_EXPIRED', 'ACCEPTED_UNVERIFIED', 1]);
    assert.match(login.r.items[0].detail, /read-back failed/);
});

test('an answer with no ticketNumber is ACCEPTED_UNVERIFIED with a note (which ticket is this request\'s cannot be read back)', async () => {
    const { r } = await run({ execute: true }, { ticket: { answer: { code: 0, success: true, msg: '成功', data: {} } } });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /no ticketNumber/);
    assert.deepEqual(r.items[0].readBack.info.ticketDetail, { read: false });
});

test('the platform\'s 11112 (an open appeal exists) is FAILED with its words and the existing ticket\'s reference; the row says to read before sending again', async () => {
    const { r, st, out } = await run({ execute: true }, { ticket: { duplicate: true } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.answer.code], ['FAILED', 1, 1, 11112]);
    assert.match(it.detail, /该工单已存在未结单记录/);
    assert.deepEqual(it.duplicate, { code: 11112, existingTicket: 'T-EXISTING-1' });
    assert.match(it.detail, /an open appeal already exists for this review \(ticket T-EXISTING-1\)/);
});

test('a second-confirmation answer is FAILED with the platform\'s words and its own text on the row; nothing is answered or sent again', async () => {
    const { r, st, out } = await run({ execute: true }, { ticket: { answer: { code: 403, success: false, msg: '需二次确认', data: { title: '提示', content: '继续提交将影响店铺评分' } } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.answer.code], ['FAILED', 1, 1, 403]);
    assert.deepEqual(it.platformPrompt, { title: '提示', content: '继续提交将影响店铺评分' });
    assert.match(it.detail, /需二次确认.*does not continue past it/);
});

test('refused before sending (STATE_CONFLICT, nothing written): no 申诉评价 button, a disabled one, 申诉失败, a field still needed, a required image, several lines or templates, a --field with no place', async () => {
    const conflict = async (opts, cfg, re, reads) => {
        const x = await run({ execute: true, ...opts }, cfg);
        assert.deepEqual([x.r.items[0].outcome, x.st.writes.length, x.out.exitCode], ['STATE_CONFLICT', 0, 1], JSON.stringify(opts));
        assert.match(x.r.items[0].detail, re);
        if (reads) assert.deepEqual(seq(x.h), reads);
        // the row still shows the request as far as it is known (a POST, the evaluation-appeal business type), never a request that is not the write's
        assert.deepEqual([x.r.items[0].request.method, x.r.items[0].request.body.businessType], ['POST', 'ARK_EVALUATION_APPEAL']);
    };
    await conflict({}, { reviews: { 'R-1': reviewRow({ noAppealButton: true }) } }, /no 申诉评价 button/, [REVIEW]);
    await conflict({}, { reviews: { 'R-1': reviewRow({ appealDisabled: 1, appealStatus: 2 }) } }, /disabled/, [REVIEW]);
    await conflict({}, { reviews: { 'R-1': reviewRow({ appealDisabled: 1, appealStatus: 3 }) } }, /申诉失败/, [REVIEW]);
    await conflict({ field: [] }, {}, new RegExp(`required field ${FIELD.reason}`), [REVIEW, LINES, TEMPLATES, TEMPLATE_READ]);
    const requiredImage = clone(TEMPLATE);
    field(requiredImage, FIELD.image).require = true;
    await conflict({}, { template: requiredImage }, /需要上传证据，本命令不支持/);
    await conflict({}, { lines: [{ id: 3, name: 'B端' }, { id: 4, name: 'C端' }] }, /2 business lines.*--business-line/, [REVIEW, LINES]);
    await conflict({}, { templates: [{ templateNo: TEMPLATE_NO, businessLineId: 3 }, { templateNo: 'tpl2tpl2tpl2tpl2', businessLineId: 3 }] }, /2 ticket templates.*--template/, [REVIEW, LINES, TEMPLATES]);
    await conflict({ field: [...FIELDS, 'fld99999999999999999999999999999=x'] }, {}, /the template has no CREATE-stage field/);
    await conflict({ field: [...FIELDS, `${FIELD.goods}=other`] }, {}, /read-only/);
    await conflict({}, { lines: [] }, /no business line/, [REVIEW, LINES]);
    await conflict({}, { templates: [] }, /no ticket template/, [REVIEW, LINES, TEMPLATES]);
});

test('--business-line and --template pick among several; one the platform does not list is a conflict', async () => {
    const lines = [{ id: 3, name: 'B端' }, { id: 4, name: 'C端' }];
    const ok = await run({ check: true, 'business-line': '3' }, { lines });
    assert.equal(ok.r.check.executeWould.outcome, 'SEND');
    const no = await run({ check: true, 'business-line': '9' }, { lines });
    assert.match(no.r.check.executeWould.why, /9 is not one the platform lists/);
    const templates = [{ templateNo: TEMPLATE_NO, businessLineId: 3 }, { templateNo: 'tpl2tpl2tpl2tpl2', businessLineId: 3 }];
    const picked = await run({ check: true, template: TEMPLATE_NO }, { templates });
    assert.equal(picked.r.check.executeWould.outcome, 'SEND');
    assert.deepEqual(picked.h.seen.at(-1).query, { ticketTemplateNo: TEMPLATE_NO });
});

test('a template of another business line than it was listed under, or another template than asked for, is SCHEMA_MISMATCH before anything is sent', async () => {
    const other = clone(TEMPLATE);
    other.ticketTemplateDto.businessLineId = 4;
    const a = await run({ execute: true }, { template: other });
    assert.deepEqual([a.r.items[0].outcome, a.r.items[0].notSent, a.st.writes.length], ['FAILED', true, 0]);
    const wrong = clone(TEMPLATE);
    wrong.ticketTemplateDto.templateNo = 'someother0000000000';
    const b = await run({ execute: true }, { template: wrong });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length], ['FAILED', 0]);
    assert.match(b.r.items[0].detail, /could not be read/);
});

test('a site that is not one of the tool\'s is refused before anything is read', async () => {
    await assert.rejects(() => run({ site: '' }), usage);
});

test('the answer for another review stops the run before anything is sent', async () => {
    const { r, st } = await run({ execute: true }, { answerFor: 'SOMEONE-ELSE' });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
});

test('every request — the SDK\'s reads and the create — is made as ark-app-item, the host page\'s application (not the 投诉纠纷 page the path table says)', async () => {
    const apps = [];
    const { st } = await run({ execute: true }, {}, (h) => {
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
            return t;
        };
    });
    assert.equal(st.writes.length, 1);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['ark-app-item']);
});

test('usage is checked before anything is read or sent; a write (and its --check) never goes over direct HTTP, from the flag or from XHS_TRANSPORT', async () => {
    const bad = [
        { 'review-id': undefined }, { 'review-id': 'a b' }, { 'review-type': undefined }, { 'review-type': 'x' }, { field: ['no-equals-sign'] }, { field: [`${FIELD.reason}=`] },
        { field: [FIELDS[0], FIELDS[0]] }, { 'business-line': 'abc' }, { 'business-line': '0' }, { template: 'a b' }, { template: 'x' }, { check: true, execute: true },
    ];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'review-id': 'R-1', 'review-type': '4', field: FIELDS, execute: true, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const o of [{ execute: true, transport: 'http' }, { check: true, transport: 'http' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'review-id': 'R-1', 'review-type': '4', field: FIELDS, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    const env = harness(() => { throw new Error('nothing should be sent'); });
    env.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ 'review-id': 'R-1', 'review-type': '4', field: FIELDS, execute: true }, env.ctx), usage);
    assert.equal(env.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['review-appeal'], ['review-appeal', '--review-id', 'R-1'], ['review-appeal', '--review-id', 'R-1', '--review-type', 'x'],
            ['review-appeal', '--review-id', 'R-1', '--review-type', '4', '--field', 'nope'], ['review-appeal', '--review-id', 'R-1', '--review-type', '4', '--transport', 'http', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['review-appeal', '--review-id', 'R-1', '--review-type', '4', '--field', FIELDS[0]], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.businessType, 'ARK_EVALUATION_APPEAL');
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  review-appeal /);
        assert.match((await cli(['review-appeal', '--help'], {})).stdout, /Signed as ark-app-item/);
    } finally { await chrome.close(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEnvelope, shapeOf } from '../src/envelope.mjs';

test('code 0 with success true is ok', () => {
    const e = readEnvelope('{"code":0,"success":true,"msg":"成功","data":{"a":1}}', { httpStatus: 200 });
    assert.equal(e.ok, true);
    assert.equal(e.code, 0);
    assert.equal(e.message, '成功');
    assert.equal(e.login, false);
    assert.equal(e.riskControl, false);
});

test('the 商品 module\'s code 200 with success true is ok; code 200 without a success flag is not claimed', () => {
    assert.equal(readEnvelope('{"code":200,"success":true,"msg":"ok","data":{}}').ok, true);
    assert.equal(readEnvelope('{"code":200,"msg":"ok"}').ok, false);
    assert.equal(readEnvelope('{"code":-1,"success":true,"msg":"?"}').ok, false, 'a failure code next to success true is not ok');
});

test('success false or a non-zero code is not ok, and keeps the platform words', () => {
    assert.equal(readEnvelope('{"code":0,"success":false,"msg":"参数错误"}').ok, false);
    const e = readEnvelope('{"code":-100,"success":false,"msg":"计划不存在"}');
    assert.equal(e.ok, false);
    assert.equal(e.message, '计划不存在');
});

test('a false inner response verdict makes the answer not ok', () => {
    const e = readEnvelope('{"code":0,"success":true,"msg":"成功","data":{"response":{"success":false,"msg":"余额不足"}}}');
    assert.equal(e.innerOk, false);
    assert.equal(e.ok, false);
    assert.equal(e.message, '余额不足');
});

test('an answer with neither code nor success flag is not success', () => {
    assert.equal(readEnvelope('{"data":1}').ok, null);
    assert.equal(readEnvelope('<html>').ok, null);
});

test('login only on evidence: HTTP 401, a 301/302 verify type, or the words', () => {
    assert.equal(readEnvelope('', { httpStatus: 401 }).login, true);
    assert.equal(readEnvelope('{}', { httpStatus: 200, verifyType: '301' }).login, true);
    assert.equal(readEnvelope('{"code":-1,"success":false,"msg":"登录已过期，请重新登录"}').login, true);
    assert.equal(readEnvelope('{"code":0,"success":true,"msg":"请登录后查看"}').login, false, 'an ok answer is not a login wall');
    assert.equal(readEnvelope('{"code":-1,"success":false,"msg":"无权限"}', { httpStatus: 403 }).login, false);
});

test('risk control on HTTP 461 / 471 or a verify type other than a login redirect', () => {
    assert.equal(readEnvelope('{}', { httpStatus: 461 }).riskControl, true);
    assert.equal(readEnvelope('{}', { httpStatus: 471 }).riskControl, true);
    assert.equal(readEnvelope('{}', { httpStatus: 200, verifyType: '124' }).riskControl, true);
    assert.equal(readEnvelope('{}', { httpStatus: 200, verifyType: '301' }).riskControl, false);
});

test('shape keeps keys and list lengths, never values', () => {
    assert.deepEqual(shapeOf({ b: [1, 2], a: 'x' }), { a: 'string', b: { array: 2, first: 'number' } });
});

test('marketing-data shape: an inner {success, code, data} failure under an outer success is not ok', () => {
    const good = readEnvelope('{"code":0,"success":true,"msg":"ok","data":{"success":true,"code":0,"data":{"rows":[]}}}');
    assert.equal(good.ok, true);
    assert.equal(good.innerOk, true);
    const innerFail = readEnvelope('{"code":0,"success":true,"msg":"ok","data":{"success":false,"code":10001,"msg":"参数错误","data":null}}');
    assert.equal(innerFail.ok, false);
    assert.equal(innerFail.innerOk, false);
    assert.match(innerFail.message, /参数错误/);
    const innerCode = readEnvelope('{"code":0,"success":true,"msg":"ok","data":{"success":true,"code":500,"data":{}}}');
    assert.equal(innerCode.ok, false, 'inner success with a non-success code is not ok');
});

test('a data object that merely has a "success" field is not read as an inner verdict', () => {
    const e = readEnvelope('{"code":0,"success":true,"data":{"success":false,"items":[]}}');
    assert.equal(e.ok, true);
    assert.equal(e.innerOk, null);
});

test('an inner verdict {success, error_code, message} (the review service) that is false makes the answer not ok and keeps its words, instead of the outer 成功', async () => {
    const { readEnvelope } = await import('../src/envelope.mjs');
    const bad = readEnvelope(JSON.stringify({ code: 0, success: true, msg: '成功', data: { response: { success: false, error_code: 1001, message: '回复模板数量已达上限' }, templates: [] } }), { httpStatus: 200 });
    assert.deepEqual([bad.ok, bad.innerOk, bad.message], [false, false, '回复模板数量已达上限']);
    const good = readEnvelope(JSON.stringify({ code: 0, success: true, msg: '成功', data: { response: { success: true, error_code: 0, message: '' }, templates: [] } }), { httpStatus: 200 });
    assert.deepEqual([good.ok, good.innerOk, good.message], [true, true, '成功']);
    const msgForm = readEnvelope(JSON.stringify({ code: 0, success: true, msg: '成功', data: { response: { success: false, msg: '参数错误' } } }), { httpStatus: 200 });
    assert.deepEqual([msgForm.ok, msgForm.message], [false, '参数错误'], 'the `msg` spelling still works');
});

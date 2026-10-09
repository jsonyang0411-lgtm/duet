import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEnvelope, shapeOf } from '../src/envelope.mjs';

test('the code field is found by name and kept', () => {
    assert.deepEqual(
        (({ code, codeField, ok }) => ({ code, codeField, ok }))(readEnvelope('{"st":0,"msg":"","data":{}}')),
        { code: 0, codeField: 'st', ok: true },
    );
    const q = readEnvelope('{"code":40002,"msg":"参数错误","data":null}');
    assert.equal(q.code, 40002);
    assert.equal(q.ok, false);
    assert.equal(q.message, '参数错误');
    assert.equal(q.login, false);
    assert.equal(readEnvelope('{"status_code":"0"}').code, 0);
});

test('no recognisable code is not success', () => {
    const e = readEnvelope('{"data":{"list":[]}}');
    assert.equal(e.ok, null);
    assert.equal(e.code, null);
    const t = readEnvelope('<html>oops</html>');
    assert.equal(t.parsed, false);
    assert.equal(t.ok, null);
});

test('login is only claimed on explicit words, and never on a zero code', () => {
    assert.equal(readEnvelope('{"code":10008,"msg":"用户未登录"}').login, true);
    assert.equal(readEnvelope('{"st":1,"msg":"登录过期，请重新登录"}').login, true);
    assert.equal(readEnvelope('{"code":0,"msg":"请登录后查看更多"}').login, false);
    assert.equal(readEnvelope('{"code":403,"msg":"无权限"}').login, false);
    assert.equal(readEnvelope('<html><title>请登录</title></html>').login, true);
});

test('a code seen live to mean "not logged in" counts on its own site only', () => {
    // fxg, 2026-09-28: {"st":10008,"msg":"账号未登录"} after the session was logged out.
    assert.equal(readEnvelope('{"st":10008,"msg":""}', { siteId: 'fxg' }).login, true);
    assert.equal(readEnvelope('{"st":10008,"msg":""}', { siteId: 'compass' }).login, false);
});

test('shape keeps keys and list lengths, never values', () => {
    const s = shapeOf({ code: 0, data: { list: [{ id: 1, name: 'secret' }, { id: 2 }], total: 2 } });
    assert.deepEqual(s, { code: 'number', data: { list: { array: 2, first: 'object(2)' }, total: 'number' } });
    assert.ok(!JSON.stringify(s).includes('secret'));
});

test('nested: a gateway that keeps its code inside data is read there, a top-level code always wins, and by default nothing changes', () => {
    const body = '{"data":{"status":0,"msg":"success","tag_infos":[]}}';
    assert.equal(readEnvelope(body).ok, null, 'without the option a codeless top level is not success');
    const e = readEnvelope(body, { nested: 'data' });
    assert.deepEqual([e.code, e.codeField, e.ok, e.message], [0, 'data.status', true, 'success']);
    const top = readEnvelope('{"code":5,"msg":"top","data":{"status":0}}', { nested: 'data' });
    assert.deepEqual([top.code, top.codeField, top.ok, top.message], [5, 'code', false, 'top']);
    const failed = readEnvelope('{"data":{"status":40001,"msg":"参数错误"}}', { nested: 'data' });
    assert.deepEqual([failed.code, failed.ok, failed.message], [40001, false, '参数错误']);
    assert.equal(readEnvelope('{"data":{"status":1,"msg":"账号未登录"}}', { nested: 'data' }).login, true);
    for (const inner of ['[]', 'null', '"x"', '7']) assert.equal(readEnvelope(`{"data":${inner}}`, { nested: 'data' }).ok, null, `data ${inner} carries no code`);
});

test('okCodes: a listed success code counts only when the platform says nothing but the success word', () => {
    const ok = (body, okCodes = [200]) => readEnvelope(body, { okCodes }).ok;
    assert.equal(ok('{"code":200,"message":"","data":{}}'), true);
    assert.equal(ok('{"code":200,"data":{}}'), true);
    assert.equal(ok('{"code":200,"message":"success"}'), true);
    assert.equal(ok('{"code":200,"msg":"","message":"success"}'), true, 'an empty field next to the success word');
    assert.equal(ok('{"code":200,"message":"","msg":"测试失败"}'), false, 'words in the second field are the platform\'s words too');
    assert.equal(ok('{"code":200,"msg":"success","message":"bad"}'), false, 'the success word in one field does not excuse another');
    assert.equal(ok('{"code":201,"message":""}'), false, 'only the listed code');
    assert.equal(ok('{"code":200,"message":""}', []), false, 'default: 200 is not success');
    assert.equal(readEnvelope('{"code":200,"message":""}').ok, false);
    assert.equal(ok('{"code":"200","message":""}'), false, 'a text "200" is not the number the endpoint was seen to send');
    assert.equal(ok('{"code":0,"msg":""}'), true, '0 stays success');
    assert.equal(readEnvelope('{"code":"0"}').ok, true, 'a text "0" is read as 0, as it always was');
    assert.equal(ok('{"data":{}}'), null, 'no code is still no verdict');
    const login = readEnvelope('{"code":200,"message":"请登录"}', { okCodes: [200] });
    assert.deepEqual([login.ok, login.login], [false, true]);
    for (const bad of [200, '200', [1.5], ['200'], [NaN]]) assert.throws(() => readEnvelope('{}', { okCodes: bad }), TypeError, String(bad));
});

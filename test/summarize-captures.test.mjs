import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, summarize } from '../tools/summarize-captures.mjs';

function capture(dir, name, raw, landing = null) {
    const f = path.join(dir, `${name}.json`);
    fs.writeFileSync(f, JSON.stringify({ landing, raw }));
    return f;
}

test('shell endpoints are listed once, page endpoints with names only, values never', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-sum-'));
    const shell = { method: 'GET', url: 'https://fxg.jinritemai.com/byteshop/menu/list/v2?_=1&__token=SECRET', status: 200, responseBody: '{"code":0}' };
    const files = [
        capture(dir, 'a', [shell, { method: 'GET', url: 'https://fxg.jinritemai.com/product/tproduct/list?page=0&a_bogus=zz&title=SECRETTITLE', status: 200, responseBody: '{"st":0,"data":[{"name":"SECRETNAME"}]}' }]),
        capture(dir, 'b', [shell, { method: 'POST', url: 'https://fxg.jinritemai.com/stock/manage/list?aid=4272', status: 200, requestBody: '{"page":1,"secret":"SECRETBODY"}', responseBody: '{"code":0}' }]),
        capture(dir, 'c', [shell, { method: 'GET', url: 'https://other.example.com/x', status: 200 }]),
    ];
    const md = render(summarize('fxg', files, new Set(['/product/tproduct/list'])), 'T');
    assert.match(md, /`GET \/byteshop\/menu\/list\/v2`/);
    assert.match(md, /\| GET \| `\/product\/tproduct\/list` \| page, title \|  \| 是 \| 200 \| st 0 \| 有 \|/);
    assert.match(md, /\| POST \| `\/stock\/manage\/list` \| aid \| page, secret \|  \| 200 \| code 0 \| — \|/);
    assert.doesNotMatch(md, /SECRET/);
    assert.doesNotMatch(md, /other\.example/);
});

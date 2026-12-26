// `custom-crowd` (the 创建人群 page's save and the 自定义人群 delete button) against a simulated platform: crowd_v2 lists the two tabs 12 a page, POST crm/crowd creates a custom crowd (the
// rule is JSON text; the platform may write it back differently), DELETE crm/crowd?id= removes one. Asserted: the page's rule builder and sentence, the body, the DELETE with its id in
// the URL, both lists read before a delete and the custom list read in full (several pages) before and after, the refusals, and the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    RELATIONS, SHOP_LABELS, WINDOW_TAGS, buildCondition, canonicalRule, createBody, deleteQuery, describeCrowd, judgeCrowd, observedAfter, parseTags, requestedAfter,
} from '../src/ark/crowd-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/custom-crowd.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const CROWD = '/api/edith/crm/crowd';
const LIST = '/api/edith/crm/crowd_v2';
const OFFICIAL = [1, 2, 3, 4, 5].map((i) => ({ id: `OFF${i}`, name: `官方${i}`, custom: false, crowdDesc: 'x', baseCondition: '{"relation":"and","children":[]}', estimateCrowdCounts: 10, crowdInsightStatus: 0 }));
const RULE_NEW = { relation: 'and', children: [{ k: 7000033, v: 1, o: 'EQUAL' }] };
const crowd = (id, name, rule = RULE_NEW, desc = '新客') => ({ id, name, custom: true, crowdDesc: desc, baseCondition: JSON.stringify(rule), estimateCrowdCounts: 0, crowdInsightStatus: 0 });

/** The simulated platform: the two tabs (12 a page, count = the tab's total), create and delete of custom crowds; the platform can rewrite the JSON text, ignore a write, or answer no. */
function platform({ custom = [], reformat = false, ignore = false, answer, descOverride, lieCount } = {}) {
    const st = { custom: custom.map((c) => ({ ...c })), writes: [], next: 500, listCalls: [] };
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === LIST) {
            st.listCalls.push(r.query);
            const rows = r.query.custom === 'true' ? st.custom : OFFICIAL;
            const size = Number(r.query.pageSize);
            const page = Number(r.query.pageNo);
            return ok({ recCrowdInfoList: rows.slice((page - 1) * size, page * size), count: r.query.custom === 'true' && lieCount !== undefined ? lieCount : rows.length });
        }
        if (r.pathname === CROWD && (r.method === 'POST' || r.method === 'DELETE')) {
            st.writes.push({ method: r.method, body: r.body, query: r.query, rawBody: r.rawBody, search: r.search });
            if (answer) return answer;
            if (!ignore) {
                if (r.method === 'POST') {
                    const info = r.body.recCrowdInfo;
                    st.next += 1;
                    const rule = JSON.parse(info.baseCondition);
                    const text = reformat ? JSON.stringify({ children: rule.children, relation: rule.relation }, null, 1) : info.baseCondition;
                    st.custom.push({ id: `C${st.next}`, name: info.name, custom: true, crowdDesc: descOverride ?? info.crowdDesc, baseCondition: text, estimateCrowdCounts: 0, crowdInsightStatus: 0 });
                } else st.custom = st.custom.filter((c) => String(c.id) !== r.query.id);
            }
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const paths = (h) => h.seen.map((s) => `${s.method} ${s.pathname}${s.method === 'GET' ? `?custom=${s.query.custom}&pageNo=${s.query.pageNo}` : ''}`);
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

// ════════ the pure parts ════════

test('parseTags: the shop labels, the windowed tags and 支付 with its range, as the page offers them — and the page\'s own rules (one of 新客 老客 流失, 1..100, min <= max, each tag once)', () => {
    assert.deepEqual(parseTags(['新客']), [{ kind: 'label', label: '新客', id: 7000033 }]);
    assert.deepEqual(parseTags(['浏览商详:30']), [{ kind: 'window', label: '浏览商详', days: 30, id: 7000024 }]);
    assert.deepEqual(parseTags(['支付:90:2-5']), [{ kind: 'pay', label: '支付', days: 90, id: 7000029, min: 2, max: 5 }]);
    assert.deepEqual(parseTags(['认知', '兴趣', '意向', '分享', '忠诚', '粉丝', '老客']).map((t) => t.id), [7000038, 7000039, 7000040, 7000043, 7000044, 7000007, 7000034]);
    assert.deepEqual(Object.entries(WINDOW_TAGS).map(([k, v]) => [k, Object.values(v.ids)]), [['浏览商详', [7000023, 7000024, 7000025, 7000026]], ['浏览店铺页', [7000015, 7000016, 7000017, 7000018]], ['加购', [7000019, 7000020, 7000021, 7000022]], ['支付', [7000027, 7000028, 7000029, 7000030]]]);
    assert.equal(Object.keys(SHOP_LABELS).length, 9);
    for (const bad of [[], undefined, ['随便'], ['新客:30'], ['浏览商详'], ['浏览商详:14'], ['浏览商详:30:2-3'], ['支付:30'], ['支付:30:0-5'], ['支付:30:2-101'], ['支付:30:5-2'], ['支付:30:a-b'], ['支付:30:2-'], ['支付:30:2-5x'], ['支付:30:-5'], ['支付:30:2.5-5'], ['支付:30:2-5:9'], ['浏览商详:30:2:3'],
        ['新客', '老客'], ['新客', '流失'], ['新客', '新客'], ['浏览商详:7', '浏览商详:7'], ['新客:1:2:3:4']]) {
        assert.throws(() => parseTags(bad), usage, JSON.stringify(bad));
    }
    assert.equal(parseTags(['浏览商详:7', '浏览商详:30']).length, 2, 'the same tag over two windows is two tags');
});

test('buildCondition is the page\'s builder: {relation, children}, a leaf {k, v, o} per tag, 支付 as ONE child with a GREATER and a LESS_EQUAL; describeCrowd is the page\'s sentence joined by 且 / 或', () => {
    const tags = parseTags(['新客', '浏览商详:30', '支付:30:2-5']);
    assert.equal(JSON.stringify(buildCondition('and', tags)), '{"relation":"and","children":[{"k":7000033,"v":1,"o":"EQUAL"},{"k":7000024,"v":0,"o":"GREATER"},{"relation":"and","children":[{"k":7000028,"v":2,"o":"GREATER"},{"k":7000028,"v":5,"o":"LESS_EQUAL"}]}]}');
    assert.equal(buildCondition('or', parseTags(['加购:7'])).relation, 'or');
    assert.equal(describeCrowd('and', tags), '新客且近30天浏览过商详且近30天支付2-5次');
    assert.equal(describeCrowd('or', parseTags(['浏览店铺页:7', '加购:180', '粉丝'])), '近7天浏览过店铺页或近180天加购过商品或粉丝');
    assert.deepEqual(RELATIONS, { and: '且', or: '或' });
    assert.throws(() => buildCondition('xor', tags), usage);
});

test('createBody is the page\'s body: recCrowdInfo {name, custom, crowdDesc, baseCondition-as-text} in that order; deleteQuery takes the id as it is', () => {
    const b = createBody({ name: 'xhs-test 人群', relation: 'and', tags: parseTags(['新客']) });
    assert.deepEqual(Object.keys(b), ['recCrowdInfo']);
    assert.deepEqual(Object.keys(b.recCrowdInfo), ['name', 'custom', 'crowdDesc', 'baseCondition']);
    assert.deepEqual([b.recCrowdInfo.name, b.recCrowdInfo.custom, b.recCrowdInfo.crowdDesc, typeof b.recCrowdInfo.baseCondition], ['xhs-test 人群', true, '新客', 'string']);
    assert.deepEqual(JSON.parse(b.recCrowdInfo.baseCondition), RULE_NEW);
    for (const name of ['', '   ', undefined, 5]) assert.throws(() => createBody({ name, tags: parseTags(['新客']) }), usage, String(name));
    assert.deepEqual(deleteQuery('C501'), { id: 'C501' });
    for (const bad of [undefined, '', 'a b', 'a/b', 7]) assert.throws(() => deleteQuery(bad), usage, String(bad));
});

test('canonicalRule does not care about key order or spacing; judgeCrowd: the same name and rule is already there, an official crowd is not deleted, an id that is not there is already gone', () => {
    assert.equal(canonicalRule({ children: [{ o: 'EQUAL', v: 1, k: 7000033 }], relation: 'and' }), canonicalRule(RULE_NEW));
    assert.notEqual(canonicalRule({ ...RULE_NEW, relation: 'or' }), canonicalRule(RULE_NEW));
    const parsed = (id, name, rule = RULE_NEW) => ({ id, name, rule });
    const custom = [parsed('C1', 'a'), parsed('C2', 'b', { relation: 'or', children: RULE_NEW.children })];
    assert.equal(judgeCrowd('create', { custom, recommended: [], name: 'a', rule: RULE_NEW }).atDesired, true);
    assert.deepEqual(judgeCrowd('create', { custom, recommended: [], name: 'a', rule: { relation: 'or', children: RULE_NEW.children } }), {}, 'the same name over another rule is another crowd');
    assert.deepEqual(judgeCrowd('create', { custom, recommended: [], name: 'new', rule: RULE_NEW }), {});
    assert.match(judgeCrowd('delete', { custom, recommended: [parsed('OFF1', 'x')], id: 'OFF1' }).conflict, /official recommended crowd/);
    assert.equal(judgeCrowd('delete', { custom, recommended: [], id: 'C1' }).row.id, 'C1');
    assert.equal(judgeCrowd('delete', { custom, recommended: [], id: 'GONE' }).atDesired, true);
    assert.equal(judgeCrowd('delete', { custom: [parsed(7, 'n')], recommended: [], id: '7' }).row.id, 7, 'ids are compared as text');
});

test('observedAfter / requestedAfter: a create shows a NEW crowd with the name, the rule and the sentence and one more; a delete shows the id gone and one less', () => {
    const before = [{ id: 'C1', name: 'a', rule: RULE_NEW, description: '新客' }];
    const mine = { id: 'C2', name: 'b', rule: { children: RULE_NEW.children, relation: 'and' }, description: '新客' };
    assert.deepEqual(requestedAfter('create', { before, rule: RULE_NEW, crowdDesc: '新客' }), { ruleOfNew: canonicalRule(RULE_NEW), descriptionOfNew: '新客', count: 2 });
    assert.deepEqual(observedAfter('create', { before, after: [...before, mine], name: 'b', rule: RULE_NEW }), { id: 'C2', observed: { ruleOfNew: canonicalRule(RULE_NEW), descriptionOfNew: '新客', count: 2 } });
    assert.deepEqual(observedAfter('create', { before, after: before, name: 'b', rule: RULE_NEW }), { id: null, observed: { ruleOfNew: undefined, descriptionOfNew: undefined, count: 1 } });
    assert.equal(observedAfter('create', { before, after: [...before, { ...mine, name: 'other' }], name: 'b', rule: RULE_NEW }).id, null, 'a new crowd with another name is not this one');
    const twin = { id: 'C1', name: 'a', rule: RULE_NEW, description: '新客' };
    assert.equal(observedAfter('create', { before: [twin], after: [twin], name: 'a', rule: RULE_NEW }).id, null, 'a crowd that was already there is not the one just created');
    assert.equal(observedAfter('create', { before, after: [...before, { ...mine, rule: { relation: 'or', children: RULE_NEW.children } }], name: 'b', rule: RULE_NEW }).id, null, 'a new crowd with the name but another rule is not this one');
    assert.deepEqual(requestedAfter('delete', { before }), { present: false, count: 0 });
    assert.deepEqual(observedAfter('delete', { before, after: [], id: 'C1' }), { id: 'C1', observed: { present: false, count: 0 } });
    assert.equal(observedAfter('delete', { before, after: before, id: 'C1' }).observed.present, true);
});

test('the registry: the create body is held to the page\'s (no overrideCrowdId, custom true, a name, a rule that is JSON with a relation and a tag), the delete has its id in the URL and no body; neither is a read; the path is signed as ark-app-circle', () => {
    const create = (recCrowdInfo) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${CROWD}`, body: JSON.stringify({ recCrowdInfo }) });
    const good = { name: 'xhs-test', custom: true, crowdDesc: '新客', baseCondition: JSON.stringify(RULE_NEW) };
    assert.equal(assertWriteRequest(create(good), 'users.crowd.create').id, 'users.crowd.create');
    for (const bad of [{ ...good, overrideCrowdId: 'OFF1' }, { ...good, custom: false }, { ...good, name: '' }, { ...good, crowdDesc: 5 }, { ...good, baseCondition: 'not json' },
        { ...good, baseCondition: JSON.stringify({ relation: 'xor', children: RULE_NEW.children }) }, { ...good, baseCondition: JSON.stringify({ relation: 'and', children: [] }) }, { ...good, baseCondition: JSON.stringify({ relation: 'and', children: {} }) }, { ...good, baseCondition: JSON.stringify({ relation: 'and', children: 'x' }) }, { ...good, id: 'C1' }, null, 'x']) {
        assert.throws(() => assertWriteRequest(create(bad), 'users.crowd.create'), refused, JSON.stringify(bad)?.slice(0, 60));
    }
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${CROWD}`, body: JSON.stringify({ recCrowdInfo: good, other: 1 }) }, 'users.crowd.create'), refused);
    const del = (qs, body) => ({ method: 'DELETE', url: `https://ark.xiaohongshu.com${CROWD}${qs}`, ...(body !== undefined ? { body } : {}) });
    assert.equal(assertWriteRequest(del('?id=C501'), 'users.crowd.delete').id, 'users.crowd.delete');
    for (const bad of [del(''), del('?id='), del('?id=a%2Fb'), del('?id=C1&from=ark'), del('?id=C1', '{}')]) assert.throws(() => assertWriteRequest(bad, 'users.crowd.delete'), refused);
    assert.equal(isReadRequest('POST', CROWD), false);
    assert.equal(isReadRequest('DELETE', CROWD), false);
    assert.equal(profileForPath(CROWD).appId, 'ark-app-circle');
    assert.deepEqual([writeEntry('users.crowd.create').risk, writeEntry('users.crowd.create').undo, writeEntry('users.crowd.delete').undo, writeEntry('users.crowd.delete').risk], ['internal', 'users.crowd.delete', null, 'internal']);
});

// ════════ the command ════════

test('preview: the exact create body (the rule as JSON text) or the DELETE with its id in the URL; nothing read, nothing sent', async () => {
    const c = await run({ action: 'create', name: 'xhs-test 新客', tag: ['新客', '浏览商详:30'], relation: 'or' }, {});
    assert.deepEqual([c.h.seen.length, c.r.summary.overall, c.r.write.id, c.r.crowdDesc], [0, 'PREVIEW_ONLY', 'users.crowd.create', '新客或近30天浏览过商详']);
    assert.deepEqual(c.r.items[0].request.body.recCrowdInfo, { name: 'xhs-test 新客', custom: true, crowdDesc: '新客或近30天浏览过商详', baseCondition: JSON.stringify(c.r.baseCondition) });
    assert.equal(c.r.baseCondition.relation, 'or');
    const d = await run({ action: 'delete', id: 'C501' }, {});
    assert.deepEqual([d.h.seen.length, d.r.write.id], [0, 'users.crowd.delete']);
    assert.deepEqual(d.r.items[0].request, { method: 'DELETE', url: `https://ark.xiaohongshu.com${CROWD}?id=C501` });
});

test('create: the custom list is read in full, ONE POST is sent as the page sends it, the list is read again; a new crowd with the name, the rule and the sentence and one more → VERIFIED_SUCCESS, and the undo deletes it', async () => {
    const existing = Array.from({ length: 13 }, (_, i) => crowd(`E${i}`, `existing ${i}`, { relation: 'and', children: [{ k: 7000034, v: 1, o: 'EQUAL' }] }, '老客'));
    const { r, h, st, out } = await run({ action: 'create', name: 'xhs-test 新客', tag: ['新客'], execute: true }, { custom: existing });
    assert.deepEqual(paths(h), ['GET /api/edith/crm/crowd_v2?custom=true&pageNo=1', 'GET /api/edith/crm/crowd_v2?custom=true&pageNo=2', `POST ${CROWD}`, 'GET /api/edith/crm/crowd_v2?custom=true&pageNo=1', 'GET /api/edith/crm/crowd_v2?custom=true&pageNo=2'],
        '13 crowds are two pages of 12; a create reads no official list');
    assert.deepEqual(h.seen[0].query, { custom: 'true', pageSize: '12', pageNo: '1', version: '10' });
    assert.equal(h.seen[2].rawBody, JSON.stringify({ recCrowdInfo: { name: 'xhs-test 新客', custom: true, crowdDesc: '新客', baseCondition: JSON.stringify(RULE_NEW) } }));
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.custom.length, it.targetId], ['VERIFIED_SUCCESS', 0, 14, `C${st.next}`]);
    assert.deepEqual(it.readBack.matched, ['ruleOfNew', 'descriptionOfNew', 'count']);
    assert.deepEqual(it.state, { customCrowds: { before: 13, after: 14 } });
    assert.equal(it.undo, `xhs custom-crowd --action delete --id C${st.next} --execute`);
});

test('create: the platform writing the rule back with other key order and spacing is the same rule; a different sentence is not what was asked', async () => {
    const re = await run({ action: 'create', name: 'xhs-test', tag: ['新客', '加购:30'], execute: true }, { reformat: true });
    assert.equal(re.r.items[0].outcome, 'VERIFIED_SUCCESS');
    const other = await run({ action: 'create', name: 'xhs-test', tag: ['新客'], execute: true }, { descOverride: '另一句话' });
    assert.equal(other.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.r.items[0].readBack.mismatched, [{ field: 'descriptionOfNew', requested: '新客', observed: '另一句话' }]);
});

test('create: the same name with the same rule already saved → NO_CHANGE_NEEDED (nothing sent); the same name over another rule is another crowd and is created', async () => {
    const same = await run({ action: 'create', name: 'xhs-test', tag: ['新客'], execute: true }, { custom: [crowd('C1', 'xhs-test')] });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const other = await run({ action: 'create', name: 'xhs-test', tag: ['老客'], execute: true }, { custom: [crowd('C1', 'xhs-test')] });
    assert.deepEqual([other.r.items[0].outcome, other.st.writes.length, other.st.custom.length], ['VERIFIED_SUCCESS', 1, 2]);
});

test('delete: BOTH lists are read (an official id is refused), ONE DELETE with the id in the URL and no body, the custom list read again; the id gone and one less → VERIFIED_SUCCESS (no undo: the page says it cannot be brought back)', async () => {
    const { r, h, st, out } = await run({ action: 'delete', id: 'C7', execute: true }, { custom: [crowd('C7', 'xhs-test'), crowd('C8', 'keep')] });
    assert.deepEqual(paths(h), ['GET /api/edith/crm/crowd_v2?custom=true&pageNo=1', 'GET /api/edith/crm/crowd_v2?custom=false&pageNo=1', `DELETE ${CROWD}`, 'GET /api/edith/crm/crowd_v2?custom=true&pageNo=1']);
    assert.deepEqual([h.seen[2].search, h.seen[2].rawBody], ['?id=C7', null]);
    assert.deepEqual([r.items[0].outcome, out.exitCode, st.custom.map((c) => c.id)], ['VERIFIED_SUCCESS', 0, ['C8']]);
    assert.equal('undo' in r.items[0], false);
});

test('delete refused or not needed: an official crowd (STATE_CONFLICT), an id that is not there (NO_CHANGE_NEEDED) — nothing is sent for either', async () => {
    const off = await run({ action: 'delete', id: 'OFF1', execute: true }, { custom: [crowd('C1', 'a')] });
    assert.equal(off.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(off.r.items[0].detail, /official recommended crowd/);
    const gone = await run({ action: 'delete', id: 'NOPE', execute: true }, { custom: [crowd('C1', 'a')] });
    assert.equal(gone.r.items[0].outcome, 'NO_CHANGE_NEEDED');
    for (const x of [off, gone]) assert.equal(x.st.writes.length, 0);
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with the recheck read; one that says no → FAILED with its words', async () => {
    const ignored = await run({ action: 'create', name: 'xhs-test', tag: ['新客'], execute: true }, { ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.unverified, ['ruleOfNew', 'descriptionOfNew']);
    assert.match(ignored.r.items[0].recheck, /xhs crowds --tab custom/);
    assert.equal(ignored.out.exitCode, 1);
    const no = await run({ action: 'delete', id: 'C1', execute: true }, { custom: [crowd('C1', 'a')], answer: { code: -1, success: false, msg: '该人群已被引用' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    assert.match(no.r.items[0].detail, /该人群已被引用/);
});

test('a custom list that cannot be read whole (the platform\'s count says more than the pages hold) → nothing is sent, FAILED/notSent: the write could not be judged or read back', async () => {
    const existing = Array.from({ length: 13 }, (_, i) => crowd(`E${i}`, `existing ${i}`));
    for (const action of [{ action: 'create', name: 'xhs-test', tag: ['新客'] }, { action: 'delete', id: 'E1' }]) {
        const { r, st, out } = await run({ ...action, execute: true }, { custom: existing, lieCount: 30 });
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], action.action);
        assert.match(r.items[0].detail, /not read whole/);
    }
});

test('every request of the command (the list reads and the write) is signed as ark-app-circle, the application of the page', async () => {
    const { h } = await run({ action: 'create', name: 'xhs-test', tag: ['新客'], execute: true }, {});
    assert.ok(h.seen.length >= 3);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, 'ark-app-circle', `${s.method} ${s.pathname}`);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { action: 'edit' }, { action: 'create' }, { action: 'create', name: 'x' }, { action: 'create', name: 'x', tag: ['随便'] }, { action: 'create', name: '', tag: ['新客'] }, { action: 'create', name: 'x', tag: ['新客'], relation: 'xor' },
        { action: 'create', name: 'x', tag: ['新客'], id: 'C1' }, { action: 'delete' }, { action: 'delete', id: 'a b' }, { action: 'delete', id: 'C1', name: 'x' }, { action: 'delete', id: 'C1', tag: ['新客'] }, { action: 'delete', id: 'C1', relation: 'and' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ action: 'delete', id: 'C1', execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['custom-crowd'], ['custom-crowd', '--action', 'create'], ['custom-crowd', '--action', 'create', '--name', 'x', '--tag', '新客,老客'], ['custom-crowd', '--action', 'delete']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['custom-crowd', '--action', 'create', '--name', 'xhs-test', '--tag', '新客,浏览商详:30'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).crowdDesc, '新客且近30天浏览过商详');
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  custom-crowd /);
    } finally { await chrome.close(); }
});

// `warehouse-set` (仓库管理: 新建仓库, 编辑仓库, 配置配送地区) against a simulated platform: the seller_warehouse list (with its inner envelope), the zone dictionary the cascaders read, and the
// three writes. Asserted: the page's bodies in snake_case and key order, the registry's hold on them, the page's own form rules, the zone path held to the dictionary (the warehouse's
// zone must be a leaf), what is read before and after, every outcome that is not clean, that the address and the contact are never printed, and that nothing is sent without
// --execute, over HTTP, or twice. The account the command was built on has no warehouse of its own: every row here is a fabricated shape that follows the page code, and the zone
// dictionary is the shape read on the real platform (2026-10-13: data.data_list of {code, name, upper, leaf_flag, …}, four levels, 12-digit towns as leaves).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    WAREHOUSE_CODE_MAX, WAREHOUSE_NAME_MAX, WAREHOUSE_WRITE_PATHS, checkZonePath, contactProblem, coverageAfter, coverageBody, findWarehouse, observedCoverage, observedWarehouse,
    parseWarehouseRow, parseZonePath, parseZones, requestedCoverage, requestedWarehouse, shellWord, updateForm, warehouseAddressProblem, warehouseCodeProblem, warehouseCoverageProblem,
    warehouseFormBody, warehouseFormProblem, warehouseNameProblem, zonesQuery,
} from '../src/ark/warehouse-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/warehouse-set.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const W = '/api/edith/logistics/warehouse/';
const LIST = `${W}seller_warehouse/list`;
const CREATE = `${W}seller_warehouse/create`;
const UPDATE = `${W}seller_warehouse/update`;
const COVERAGE = `${W}warehouse_coverage/update`;
const ZONES = '/api/edith/zone_info/zones';
const clone = (o) => JSON.parse(JSON.stringify(o));
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const pathOf = (p) => `https://ark.xiaohongshu.com${p}`;

// the dictionary: the real shape (data_list of {code, name, upper, leaf_flag, …}), a few zones of it
const z = (code, name, upper, leaf = false) => ({ code, name, upper, leaf_flag: leaf, short_name: '', initial_pinyin: 'x', pinyin: 'x', is_active: 1 });
const TREE = {
    1: [z('110000', '北京', '1'), z('310000', '上海', '1')],
    110000: [z('110100', '北京市', '110000')],
    110100: [z('110101', '东城区', '110100'), z('110102', '西城区', '110100')],
    110101: [z('110101001000', '东华门街道', '110101', true), z('110101002000', '景山街道', '110101', true)],
    310000: [z('310100', '上海市', '310000')],
    310100: [z('310101', '黄浦区', '310100')],
    310101: [z('310101001000', '豫园街道', '310101', true)],
};
const chainOf = (code) => {
    for (const kids of Object.values(TREE)) {
        const hit = kids.find((k) => k.code === code);
        if (hit) return hit.upper === '1' ? [code] : [...chainOf(hit.upper), code];
    }
    throw new Error(`unknown zone ${code}`);
};

const FOREIGN = { address: 'ADDRESS-SECRET', contact_name: 'CONTACT-SECRET', contact_tel: 'TEL-SECRET' };
/** A warehouse list row as the wire writes it (snake_case, as the page's transform converts it); the page code's names are the camelCase of these. */
const whRow = (o = {}) => ({
    code: 'WH01', name: '测试仓', province_code: '110000', city_code: '110100', area_code: '110101', town_code: '110101001000', province: '北京', city: '北京市', area: '东城区', ...FOREIGN,
    coverage_list: [{ province: '北京', city: '北京市', area: '东城区', province_code: '110000', city_code: '110100', area_code: '110101' }], ...o,
});
const chainFields = (code) => {
    const c = chainOf(code);
    return { province_code: c[0], city_code: c[1] ?? '', area_code: c[2] ?? '', town_code: c[3] ?? '' };
};
const coverageEntry = (code) => {
    const c = chainOf(code);
    return { province: 'P', city: c[1] ? 'C' : '', area: c[2] ? 'A' : '', province_code: c[0], city_code: c[1] ?? '', area_code: c[2] ?? '' };
};

/**
 * The simulated platform. `apply` is what the writes do: 'apply', 'ignore' (answers ok, changes nothing), 'expand' (a coverage zone that has children is stored as its children).
 * `pageSize` of the list is the page's 10; `listAnswer` replaces the list answer; `zonesAnswer` the dictionary's.
 */
function platform({ rows = [whRow()], apply = 'apply', answer, listAnswer, zonesAnswer, listSize } = {}) {
    const st = { rows: clone(rows), writes: [], listReads: 0, zoneReads: [] };
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.listReads += 1;
            if (listAnswer) return listAnswer;
            const size = Number(r.query.page_size);
            const page = Number(r.query.page_no);
            const shown = listSize ?? st.rows.length;
            return ok({ success: true, code: 0, data: st.rows.slice((page - 1) * size, page * size), count: shown });
        }
        if (r.pathname === ZONES) {
            st.zoneReads.push(r.query.upper);
            if (zonesAnswer) return zonesAnswer;
            assert.equal(r.query.filter_non_continental, 'true');
            return ok({ data_list: TREE[r.query.upper] ?? [] });
        }
        if (r.pathname === CREATE || r.pathname === UPDATE || r.pathname === COVERAGE) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, method: r.method });
            if (answer) return answer;
            if (apply === 'ignore') return ok({ success: true, code: 0 });
            if (r.pathname === CREATE) st.rows.push({ ...FOREIGN, code: r.body.code, name: r.body.name, ...chainFields(r.body.zone_code), address: r.body.address, contact_name: r.body.contact_name, contact_tel: r.body.contact_tel, coverage_list: [] });
            else if (r.pathname === UPDATE) {
                const row = st.rows.find((x) => x.code === r.body.code);
                Object.assign(row, { name: r.body.name, ...chainFields(r.body.zone_code), address: r.body.address, contact_name: r.body.contact_name, contact_tel: r.body.contact_tel });
            } else {
                const row = st.rows.find((x) => x.code === r.body.wh_code);
                const codes = apply === 'expand' ? r.body.zone_list.flatMap((c) => (TREE[c] && chainOf(c).length < 3 ? TREE[c].map((k) => k.code) : [c])) : r.body.zone_list;
                row.coverage_list = codes.map(coverageEntry);
            }
            return ok({ success: true, code: 0 });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const FULL = '110000/110100/110101/110101001000';
const createOpts = { action: 'create', code: 'WH02', name: '新仓', zone: '310000/310100/310101/310101001000', address: 'A-SECRET-2', 'contact-name': 'N-SECRET-2', 'contact-tel': 'T-SECRET-2', execute: true };
const run = async (opts, cfg, mod = cmd) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await mod.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '').replace('logistics/warehouse/', '')}`);
const noSecret = (r) => assert.equal(/SECRET/.test(JSON.stringify(r)), false, 'no address, contact or phone is printed');

// ════════ the page's form rules and the bodies ════════

test('the page\'s 仓库编码 / 仓库名称 / 地址 rules, verbatim: required, letters digits underscore, not only underscores, at most 24 / 50; the address must not be empty', () => {
    assert.equal(warehouseCodeProblem('WH_01'), null);
    assert.equal(warehouseCodeProblem('a'.repeat(WAREHOUSE_CODE_MAX)), null);
    assert.equal(warehouseCodeProblem(''), '仓库编码必填');
    assert.equal(warehouseCodeProblem('___'), '仓库编码不允许仅使用下划线');
    assert.equal(warehouseCodeProblem('WH 01'), '仓库编码仅允许使用字母、数字、下划线');
    assert.equal(warehouseCodeProblem('仓库1'), '仓库编码仅允许使用字母、数字、下划线');
    assert.match(warehouseCodeProblem('a'.repeat(WAREHOUSE_CODE_MAX + 1)), /at most 24/);
    assert.equal(warehouseCodeProblem(7), '仓库编码必填');
    assert.equal(warehouseNameProblem('仓'.repeat(WAREHOUSE_NAME_MAX)), null);
    assert.match(warehouseNameProblem('仓'.repeat(WAREHOUSE_NAME_MAX + 1)), /at most 50/);
    assert.equal(warehouseNameProblem('   '), '仓库名称必填');
    assert.equal(warehouseAddressProblem('SOHO-C座388号'), null);
    assert.equal(warehouseAddressProblem(' '), '仓库详细地址必填');
    assert.equal(contactProblem('', 'contact_name'), null, 'a contact may be empty');
    assert.match(contactProblem(5, 'contact_tel'), /must be a text/);
    assert.match(contactProblem('x'.repeat(51), 'contact_tel'), /at most 50/);
});

test('warehouseFormBody: the six keys in the page\'s order, snake_case on the wire; the zone is the LAST element of the path', () => {
    const body = warehouseFormBody({ code: 'WH01', name: 'N', zoneCode: '110101001000', address: 'A', contactName: 'C', contactTel: 'T' });
    assert.equal(JSON.stringify(body), '{"code":"WH01","name":"N","zone_code":"110101001000","address":"A","contact_name":"C","contact_tel":"T"}');
    assert.equal(WAREHOUSE_WRITE_PATHS.create, 'edith:/logistics/warehouse/seller_warehouse/create');
    assert.equal(WAREHOUSE_WRITE_PATHS.update, 'edith:/logistics/warehouse/seller_warehouse/update');
    assert.equal(WAREHOUSE_WRITE_PATHS.coverage, 'edith:/logistics/warehouse/warehouse_coverage/update');
    assert.equal(JSON.stringify(coverageBody({ code: 'WH01', zoneList: ['110101', '310101'] })), '{"wh_code":"WH01","zone_list":["110101","310101"]}');
});

test('the registry holds create and update to the page\'s form: all six keys, the page\'s code / name rules, a zone code, a non-empty address, a text contact, no other key and no "continue" flag; the preview\'s null is refused', () => {
    const good = { code: 'WH01', name: '仓', zone_code: '110101001000', address: 'A', contact_name: '', contact_tel: '' };
    for (const [id, path] of [['warehouse.create', CREATE], ['warehouse.update', UPDATE]]) {
        const send = (b) => ({ method: 'POST', url: pathOf(path), body: JSON.stringify(b) });
        assert.equal(assertWriteRequest(send(good), id).id, id);
        const without = (k) => Object.fromEntries(Object.entries(good).filter(([key]) => key !== k));
        for (const k of Object.keys(good)) assert.throws(() => assertWriteRequest(send(without(k)), id), refused, `no ${k}`);
        for (const [bad, why] of [
            [{ ...good, code: '___' }, 'only underscores'], [{ ...good, code: 'a b' }, 'a space in the code'], [{ ...good, code: 'a'.repeat(25) }, 'a 25-character code'], [{ ...good, name: '' }, 'no name'],
            [{ ...good, name: 'n'.repeat(51) }, 'a 51-character name'], [{ ...good, zone_code: '' }, 'no zone'], [{ ...good, zone_code: 'a/b' }, 'a path-like zone'], [{ ...good, zone_code: null }, 'the preview\'s null zone'],
            [{ ...good, name: null }, 'the preview\'s null name'], [{ ...good, address: '' }, 'an empty address'], [{ ...good, address: null }, 'a null address'], [{ ...good, contact_name: 5 }, 'a numeric contact'],
            [{ ...good, contact_tel: null }, 'a null phone'], [{ ...good, force: true }, 'a continue flag'], [{ ...good, ignoreWarning: true }, 'another flag'], [{ ...good, id: 7 }, 'a key the page does not send'],
            [{ ...good, zoneCode: 'x' }, 'a camelCase twin'],
        ]) assert.throws(() => assertWriteRequest(send(bad), id), refused, `${id}: ${why}`);
    }
    assert.equal(warehouseFormProblem(good), null);
    for (const [id, risk, undo] of [['warehouse.create', 'config', null], ['warehouse.update', 'config', 'self']]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.live, e.read, e.keys], [risk, undo, null, 'warehouses', ['code', 'name', 'zone_code', 'address', 'contact_name', 'contact_tel']], id);
        assert.equal(isReadRequest('POST', e.path), false);
    }
    assert.match(writeEntry('warehouse.create').note, /创建后无法删除也无法停用/);
});

test('the registry holds the coverage write: a warehouse code, a non-empty list of distinct zone codes (the page refuses an empty selection), no other key', () => {
    const send = (b) => ({ method: 'POST', url: pathOf(COVERAGE), body: JSON.stringify(b) });
    const good = { wh_code: 'WH01', zone_list: ['110101', '310101'] };
    assert.equal(assertWriteRequest(send(good), 'warehouse.coverage.update').id, 'warehouse.coverage.update');
    for (const [bad, why] of [
        [{ ...good, zone_list: [] }, 'an empty list'], [{ ...good, zone_list: null }, 'the preview\'s null list'], [{ ...good, zone_list: ['110101', '110101'] }, 'a zone twice'], [{ ...good, zone_list: [7] }, 'a numeric zone'],
        [{ ...good, zone_list: ['a/b'] }, 'a path-like zone'], [{ ...good, zone_list: Array.from({ length: 201 }, (_, i) => `Z${i}`) }, '201 zones'], [{ ...good, wh_code: '' }, 'no warehouse'],
        [{ ...good, wh_code: 'a b' }, 'a bad warehouse code'], [{ ...good, force: true }, 'a continue flag'], [{ ...good, name: 'x' }, 'another key'], [{ zone_list: ['110101'] }, 'no warehouse code'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'warehouse.coverage.update'), refused, why);
    assert.equal(warehouseCoverageProblem(good), null);
    const e = writeEntry('warehouse.coverage.update');
    assert.deepEqual([e.risk, e.undo, e.live, e.read, e.method, e.path, e.keys], ['config', 'self', null, 'warehouses', 'POST', '/api/edith/logistics/warehouse/warehouse_coverage/update', ['wh_code', 'zone_list']]);
});

// ════════ the zones ════════

test('parseZonePath: the codes of the cascader\'s path from the province down, joined with "/"; at most the levels the select has; no code twice', () => {
    assert.deepEqual(parseZonePath(FULL, { maxLevels: 4, flag: '--zone' }), ['110000', '110100', '110101', '110101001000']);
    assert.deepEqual(parseZonePath(' 110000 / 110100 ', { maxLevels: 3, flag: '--zones' }), ['110000', '110100']);
    for (const bad of ['', '/', '110000//110100', 'a b', '110000/110100/110101/110101001000/x', '110000/110000']) assert.throws(() => parseZonePath(bad, { maxLevels: 4, flag: '--zone' }), usage, bad);
    assert.throws(() => parseZonePath('1/2/3/4', { maxLevels: 3, flag: '--zones' }), usage);
});

test('parseZones: the data_list of {code, name, upper, leaf_flag} of the asked parent; a list, an upper that is not the one asked, or a missing leaf flag is a changed answer', () => {
    const m = parseZones({ data_list: TREE['110101'] }, '110101');
    assert.deepEqual([...m.keys()], ['110101001000', '110101002000']);
    assert.deepEqual(m.get('110101001000'), { code: '110101001000', name: '东华门街道', upper: '110101', leaf: true });
    assert.equal(parseZones({ dataList: TREE['110000'] }, '110000').get('110100').leaf, false, 'the camelCase spelling of the page\'s code is read too');
    assert.equal(parseZones({ data_list: [] }, '110101').size, 0);
    for (const bad of [null, {}, { data_list: 'x' }, { data_list: [{ code: 'a', name: 'n', upper: 'OTHER', leaf_flag: true }] }, { data_list: [{ code: 'a', name: 'n', upper: '110101' }] }, { data_list: [{ name: 'n', upper: '110101', leaf_flag: true }] }]) {
        assert.throws(() => parseZones(bad, '110101'), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(zonesQuery('1'), { upper: '1', filter_non_continental: true });
});

test('checkZonePath: each code must be among the children of the one before; a warehouse\'s zone must be a leaf (the page\'s cascader lets only a town be chosen)', async () => {
    const children = async (upper) => parseZones({ data_list: TREE[upper] ?? [] }, upper);
    const asked = [];
    const spy = async (u) => { asked.push(u); return children(u); };
    const good = await checkZonePath(['110000', '110100', '110101', '110101001000'], { children: spy, leafRequired: true });
    assert.deepEqual([good.ok, good.leaf.name, asked], [true, '东华门街道', ['1', '110000', '110100', '110101']]);
    const notLeaf = await checkZonePath(['110000', '110100', '110101'], { children, leafRequired: true });
    assert.equal(notLeaf.ok, false);
    assert.match(notLeaf.reason, /zone 110101 is not a leaf of the dictionary .*only at the last level/);
    assert.equal((await checkZonePath(['110000', '110100', '110101'], { children })).ok, true, 'a coverage zone may be a district');
    const missing = await checkZonePath(['110000', '999999'], { children });
    assert.match(missing.reason, /zone 999999 is not among the zones below 110000 .*address gray/);
    assert.match((await checkZonePath(['999999'], { children })).reason, /not among the zones of the top level/);
    assert.match((await checkZonePath(['110000', '110100', '310101'], { children })).reason, /below 110100/, 'a zone of another branch is not below this one');
});

// ════════ the rows ════════

test('parseWarehouseRow: the page code\'s camelCase and the wire\'s snake_case are both read; the chain, the deepest zone, the coverage; absent optional fields are null', () => {
    const snake = parseWarehouseRow(whRow());
    assert.deepEqual([snake.code, snake.name, snake.chain, snake.zoneCode, snake.address, snake.contactName], ['WH01', '测试仓', ['110000', '110100', '110101', '110101001000'], '110101001000', 'ADDRESS-SECRET', 'CONTACT-SECRET']);
    assert.deepEqual(snake.coverage, [{ path: ['110000', '110100', '110101'], code: '110101' }]);
    const camel = parseWarehouseRow({ code: 'W2', name: 'n', provinceCode: '310000', cityCode: '310100', areaCode: '', townCode: null, address: 'a', contactName: 'c', contactTel: 't', coverageList: [{ provinceCode: '310000' }] });
    assert.deepEqual([camel.chain, camel.zoneCode, camel.coverage, camel.coverageListPresent], [['310000', '310100'], '310100', [{ path: ['310000'], code: '310000' }], true]);
    const bare = parseWarehouseRow({ code: 'W3', name: 'n' });
    assert.deepEqual([bare.chain, bare.zoneCode, bare.address, bare.contactName, bare.coverage, bare.coverageListPresent], [[], null, null, null, [], false]);
    for (const bad of [null, {}, { code: 'a' }, { name: 'n' }, { code: '', name: 'n' }, { code: 'a', name: 5 }, { code: 'a', name: 'n', province_code: 5 }, { code: 'a', name: 'n', address: 5 },
        { code: 'a', name: 'n', coverage_list: 'x' }, { code: 'a', name: 'n', coverage_list: [{}] }, { code: 'a', name: 'n', coverage_list: [5] }]) {
        assert.throws(() => parseWarehouseRow(bad), mismatch, JSON.stringify(bad));
    }
    const rows = [parseWarehouseRow(whRow()), parseWarehouseRow(whRow({ code: 'WH02' }))];
    assert.equal(findWarehouse(rows, 'WH02').code, 'WH02');
    assert.equal(findWarehouse(rows, 'NOPE'), null);
    assert.throws(() => findWarehouse([rows[0], rows[0]], 'WH01'), mismatch);
});

test('updateForm: the whole form is the row\'s own values with what was asked laid over it; what changed is listed; a field the row lacks and was not given is refused, not sent empty', () => {
    const row = parseWarehouseRow(whRow());
    const same = updateForm({ row, want: { name: '测试仓' } });
    assert.deepEqual([same.changed, same.form.zoneCode, same.form.address], [[], '110101001000', 'ADDRESS-SECRET']);
    const named = updateForm({ row, want: { name: '新名字' } });
    assert.deepEqual(named.changed, ['name']);
    assert.deepEqual(named.form, { code: 'WH01', name: '新名字', zoneCode: '110101001000', address: 'ADDRESS-SECRET', contactName: 'CONTACT-SECRET', contactTel: 'TEL-SECRET' });
    assert.deepEqual(named.carried, ['zone', 'address', 'contactName', 'contactTel']);
    const moved = updateForm({ row, want: { zoneCode: '110101002000', contactTel: '' } });
    assert.deepEqual(moved.changed, ['zone', 'contactTel']);
    assert.equal(moved.form.contactTel, '', 'an empty text is an asked value');
    const noContact = parseWarehouseRow({ code: 'W3', name: 'n', province_code: '110000', town_code: '110101001000', address: 'a' });
    assert.deepEqual([updateForm({ row: noContact, want: { name: 'm' } }).form.contactName, updateForm({ row: noContact, want: { name: 'm' } }).form.contactTel], ['', ''], 'a contact the row does not have is the empty text the page sends');
    assert.throws(() => updateForm({ row: parseWarehouseRow({ code: 'W4', name: 'n', province_code: '110000' }), want: { name: 'm' } }), mismatch, 'no address in the row and none given');
    assert.throws(() => updateForm({ row: parseWarehouseRow({ code: 'W5', name: 'n', address: 'a' }), want: { name: 'm' } }), mismatch, 'no zone in the row and none given');
});

test('coverageAfter: replace, or add / remove on the row\'s own list (its order kept, added last); an empty result, a zone twice, a zone not covered, or too many is a conflict; no difference is "unchanged"', () => {
    const cur = [{ path: ['110000', '110100', '110101'], code: '110101' }, { path: ['310000', '310100', '310101'], code: '310101' }];
    const p = (s) => s.split('/');
    assert.deepEqual(coverageAfter({ current: cur, want: { add: [p('110000/110100/110102')] } }).zoneList, ['110101', '310101', '110102']);
    assert.deepEqual(coverageAfter({ current: cur, want: { remove: ['310101'] } }).zoneList, ['110101']);
    const both = coverageAfter({ current: cur, want: { add: [p('110000/110100/110102')], remove: ['110101'] } });
    assert.deepEqual([both.zoneList, both.added, both.removed], [['310101', '110102'], ['110102'], ['110101']]);
    const replace = coverageAfter({ current: cur, want: { zones: [p('310000/310100/310101'), p('110000/110100/110101')] } });
    assert.deepEqual([replace.zoneList, replace.unchanged], [['310101', '110101'], true], 'the same set in another order is unchanged');
    assert.match(coverageAfter({ current: cur, want: { remove: ['110101', '310101'] } }).conflict, /would be empty/);
    assert.match(coverageAfter({ current: cur, want: { remove: ['999999'] } }).conflict, /not in the warehouse's coverage: 999999 \(it covers: 110101, 310101\)/);
    assert.match(coverageAfter({ current: cur, want: { add: [p('110000/110100/110101')] } }).conflict, /already covered/);
    assert.match(coverageAfter({ current: cur, want: { zones: [p('110000'), p('110000')] } }).conflict, /listed twice/);
    assert.match(coverageAfter({ current: [], want: { remove: ['110101'] } }).conflict, /it covers: nothing/);
    assert.match(coverageAfter({ current: cur, want: { zones: Array.from({ length: 201 }, (_, i) => [`Z${i}`]) } }).conflict, /at most 200/);
});

test('requested / observed: the personal fields are compared and only a yes or no is kept; the zone is the deepest code of the row; an empty contact reads back as an empty text or as nothing', () => {
    const form = { code: 'WH01', name: '新名字', zoneCode: '110101001000', address: 'ADDRESS-SECRET', contactName: '', contactTel: '' };
    assert.deepEqual(requestedWarehouse(form), { listed: true, name: '新名字', zoneCode: '110101001000', addressSame: true, contactNameSame: true, contactTelSame: true });
    const row = parseWarehouseRow(whRow({ name: '新名字', contact_name: null }));
    assert.deepEqual(observedWarehouse(row, { ...form, contactTel: 'TEL-SECRET' }), { listed: true, name: '新名字', zoneCode: '110101001000', addressSame: true, contactNameSame: true, contactTelSame: true });
    assert.equal(observedWarehouse(row, { ...form, address: 'other' }).addressSame, false);
    assert.deepEqual(observedWarehouse(null, form), { listed: false });
    assert.deepEqual(requestedCoverage(['b', 'a']), { coverage: ['a', 'b'] });
    assert.deepEqual(observedCoverage(row), { coverage: ['110101'] });
    assert.deepEqual(observedCoverage(null), {});
    assert.equal(shellWord('plain-1.2'), 'plain-1.2');
    assert.equal(shellWord("it's"), "'it'\\''s'");
});

// ════════ create ════════

test('preview, create: the exact request, the address and the contact withheld (--raw shows them and marks the result sensitive); nothing read, nothing sent; no undo — a warehouse stays', async () => {
    const { r, h, out } = await run({ ...createOpts, execute: undefined });
    assert.equal(h.seen.length, 0);
    assert.deepEqual([r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo, out.exitCode], [false, 'PREVIEW_ONLY', 'warehouse.create', 'config', null, 0]);
    assert.deepEqual(r.items[0].request.body, {
        code: 'WH02', name: '新仓', zone_code: '310101001000', address: '(withheld: the seller\'s own detail; --raw shows it)',
        contact_name: '(withheld: the seller\'s own detail; --raw shows it)', contact_tel: '(withheld: the seller\'s own detail; --raw shows it)',
    });
    assert.match(r.reach, /the warehouse stays/);
    assert.match(r.rowStructure, /never seen/);
    noSecret(r);
    const raw = await run({ ...createOpts, execute: undefined, raw: true });
    assert.deepEqual([raw.out.sensitive, raw.r.items[0].request.body.address, raw.r.items[0].request.body.contact_tel], [true, 'A-SECRET-2', 'T-SECRET-2']);
    assert.match(raw.h.notes.join('\n'), /\[RAW\]/);
});

test('create, execute: the list and the zone path are read, ONE create goes out as the page sends it, the list is read again → VERIFIED_SUCCESS; nothing personal is printed', async () => {
    const { r, h, st, out } = await run(createOpts);
    assert.deepEqual(seq(h), ['GET seller_warehouse/list', 'GET zone_info/zones', 'GET zone_info/zones', 'GET zone_info/zones', 'GET zone_info/zones', 'POST seller_warehouse/create', 'GET seller_warehouse/list']);
    assert.deepEqual(st.zoneReads, ['1', '310000', '310100', '310101']);
    assert.equal(h.seen[5].rawBody, '{"code":"WH02","name":"新仓","zone_code":"310101001000","address":"A-SECRET-2","contact_name":"N-SECRET-2","contact_tel":"T-SECRET-2"}');
    assert.equal(st.writes.length, 1);
    assert.deepEqual(h.seen[0].query, { page_size: '10', page_no: '1' });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, out.exitCode], ['VERIFIED_SUCCESS', 'WH02', 0]);
    assert.deepEqual(it.readBack.matched, ['listed', 'name', 'zoneCode', 'addressSame', 'contactNameSame', 'contactTelSame']);
    assert.equal('undo' in it, false);
    assert.deepEqual(it.state.fields.changed, ['all (a new warehouse)']);
    noSecret(r);
    assert.equal(st.rows.length, 2);
});

test('create, refused before sending (STATE_CONFLICT): a code that exists (also one that differs only in case), a zone not in the dictionary, a zone that is not a leaf', async () => {
    const cases = [
        [{ code: 'WH01' }, /already exists .*never reused or changed/],
        [{ code: 'wh01' }, /differs only in case exists \("WH01"\)/],
        [{ zone: '310000/310100/310101/999999' }, /zone 999999 is not among the zones below 310101/],
        [{ zone: '310000/310100/310101' }, /not a leaf of the dictionary/],
        [{ zone: '310000' }, /not a leaf of the dictionary/],
    ];
    for (const [o, re] of cases) {
        const { r, st, out } = await run({ ...createOpts, ...o });
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(o));
        assert.match(r.items[0].detail, re);
        assert.equal(st.writes.length, 0);
        assert.equal(out.exitCode, 1);
        noSecret(r);
    }
});

test('create, a platform that answers ok and creates nothing: ACCEPTED_UNVERIFIED (the row is not listed), the list is read again, the write never repeated; a row with another zone is a mismatch', async () => {
    const none = await run(createOpts, { apply: 'ignore' });
    assert.equal(none.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(none.r.items[0].readBack.mismatched[0], { field: 'listed', requested: true, observed: false });
    assert.equal(none.st.writes.length, 1);
    assert.deepEqual(none.h.sleeps, [2000, 2000, 2000]);
    assert.match(none.r.items[0].recheck, /xhs warehouses/);
    // the platform keeps another zone for it
    const p = platform();
    const h = harness((r) => {
        const out = p.handler(r);
        if (r.pathname === CREATE) Object.assign(p.st.rows.at(-1), chainFields('110101001000'));
        return out;
    });
    const res = await cmd.run(createOpts, h.ctx);
    assert.equal(res.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(res.result.items[0].readBack.mismatched, [{ field: 'zoneCode', requested: '310101001000', observed: '110101001000' }]);
    noSecret(res.result);
});

test('create, the platform saying no is FAILED with its words and no read-back', async () => {
    const { r, st, out } = await run(createOpts, { answer: { code: 400, success: false, msg: '仓库编码已存在' } });
    assert.deepEqual([r.items[0].outcome, out.exitCode, st.listReads], ['FAILED', 1, 1]);
    assert.match(r.items[0].detail, /仓库编码已存在/);
});

// ════════ update ════════

test('update: only what is asked changes — the form is sent whole, the other fields are the row\'s own; read back; undo says the old name and zone, never the address', async () => {
    const { r, h, st } = await run({ action: 'update', code: 'WH01', name: '改名后', execute: true });
    assert.deepEqual(seq(h), ['GET seller_warehouse/list', 'POST seller_warehouse/update', 'GET seller_warehouse/list']);
    assert.equal(h.seen[1].rawBody, '{"code":"WH01","name":"改名后","zone_code":"110101001000","address":"ADDRESS-SECRET","contact_name":"CONTACT-SECRET","contact_tel":"TEL-SECRET"}');
    const it = r.items[0];
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(it.state.fields, { changed: ['name'], carriedFromRow: ['zone', 'address', 'contactName', 'contactTel'] });
    assert.equal(it.undo, 'xhs warehouse-set --action update --code WH01 --name 测试仓 --zone 110000/110100/110101/110101001000 --execute');
    assert.equal(st.rows[0].name, '改名后');
    noSecret(r);
    assert.equal(it.request.body.address, '(withheld: the seller\'s own detail; --raw shows it)');
});

test('update: a changed address is compared (a yes / no) and its old value is not in the undo hint; a new zone is held to the dictionary; the same values are NO_CHANGE_NEEDED', async () => {
    const addr = await run({ action: 'update', code: 'WH01', address: 'NEW-ADDRESS-SECRET', execute: true });
    assert.equal(addr.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(addr.r.items[0].undo, /--address <the old address: "xhs warehouses --raw" shows it>/);
    noSecret(addr.r);
    const zone = await run({ action: 'update', code: 'WH01', zone: '110000/110100/110101/110101002000', execute: true });
    assert.equal(zone.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(zone.st.zoneReads, ['1', '110000', '110100', '110101']);
    const same = await run({ action: 'update', code: 'WH01', name: '测试仓', zone: FULL, address: 'ADDRESS-SECRET', execute: true });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length, same.st.zoneReads], ['NO_CHANGE_NEEDED', 0, []]);
    const bad = await run({ action: 'update', code: 'WH01', zone: '110000/110100/110101', execute: true });
    assert.equal(bad.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(bad.r.items[0].detail, /not a leaf/);
    const none = await run({ action: 'update', code: 'NOPE', name: 'x', execute: true });
    assert.equal(none.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(none.r.items[0].detail, /no warehouse with the code "NOPE" .*codes: WH01/);
});

test('update: a row that lacks a field the form needs (an address, a zone) is refused as unread, not sent with an empty text; a platform that ignores the update is ACCEPTED_UNVERIFIED', async () => {
    const noAddress = whRow(); delete noAddress.address;
    const a = await run({ action: 'update', code: 'WH01', name: 'x', execute: true }, { rows: [noAddress] });
    assert.deepEqual([a.r.items[0].outcome, a.r.items[0].notSent, a.st.writes.length], ['FAILED', true, 0]);
    assert.match(a.r.items[0].detail, /could not be read .*has no address in the list row/);
    const ignored = await run({ action: 'update', code: 'WH01', name: '改名后', execute: true }, { apply: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched, [{ field: 'name', requested: '改名后', observed: '测试仓' }]);
});

// ════════ coverage ════════

test('preview, coverage: --zones is exact, --add / --remove show a null list the row supplies at --execute; execute reads the row, sends the whole list, reads it back', async () => {
    const zones = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101,310000/310100/310101'], execute: undefined });
    assert.deepEqual(zones.r.items[0].request.body, { wh_code: 'WH01', zone_list: ['110101', '310101'] });
    assert.equal(zones.h.seen.length, 0);
    const add = await run({ action: 'coverage', code: 'WH01', add: ['110000/110100/110102'], execute: undefined });
    assert.deepEqual(add.r.items[0].request.body, { wh_code: 'WH01', zone_list: null });
    assert.match(add.r.note, /a null in the request is what the warehouse's own row supplies at --execute/);
    const { r, h, st } = await run({ action: 'coverage', code: 'WH01', add: ['110000/110100/110102'], execute: true });
    assert.deepEqual(seq(h), ['GET seller_warehouse/list', 'GET zone_info/zones', 'GET zone_info/zones', 'GET zone_info/zones', 'POST warehouse_coverage/update', 'GET seller_warehouse/list']);
    assert.equal(h.seen[4].rawBody, '{"wh_code":"WH01","zone_list":["110101","110102"]}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.readBack.matched], ['VERIFIED_SUCCESS', ['coverage']]);
    assert.deepEqual(it.state.coverage, { before: ['110101'], after: ['110101', '110102'], added: ['110102'], removed: [] });
    assert.equal(it.undo, 'xhs warehouse-set --action coverage --code WH01 --zones 110000/110100/110101 --execute');
    assert.deepEqual(st.rows[0].coverage_list.map((c) => c.area_code), ['110101', '110102']);
});

test('coverage, replace and remove: --zones replaces the whole list (each path held to the dictionary), --remove takes a zone out; the same set is NO_CHANGE_NEEDED; an empty result or an unknown zone is a conflict', async () => {
    const replace = await run({ action: 'coverage', code: 'WH01', zones: ['310000/310100/310101'], execute: true });
    assert.equal(replace.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(replace.r.items[0].state.coverage, { before: ['110101'], after: ['310101'], added: ['310101'], removed: ['110101'] });
    const withTwo = whRow({ coverage_list: [coverageEntry('110101'), coverageEntry('310101')] });
    const remove = await run({ action: 'coverage', code: 'WH01', remove: ['110101'], execute: true }, { rows: [withTwo] });
    assert.equal(remove.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(remove.h.seen[1].rawBody, '{"wh_code":"WH01","zone_list":["310101"]}');
    assert.deepEqual(remove.st.zoneReads, [], 'a removal needs no dictionary');
    const same = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101'], execute: true });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const empty = await run({ action: 'coverage', code: 'WH01', remove: ['110101'], execute: true });
    assert.equal(empty.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(empty.r.items[0].detail, /would be empty/);
    const unknown = await run({ action: 'coverage', code: 'WH01', add: ['110000/110100/999999'], execute: true });
    assert.equal(unknown.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(unknown.r.items[0].detail, /zone 999999 is not among the zones below 110100/);
    assert.equal(unknown.st.writes.length, 0);
});

test('coverage: a platform that stores a parent as its children, or ignores the write, is ACCEPTED_UNVERIFIED with both lists; a warehouse with no coverage list in its row is read as covering nothing', async () => {
    const expanded = await run({ action: 'coverage', code: 'WH01', add: ['310000/310100'], execute: true }, { apply: 'expand' });
    assert.equal(expanded.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(expanded.r.items[0].readBack.mismatched, [{ field: 'coverage', requested: ['110101', '310100'], observed: ['110101', '310101'] }]);
    const ignored = await run({ action: 'coverage', code: 'WH01', add: ['110000/110100/110102'], execute: true }, { apply: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    const bare = whRow(); delete bare.coverage_list;
    const first = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101'], execute: true }, { rows: [bare] });
    assert.equal(first.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(first.r.items[0].state.coverage.before, []);
    assert.equal('undo' in first.r.items[0], false, 'there was nothing to put back');
});

// ════════ the list and the usage ════════

test('a list that cannot be read completely or whose rows are not what the page reads stops the write before anything is sent', async () => {
    const cases = [
        { listAnswer: ok({ success: true, code: 0, data: [], count: 5 }) },
        { listAnswer: ok({ success: false, code: 500, data: [], count: 0 }) },
        { listAnswer: ok({ success: true, code: 0, data: [{ name: 'no code' }], count: 1 }) },
        { listSize: 3 },
    ];
    for (const cfg of cases) {
        const { r, st } = await run({ ...createOpts }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0], JSON.stringify(cfg).slice(0, 60));
        assert.match(r.items[0].detail, /could not be read/);
    }
    // the cases that are not "complete" say so: a total that is not met, or more rows than the pages read
    for (const cfg of [{ listAnswer: ok({ success: true, code: 0, data: [], count: 5 }) }, { listSize: 3 }]) {
        const { r } = await run({ ...createOpts }, cfg);
        assert.match(r.items[0].detail, /list could not be read completely/, JSON.stringify(cfg).slice(0, 60));
    }
    const bad = await run({ ...createOpts }, { zonesAnswer: ok({ data_list: 'x' }) });
    assert.deepEqual([bad.r.items[0].outcome, bad.r.items[0].notSent], ['FAILED', true]);
});

test('every request is made as fulfillmentlogisticsark, the application of the warehouse pages', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
        return t;
    };
    await cmd.run(createOpts, h.ctx);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['fulfillmentlogisticsark']);
});

test('usage is checked before anything is read or sent: the action, the code, what each action needs and refuses; a write never goes over direct HTTP (no acceptance run without --transport http)', async () => {
    const bad = [
        {}, { action: 'delete', code: 'WH01' }, { action: 'create' }, { action: 'create', code: '___' }, { action: 'create', code: 'WH02', name: 'n', zone: FULL },
        { action: 'create', code: 'WH02', name: 'n', address: 'a' }, { action: 'create', code: 'WH02', zone: FULL, address: 'a' }, { action: 'create', code: 'WH02', name: 'n', zone: FULL, address: 'a', zones: ['110000'] },
        { action: 'create', code: 'WH02', name: 'n'.repeat(51), zone: FULL, address: 'a' }, { action: 'create', code: 'WH02', name: 'n', zone: 'a b', address: 'a' }, { action: 'create', code: 'WH02', name: 'n', zone: FULL, address: ' ' },
        { action: 'update', code: 'WH01' }, { action: 'update', code: 'WH01', name: 'n', add: ['110000'] },
        { action: 'coverage', code: 'WH01' }, { action: 'coverage', code: 'WH01', zones: ['110000'], add: ['310000'] }, { action: 'coverage', code: 'WH01', zones: [] },
        { action: 'coverage', code: 'WH01', name: 'x', zones: ['110000'] }, { action: 'coverage', code: 'WH01', zones: ['1/2/3/4'] }, { action: 'coverage', code: 'WH01', remove: ['a/b'] },
    ];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const good = { action: 'update', code: 'WH01', name: 'n', execute: true };
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run(good, h2.ctx), usage);
    const h3 = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, 'http-acceptance': true }, h3.ctx), usage, 'the acceptance flag needs --transport http');
    assert.equal(h2.seen.length + h3.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['warehouse-set'], ['warehouse-set', '--action', 'create'], ['warehouse-set', '--action', 'create', '--code', 'WH02'], ['warehouse-set', '--action', 'coverage', '--code', 'WH01']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['warehouse-set', '--action', 'create', '--code', 'WH02', '--name', '新仓', '--zone', FULL, '--address', 'A-SECRET-2'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.equal(parsed.items[0].request.body.zone_code, '110101001000');
        assert.equal(/SECRET/.test(pre.stdout), false);
        assert.equal(chrome.count(), 0);
        assert.equal((await cli(['warehouse-set', '--action', 'create', '--code', 'WH02', '--name', 'n', '--zone', FULL, '--address', 'a', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  warehouse-set /);
        assert.match((await cli(['warehouse-set', '--help'], {})).stdout, /A warehouse is never deleted or disabled/);
    } finally { await chrome.close(); }
});

test('a platform confirmation (a 402 with a dialog) is FAILED with the platform\'s words, the dialog is shown, and nothing is sent again — this tool has no continue request', async () => {
    const { r, st, out } = await run(createOpts, { answer: { code: 402, success: false, msg: '库存与仓库的关系有风险，请确认', data: { reject_dialog: { title: '确认继续？', content: '该操作有风险', operations: [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }] } } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', 402, 1, 1]);
    assert.match(it.detail, /asked for a confirmation: 确认继续？ — 该操作有风险; this tool never sends the continue request/);
    assert.equal(it.platformDialog.operations.length, 2);
    noSecret(r);
});

test('an empty site name is refused, not read as the default site', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...createOpts, site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('the bounds are exactly the named ones: an address of 200 characters is taken and 201 is not, a contact of 50 and 51, 200 coverage zones and 201; a missing key and a "continue" flag are named at the function', () => {
    assert.equal(warehouseAddressProblem('a'.repeat(200)), null);
    assert.match(warehouseAddressProblem('a'.repeat(201)), /at most 200/);
    assert.equal(contactProblem('c'.repeat(50), 'contact_name'), null);
    assert.match(contactProblem('c'.repeat(51), 'contact_name'), /at most 50/);
    const form = { code: 'WH01', name: '仓', zone_code: '110101001000', address: 'a'.repeat(200), contact_name: 'c'.repeat(50), contact_tel: '1' };
    assert.equal(warehouseFormProblem(form), null);
    assert.match(warehouseFormProblem({ ...form, address: 'a'.repeat(201) }), /at most 200/);
    assert.match(warehouseFormProblem({ ...form, contact_tel: '1'.repeat(51) }), /contact_tel is 51 characters/);
    const { contact_name: dropped, ...noContact } = form;
    assert.equal(dropped, 'c'.repeat(50));
    assert.match(warehouseFormProblem(noContact), /the body has no "contact_name"/);
    assert.match(warehouseFormProblem({ ...form, force: true }), /carries "force".*no continue \/ bypass flag/);
    assert.match(warehouseFormProblem({ ...form, ignoreWarning: true }), /carries "ignoreWarning"/);
    const zones200 = Array.from({ length: 200 }, (_, i) => [`Z${i}`]);
    assert.equal(coverageAfter({ current: [], want: { zones: zones200 } }).zoneList.length, 200);
    assert.match(coverageAfter({ current: [], want: { zones: [...zones200, ['Z200']] } }).conflict, /at most 200/);
    const codes = zones200.map((zc) => zc[0]);
    assert.equal(warehouseCoverageProblem({ wh_code: 'WH01', zone_list: codes }), null);
    assert.match(warehouseCoverageProblem({ wh_code: 'WH01', zone_list: [...codes, 'Z200'] }), /at most 200/);
    assert.match(warehouseCoverageProblem({ wh_code: 'WH01', zone_list: ['Z1'], force: true }), /carries "force"/);
    assert.match(warehouseCoverageProblem({ wh_code: '', zone_list: ['Z1'] }), /wh_code: 仓库编码必填/);
});

test('the list is read in full up to 50 pages of 10: 500 warehouses are judged on, 501 are refused (a write is not judged on part of a list)', async () => {
    const many = (n) => Array.from({ length: n }, (_, i) => whRow({ code: `W${String(i).padStart(4, '0')}` }));
    const ok500 = await run(createOpts, { rows: many(500) });
    assert.equal(ok500.st.writes.length, 1, '500 rows are 50 pages: complete');
    assert.equal(ok500.st.listReads >= 50, true);
    const over = await run(createOpts, { rows: many(501) });
    assert.deepEqual([over.r.items[0].outcome, over.r.items[0].notSent, over.st.writes.length], ['FAILED', true, 0]);
    assert.match(over.r.items[0].detail, /list could not be read completely/);
});

test('options that cannot be used are refused with their own words: a non-text name, --add / --remove that name nothing, an unknown action', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    const tries = [
        [{ action: 'update', code: 'WH01', name: 5, execute: true }, /--name needs a text/],
        [{ action: 'coverage', code: 'WH01', add: [''], execute: true }, /--add \/ --remove name no zone/],
        [{ action: 'coverage', code: 'WH01', remove: [' , '], execute: true }, /--add \/ --remove name no zone/],
        [{ action: 'drop', code: 'WH01', name: 'x', execute: true }, /--action must be create, update or coverage/],
        [{ code: 'WH01', name: 'x', execute: true }, /--action must be create, update or coverage/],
        [{ action: 'update', name: 'x', execute: true }, /--code: 仓库编码必填/],
    ];
    for (const [o, re] of tries) await assert.rejects(() => cmd.run(o, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    assert.equal(h.seen.length, 0);
});

test('the previews of each action show what is known: create fills the contact with the empty text the page sends, update leaves null where the row supplies; kind and object say coverage or warehouse', async () => {
    const create = await run({ action: 'create', code: 'WH02', name: '新仓', zone: FULL, address: 'A', execute: undefined });
    assert.deepEqual([create.r.items[0].request.body.contact_name, create.r.items[0].request.body.contact_tel], ['', '']);
    assert.deepEqual([create.r.items[0].targetKind, create.r.object, create.r.action], ['warehouse', 'warehouse', 'create']);
    const update = await run({ action: 'update', code: 'WH01', name: '新名字', execute: undefined });
    assert.deepEqual(update.r.items[0].request.body, {
        code: 'WH01', name: '新名字', zone_code: null, address: null, contact_name: null, contact_tel: null,
    });
    assert.deepEqual([update.r.items[0].targetKind, update.r.object], ['warehouse', 'warehouse']);
    const coverage = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101'], execute: undefined });
    assert.deepEqual([coverage.r.items[0].targetKind, coverage.r.object, coverage.r.action], ['warehouse-coverage', 'warehouse-coverage', 'coverage']);
});

test('the undo hint of a coverage change lists the old zones as paths up to 30 of them and points at "xhs warehouses" beyond that', async () => {
    const entries = (n) => Array.from({ length: n }, (_, i) => ({ province: 'P', city: '', area: '', province_code: `P${i}`, city_code: '', area_code: '' }));
    const thirty = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101'], execute: true }, { rows: [whRow({ coverage_list: entries(30) })] });
    assert.match(thirty.r.items[0].undo, /^xhs warehouse-set --action coverage --code WH01 --zones P0,P1,/);
    const over = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101'], execute: true }, { rows: [whRow({ coverage_list: entries(31) })] });
    assert.match(over.r.items[0].undo, /^the coverage had 31 zones: put them back with --action coverage --zones <their paths>/);
});

test('a zone with an empty code, a warehouse row that is not an object (named "warehouse 1"), and a site named empty in a preview are each refused with their own words', async () => {
    assert.throws(() => parseZones({ data_list: [{ code: '', name: 'x', upper: '1', leaf_flag: false }] }, '1'), mismatch);
    assert.throws(() => parseZones({ data_list: [{ code: 'a', name: 5, upper: '1', leaf_flag: false }] }, '1'), mismatch);
    assert.throws(() => parseWarehouseRow(null), (e) => mismatch(e) && /warehouse 1 is not an object/.test(e.message));
    assert.throws(() => parseWarehouseRow('x', 4), (e) => mismatch(e) && /warehouse 5 is not an object/.test(e.message));
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...createOpts, execute: undefined, site: '' }, h.ctx), usage);   // a preview builds no transport: the command's own reading of --site refuses
    assert.equal(h.seen.length, 0);
});

test('a warehouse that the pages repeat is a list that was not read cleanly: refused; a row that still has no coverage list after a coverage write says so (an update does not)', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => whRow({ code: `W${i}` }));
    const dup = await run(createOpts, { rows: [...rows, whRow({ code: 'W5' })] });
    assert.deepEqual([dup.r.items[0].outcome, dup.r.items[0].notSent, dup.st.writes.length], ['FAILED', true, 0]);
    assert.match(dup.r.items[0].detail, /list could not be read completely/);
    const bare = whRow(); delete bare.coverage_list;
    const c = await run({ action: 'coverage', code: 'WH01', zones: ['110000/110100/110101'], execute: true }, { rows: [bare], apply: 'ignore' });
    assert.equal(c.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(c.r.items[0].detail, /carries no coverage list after the write/);
    const u = await run({ action: 'update', code: 'WH01', name: '改名', execute: true }, { rows: [bare], apply: 'ignore' });
    assert.equal(/coverage list/.test(u.r.items[0].detail), false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { counts, entryStatus, render } from '../tools/render-feature-map.mjs';

const commands = {
    a: { kind: 'read', page: ['rows'], http: [] },
    e: { kind: 'read', page: ['empty'], http: [] },
    r: { kind: 'read', page: ['rejection'], http: [] },
    w: { kind: 'write', page: [], http: [] },
    x: { kind: 'write', page: ['write'], http: [] },
};

test("an entry's status comes from its strongest evidence, never kinder than it is", () => {
    assert.equal(entryStatus(undefined, commands), '未探查');
    assert.equal(entryStatus({ probed: '2026-09-28', commands: [] }, commands), '已探查');
    assert.equal(entryStatus({ commands: ['w'] }, commands), '已实现未验证');
    assert.equal(entryStatus({ commands: ['r'] }, commands), '仅拒绝路径验证');
    assert.equal(entryStatus({ commands: ['e', 'r'] }, commands), '仅空结果验证');
    assert.equal(entryStatus({ commands: ['a', 'w'] }, commands), '成功读取（写未验证）');
    assert.equal(entryStatus({ commands: ['e', 'w'] }, commands), '仅空结果验证（写未验证）');
    assert.equal(entryStatus({ commands: ['x'] }, commands), '写入验证');
});

test('the counts keep catalogue, commands, live reads and live writes apart', () => {
    const menu = { sidebar: [{ path: ['商品', '商品管理'], code: 'P', link: '/app-item/list', frontend: 'app-item' }, { path: ['订单'], code: 'O', link: '/app-order', frontend: 'app-order' }], topbar: [] };
    const status = { frontends: { 'app-item': { app: 'itemark', signing: 'xys' } }, menu: { P: { probed: 'd', commands: ['a', 'w'] } }, commands };
    const catalog = { apps: [{ app: 'itemark' }], endpoints: [{ app: 'itemark', evidence: 'call', seenLive: true }, { app: 'itemark', evidence: 'literal', seenLive: false }] };
    const c = counts({ menu, status, catalog });
    assert.deepEqual([c.entries, c.probed, c.endpoints, c.seen, c.commands, c.rows, c.emptyOnly, c.rejectionOnly, c.liveWrite, c.offlineOnly], [2, 1, 2, 1, 5, 1, 1, 1, 1, 1]);
    const md = render({ menu, status, catalog });
    assert.match(md, /\| 商品管理 \| `\/app-item\/list` \| `app-item` \| 抓包 d；目录 2 \| `a` `w` \| 成功读取（写未验证） \|/);
    assert.match(md, /\| 订单 \| `\/app-order` \| `app-order` \| — \| — \| 未探查 \|/);
});

test('the 待复验清单 lists exactly the commands whose strongest evidence is empty, rejection or offline, with what is missing (or that it is not recorded)', () => {
    const menu = { sidebar: [], topbar: [] };
    const status = {
        frontends: {}, menu: {},
        commands: {
            ok: { module: 'm', kind: 'read', page: ['rows'], http: [], date: 'd1', pending: 'must not appear' },
            e: { module: 'm', kind: 'read', page: ['empty'], http: [], date: 'd2', pending: '账号要有计划' },
            r: { module: 'm', kind: 'read', page: ['rejection'], http: [] },
            o: { module: 'm', kind: 'write', page: [], http: [], date: 'd3', pending: '要一个具体订单' },
            wr: { module: 'm', kind: 'write', page: ['write'], http: [], pending: 'must not appear either' },
        },
    };
    const md = render({ menu, status, catalog: { apps: [], endpoints: [] } });
    const section = md.slice(md.indexOf('## 待复验清单'), md.indexOf('## 写入登记'));
    assert.match(section, /共 3 条：仅空结果 1，仅拒绝路径 1，只有离线 1/);
    assert.match(section, /\| `e` \| m \| 读 \| 空结果验证 \| d2 \| 账号要有计划 \|/);
    assert.match(section, /\| `r` \| m \| 读 \| 拒绝路径验证 \| — \| 未登记 \|/);
    assert.match(section, /\| `o` \| m \| 写 \| 只有离线测试 \| d3 \| 要一个具体订单 \|/);
    assert.doesNotMatch(section, /must not appear/);
    assert.doesNotMatch(section, /`ok`|`wr`/);
});

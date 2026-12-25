import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as view from '../public/plan-view.mjs';

// 按真实页面的 ID 记录 DOM 写入。执行 app.js 的加载和筛选流程，不启动浏览器或联网。
const read = name => fs.readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
const script = new vm.Script(read('app.js').replace(/^import\s*\{[^}]*\}\s*from '\.\/plan-view\.mjs';/, ''),
  { filename: 'app.js' });

async function render(snapshot) {
  const nodes = {};
  const document = {
    getElementById: id => nodes[id],
    querySelector: selector => nodes[selector.split(' ')[0].slice(1)].tBodies[0],
    querySelectorAll: () => [], addEventListener() {},
  };
  const cell = () => ({ dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} });
  for (const [, id] of read('index.html').matchAll(/\bid="([^"]+)"/g)) {
    nodes[id] = {
      ...cell(), id, value: '', innerHTML: '', tBodies: [{ rows: [] }],
      closest() { return this; },
      querySelectorAll(selector) { return selector === 'tbody' ? [{ remove: () => { this.innerHTML = ''; } }] : []; },
      insertAdjacentHTML(_, html) { this.innerHTML += html; },
      addEventListener(type, fn) { this[type] = fn; },
    };
  }
  nodes['table-video-main'].tHead = { rows: [{ cells: Array.from({ length: 17 }, cell) }] };
  nodes['chase-order-filter'].value = 'all';
  script.runInNewContext({
    ...view, document, URL, URLSearchParams, location: { href: 'http://localhost/' },
    window: { matchMedia: () => ({ matches: true }) },
    clearTimeout() {}, setTimeout() {}, setInterval() {},
    fetch: async path => ({ status: 200, json() {
      if (path === './api/days') return { days: [] };
      if (path.startsWith('./api/videos?')) return { videoMain: snapshot.videoMain, plans: snapshot.plans.main };
      return snapshot;
    } }),
  });
  await new Promise(resolve => setImmediate(resolve));
  return nodes;
}

function data(title) {
  const task = { name: title, category: '叠投', status: '在投', cost: 100, gmv: 230, ord: 2 };
  const empty = { running: [], ended: [], cost: 0, gmv: 0, ord: 0 };
  return {
    meta: { day: '2026-12-25', sections: {}, planId: '1', anchorName: title },
    overviewRows: [{ label: title, cost: 100 }, {}], liveRoomCpm: {}, hourlyRatio: [],
    plans: { main: [{ id: '1', name: title }], heating: [] },
    opsLog: [{ time: '12:00', text: title }], videoMain: [{ materialId: '2', title, cost: 100 }],
    chase: { dieTou: { ...task, running: [task], ended: [] }, liveHeat: empty, puDi: empty },
  };
}

test('无控本分组时保留其余追投明细和放量合计，完整合计标明缺数', async () => {
  const page = await render(data('样例'));
  assert.match(page['table-chase'].innerHTML, /样例/);
  assert.match(page['chase-foot'].textContent, /放量合计.*支付 ROI 2\.30.*追投合计.*追投数据不完整/);
  page['chase-order-filter'].value = 'zero';
  page['chase-order-filter'].change();
  assert.match(page['table-chase'].innerHTML, /没有符合当前筛选条件的任务/);
  assert.doesNotMatch(page['table-chase'].innerHTML, /样例/);
});

test('名称与标题中的标签、引号只作为文字显示，不能生成标签或闭合属性', async () => {
  const title = '样例"><em data-probe="1">甲&乙</em>';
  const page = await render(data(title));
  assert.ok(page['scope-title'].textContent.includes(title));
  for (const id of ['ops-list', 'table-overview', 'table-main-plans', 'table-video-main',
    'material-flow', 'table-chase', 'table-report-main']) {
    const html = page[id].innerHTML + (page[id].tBodies[0].innerHTML || '');
    assert.ok(html.includes('样例&quot;&gt;&lt;em data-probe=&quot;1&quot;&gt;甲&amp;乙&lt;/em&gt;'), id);
    assert.ok(!html.includes('<em data-probe') && !html.includes('样例"'), id);
  }
});

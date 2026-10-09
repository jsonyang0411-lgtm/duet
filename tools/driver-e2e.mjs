#!/usr/bin/env node
// tools/driver-e2e.mjs — run the page driver (src/page-driver.mjs) against a REAL browser, on pages of a local server that imitate the DOM
// patterns of the back offices, and print what happened: what the driver reported and what the server actually received.
//
// What it is for: test/page-driver-*.test.mjs run the driver's real in-page source over a hand-written DOM model. The model is built from what a
// Chrome does; this tool is where that is measured again — after a change to the driver, after a Chrome upgrade, or before trusting the driver on a
// real site. It is NOT part of `npm test` (it needs a Chrome and takes a minute): run it by hand.
//
// It never touches the operator's Chrome-Debug (port 9222) or any site: it starts its OWN throwaway headless Chrome (a fresh temp profile, a port
// Chrome picks itself — 9222 is refused), serves its pages from 127.0.0.1 (and `localhost`, another origin) on this machine, kills the browser and
// removes the profile on every exit path (normal end, failure, SIGINT / SIGTERM / SIGHUP), and checks with ps that none of its processes is left.
// Nothing is logged in, nothing leaves the machine.
//
//   node tools/driver-e2e.mjs --list                          the cases; starts nothing
//   node tools/driver-e2e.mjs [--case id[,id…]] [--json file] [--chrome path] [--slow 2]
//   (--slow <factor>: every pause is multiplied; use 2 or 3 on a busy machine. Chrome: CHROME_BIN or --chrome.)

import { spawn as nodeSpawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CdpConnection, evaluate } from '../src/cdp.mjs';
import { runSteps, tabFromConnection } from '../src/page-driver.mjs';

const DEBUG_PORT = 9222; // the operator's Chrome-Debug: never
const CORES = os.cpus().length;
const BUSY_LOAD = CORES * 1.5; // a load average above this (1 minute) is a busy machine
let SLOW = Math.max(1, Number(process.env.E2E_SLOW) || 1);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SLOW));

// ---------------------------------------------------------------------------------------------------------------- the pages
const STYLE = `<style>
*{box-sizing:border-box}
body{font:14px/20px sans-serif;margin:0;padding:8px}
table{border-collapse:collapse;width:900px}
td,th{padding:6px 8px;border-bottom:1px solid #eee;text-align:left}
.ant-checkbox-wrapper{position:relative;display:inline-block;width:16px;height:16px;vertical-align:middle}
.ant-checkbox{position:absolute;top:0;left:0;width:16px;height:16px}
.ant-checkbox-input{position:absolute;top:0;left:0;width:16px;height:16px;margin:0;opacity:0;z-index:1;cursor:pointer}
.ant-checkbox-inner{position:absolute;top:0;left:0;width:16px;height:16px;border:1px solid #999;background:#fff}
.ant-checkbox-checked .ant-checkbox-inner{background:#1677ff}
.row-action{color:#1677ff;cursor:pointer;margin-right:10px}
.ant-btn{display:inline-block;padding:2px 12px;border:1px solid #bbb;background:#fff;cursor:pointer;font:inherit}
.ant-btn[disabled]{color:#aaa;cursor:not-allowed}
.ovui-switch{display:inline-block;position:relative;width:36px;height:18px;border-radius:9px;background:#ccc;cursor:pointer;vertical-align:middle}
.ovui-switch-checked{background:#1677ff}
.ant-tabs-tab{display:inline-block;padding:4px 12px;cursor:pointer}
.ant-modal-wrap{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.4);z-index:1000;display:none}
.ant-modal{position:absolute;top:120px;left:200px;width:360px;background:#fff;padding:16px}
.ant-popover{position:absolute;background:#fff;border:1px solid #bbb;padding:8px;z-index:900;display:none;width:200px}
.ant-dropdown-menu{position:absolute;background:#fff;border:1px solid #bbb;z-index:900;display:none;min-width:120px}
.ant-dropdown-menu-item{padding:4px 12px;cursor:pointer}
</style>`;
const HEAD = `<!doctype html><meta charset="utf-8"><title>e2e</title>${STYLE}`;
const BASE_JS = `const $ = (s, r) => (r || document).querySelector(s);
const log = (s) => { $('#status').textContent = s; (window.__log = window.__log || []).push(s); };
const post = (path, data) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }).then((r) => r.json());`;
const CHECKBOX = '<label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox" class="ant-checkbox-input"><span class="ant-checkbox-inner"></span></span></label>';

const TABLE_PAGE = () => `${HEAD}<div id="status">idle</div>
<div class="ant-tabs"><div class="ant-tabs-tab" id="tab-on">出售中</div><div class="ant-tabs-tab" id="tab-off">已下架</div><div class="ant-tabs-tab" id="tab-bin">回收站</div></div>
<div id="panel"></div>
<div class="ant-table"><table>
<thead><tr><th>${CHECKBOX}</th><th>商品ID</th><th>商品</th><th>状态</th><th>操作</th></tr></thead>
<tbody class="ant-table-tbody">
<tr class="ant-table-row" data-id="1001"><td>${CHECKBOX}</td><td>1001</td><td>测试商品甲</td><td><div class="ovui-switch" role="switch" aria-checked="false" id="sw1001"></div></td><td><a class="row-action" data-act="edit">编辑</a><a class="row-action" data-act="off">下架</a><a class="row-action" data-act="del">删除</a></td></tr>
<tr class="ant-table-row" data-id="1002"><td>${CHECKBOX}</td><td>1002</td><td>测试商品乙</td><td><div class="ovui-switch" role="switch" aria-checked="false" id="sw1002"></div></td><td><a class="row-action" data-act="edit">编辑</a><a class="row-action" data-act="off">下架</a><a class="row-action" data-act="del">删除</a></td></tr>
<tr class="ant-table-row" data-id="1003"><td>${CHECKBOX}</td><td>1003</td><td>测试商品丙</td><td><div class="ovui-switch" role="switch" aria-checked="false" id="sw1003"></div></td><td><a class="row-action" data-act="restore">恢复</a><a class="row-action" data-act="more" id="more1003">更多</a></td></tr>
</tbody></table></div>
<div id="bulk" style="display:none"><button class="ant-btn" id="bulk-off">批量下架</button></div>
<div style="margin-top:8px"><button class="ant-btn" id="submit" disabled>提交</button> <a class="row-action" aria-disabled="true" id="aria-off">不可用</a></div>
<div class="ant-popover ant-popconfirm" id="pop"><div>确认下架？</div><button class="ant-btn" id="pop-no">取消</button> <button class="ant-btn" id="pop-yes">确定</button></div>
<div class="ant-dropdown-menu" id="menu"><div class="ant-dropdown-menu-item" data-act="copy">复制</div><div class="ant-dropdown-menu-item" data-act="recycle">移入回收站</div></div>
<div class="ant-modal-wrap" role="dialog" id="modal"><div class="ant-modal"><div>确认删除？</div><button class="ant-btn" id="m-no">取消</button> <button class="ant-btn" id="m-yes">确定</button></div></div>
<script>${BASE_JS}
let popId = null; let closeTimer = null;
const rows = () => [...document.querySelectorAll('tbody tr')];
const updateBulk = () => {
  rows().forEach((r) => { const c = r.querySelector('input[type=checkbox]'); r.querySelector('.ant-checkbox').classList.toggle('ant-checkbox-checked', c.checked); });
  $('#bulk').style.display = rows().some((r) => r.querySelector('input').checked) ? 'block' : 'none';
};
document.addEventListener('change', (e) => { if (e.target.matches('input[type=checkbox]')) updateBulk(); });
document.addEventListener('click', (e) => {
  const sw = e.target.closest('.ovui-switch');
  if (sw) { const on = sw.classList.toggle('ovui-switch-checked'); sw.setAttribute('aria-checked', String(on)); post('/api/switch', { id: sw.closest('tr').dataset.id, on }).then(() => log('switch:' + sw.closest('tr').dataset.id + ':' + on)); return; }
  const tab = e.target.closest('.ant-tabs-tab');
  if (tab) { fetch('/api/list?tab=' + tab.id).then((r) => r.json()).then(() => { $('#panel').textContent = '面板:' + tab.id; }); return; }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  const row = act.closest('tr'); const id = row && row.dataset.id;
  switch (act.dataset.act) {
    case 'off': if (id === '1002') { popId = id; const r = act.getBoundingClientRect(); const p = $('#pop'); p.style.display = 'block'; p.style.left = (r.left + window.scrollX) + 'px'; p.style.top = (r.bottom + window.scrollY + 4) + 'px'; } else post('/api/off', { id }).then(() => log('off:' + id)); break;
    case 'edit': log('edit:' + id); break;
    case 'del': $('#modal').dataset.id = id; $('#modal').style.display = 'block'; break;
    case 'restore': post('/api/restore', { id }).then(() => log('restore:' + id)); break;
    case 'recycle': post('/api/recycle', { id: '1003' }).then(() => log('recycle:1003')); $('#menu').style.display = 'none'; break;
    case 'copy': log('copy'); $('#menu').style.display = 'none'; break;
    default: break;
  }
});
$('#pop-no').addEventListener('click', () => { $('#pop').style.display = 'none'; });
$('#pop-yes').addEventListener('click', () => { $('#pop').style.display = 'none'; post('/api/off-confirm', { id: popId }).then(() => log('off-confirm:' + popId)); });
$('#m-no').addEventListener('click', () => { $('#modal').style.display = 'none'; });
$('#m-yes').addEventListener('click', () => { $('#modal').style.display = 'none'; post('/api/delete', { id: $('#modal').dataset.id }).then(() => log('delete:' + $('#modal').dataset.id)); });
$('#bulk-off').addEventListener('click', () => post('/api/bulk-off', { ids: rows().filter((r) => r.querySelector('input').checked).map((r) => r.dataset.id) }).then(() => log('bulk-off')));
const more = $('#more1003'); const menu = $('#menu');
const hide = () => { closeTimer = setTimeout(() => { menu.style.display = 'none'; }, 250); };
more.addEventListener('mouseenter', () => { clearTimeout(closeTimer); const r = more.getBoundingClientRect(); menu.style.display = 'block'; menu.style.left = (r.left + window.scrollX) + 'px'; menu.style.top = (r.bottom + window.scrollY) + 'px'; });
more.addEventListener('mouseleave', hide); menu.addEventListener('mouseenter', () => clearTimeout(closeTimer)); menu.addEventListener('mouseleave', hide);
window.__ready = true;
</script>`;

const PAGES = {
    '/table.html': TABLE_PAGE,
    '/covered.html': (q) => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="target">下架</button>
<div id="mask" style="position:fixed;top:0;left:0;right:0;bottom:0;z-index:999;background:rgba(255,255,255,.01)"></div>
<script>${BASE_JS}
$('#target').addEventListener('click', () => post('/api/covered', {}).then(() => log('covered-clicked')));
const ms = Number(${JSON.stringify(q.get('unmask') ?? '0')}); if (ms) setTimeout(() => $('#mask').remove(), ms);
window.__ready = true;</script>`,
    '/dup.html': () => `${HEAD}<div id="status">idle</div><table class="ant-table"><tbody>
<tr class="ant-table-row"><td>2001</td><td>同名商品</td><td><a class="row-action" data-act="off">下架</a></td></tr>
<tr class="ant-table-row"><td>2002</td><td>同名商品</td><td><a class="row-action" data-act="off">下架</a></td></tr></tbody></table>
<script>${BASE_JS}
document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]'); if (a) post('/api/off', { id: a.closest('tr').children[0].textContent }).then(() => log('off:' + a.closest('tr').children[0].textContent)); });
window.__ready = true;</script>`,
    '/form.html': () => `${HEAD}<div id="status">idle</div><div id="len"></div>
<label for="pid">商品ID</label> <input id="pid" class="ant-input"><br>
<input id="kw" placeholder="搜索" class="ant-input"><br>
<input id="pw" type="password" placeholder="密码"><br>
<textarea id="note" placeholder="备注"></textarea><br>
<div id="ce" contenteditable="true" style="border:1px solid #999;min-height:24px;width:300px"></div>
<button class="ant-btn" id="go">查询</button>
<script>${BASE_JS}
const q = () => fetch('/api/search?q=' + encodeURIComponent($('#kw').value || $('#pid').value)).then((r) => r.json()).then(() => log('search-done'));
$('#kw').addEventListener('keydown', (e) => { if (e.key === 'Enter') q(); });
$('#go').addEventListener('click', q);
document.addEventListener('input', (e) => { $('#len').textContent = e.target.id + ':' + ((e.target.value !== undefined ? e.target.value : e.target.textContent).length); });
window.__focusEvents = []; document.addEventListener('focusin', (e) => window.__focusEvents.push(e.target.id));
window.__ready = true;</script>`,
    '/dialog.html': () => `${HEAD}<div id="status">idle</div>
<button class="ant-btn" id="c">删除</button> <button class="ant-btn" id="a">提示</button> <button class="ant-btn" id="p">命名</button> <button class="ant-btn" id="bu">离开</button> <a id="away" href="/x">去别处</a>
<script>${BASE_JS}
$('#c').addEventListener('click', () => { if (confirm('确定删除吗？')) post('/api/confirmed', {}).then(() => log('confirmed')); else log('cancelled'); });
$('#a').addEventListener('click', () => { alert('已提示'); log('alerted'); });
$('#p').addEventListener('click', () => { const v = prompt('名称？', 'x'); log('prompt:' + (v === null ? 'null' : 'text')); });
$('#bu').addEventListener('click', () => { window.onbeforeunload = () => 'unsaved'; log('armed-unload'); });
window.__ready = true;</script>`,
    '/links.html': () => `${HEAD}<div id="status">idle</div>
<a id="same" href="/x">同源链接</a> <a id="logout" href="/ffa/govern-order-report/order_entry">订单报备</a> <a id="blank" href="/x" target="_blank">新窗口</a>
<a id="other" href="${ORIGIN2}/x">外站</a> <a id="js" href="javascript:void(0)">脚本链接</a> <a id="mail" href="mailto:a@b.c">邮件</a> <a id="dl" href="/x.csv" download>下载</a>
<button class="ant-btn" id="nav-cross">跳外站</button> <button class="ant-btn" id="nav-logout">去报备页</button> <button class="ant-btn" id="open-win">开窗口</button> <button class="ant-btn" id="quit">退出登录</button>
<script>${BASE_JS}
$('#js').addEventListener('click', () => log('js-link'));
$('#nav-cross').addEventListener('click', () => { location.href = '${ORIGIN2}/x'; });
$('#nav-logout').addEventListener('click', () => { location.href = '/ffa/govern-order-report/order_entry'; });
$('#open-win').addEventListener('click', () => { window.open('/x', '_blank'); log('opened'); });
$('#quit').addEventListener('click', () => post('/aff/logout/', {}));
window.__ready = true;</script>`,
    '/forms.html': () => `${HEAD}<div id="status">idle</div>
<form method="post" action="/aff/logout/"><button class="ant-btn" id="f-logout">提交甲</button></form>
<form method="post" action="${ORIGIN2}/x"><button class="ant-btn" id="f-other">提交外站</button></form>
<form method="post" action="/ffa/govern-order-report/order_entry"><button class="ant-btn" id="f-logpage">提交乙</button></form>
<form method="post" action="/api/form-plain" id="f-ok-form"><button class="ant-btn" id="f-ok">提交本站</button></form>
<form method="post" action="${ORIGIN2}/x"><input id="f-field" placeholder="外站表单输入"></form>
<a href="${ORIGIN2}/x"><button class="ant-btn" id="in-link">链内按钮</button></a>
<a href="/ffa/govern-order-report/order_entry" id="danger">危险链接</a> <button class="ant-btn" id="focus-danger">聚焦危险链接</button>
<script>${BASE_JS}
$('#f-ok-form').addEventListener('submit', (e) => { e.preventDefault(); post('/api/form-ok', {}).then(() => log('form-ok')); });
$('#focus-danger').addEventListener('click', () => $('#danger').focus());
window.__ready = true;</script>`,
    '/chooser.html': () => `${HEAD}<div id="status">idle</div>
<input type="file" id="f"> <label for="f2" class="ant-btn">上传标签</label><input type="file" id="f2" style="display:none">
<button class="ant-btn" id="open-chooser">脚本打开选择器</button> <button class="ant-btn" id="dl">下载文件</button>
<script>${BASE_JS}
window.__chooserLog = [];
$('#open-chooser').addEventListener('click', () => { $('#f').click(); log('chooser-asked'); });
$('#dl').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['x'], { type: 'text/plain' })); a.download = 'e2e-download.txt'; document.body.appendChild(a); a.click(); a.remove(); log('download-asked'); });
window.__ready = true;</script>`,
    '/popup.html': () => `${HEAD}<div id="status">idle</div>
<select id="sel" class="native"><option>甲</option><option>乙</option></select> <input type="color" id="col">
<script>${BASE_JS}
$('#sel').addEventListener('change', () => post('/api/select-changed', {}));
window.__ready = true;</script>`,
    '/virtual.html': () => `${HEAD}<div id="status">idle</div>
<div id="vp" class="virtual-list" style="height:300px;width:600px;overflow:auto;position:relative;border:1px solid #999"><div id="spacer" style="height:3000px"></div></div>
<script>${BASE_JS}
const vp = $('#vp');
const render = () => { vp.querySelectorAll('.list-row').forEach((n) => n.remove()); const first = Math.max(0, Math.floor(vp.scrollTop / 30) - 2);
  for (let i = first; i < first + 16; i += 1) { const d = document.createElement('div'); d.className = 'list-row'; d.style.cssText = 'position:absolute;left:0;width:580px;height:30px;top:' + (i * 30) + 'px'; d.innerHTML = '<span>' + (9000 + i) + '</span> <a class="row-action" data-act="off">下架</a>'; vp.appendChild(d); } };
vp.addEventListener('scroll', render); render();
vp.addEventListener('click', (e) => { const a = e.target.closest('[data-act]'); if (a) { const id = a.parentNode.firstChild.textContent; post('/api/off', { id }).then(() => log('off:' + id)); } });
window.__ready = true;</script>`,
    '/shadow.html': () => `${HEAD}<div id="status">idle</div><div id="host"></div>
<script>${BASE_JS}
const root = $('#host').attachShadow({ mode: 'open' }); root.innerHTML = '<button id="deep" style="padding:4px 12px">深处按钮</button>';
root.getElementById('deep').addEventListener('click', () => post('/api/shadow', {}).then(() => log('shadow-clicked')));
const closed = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' }); closed.innerHTML = '<button style="padding:4px 12px">封闭按钮</button>';
window.__ready = true;</script>`,
    '/iframe.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="outside">外面按钮</button>
<iframe id="same" src="/framed.html" style="width:300px;height:80px"></iframe><div id="wrap-cross" style="display:inline-block;width:300px;height:80px"><iframe id="cross" src="${ORIGIN2}/framed.html" style="width:300px;height:80px"></iframe></div>
<script>window.__ready = true;</script>`,
    '/framed.html': () => `${HEAD}<button class="ant-btn" id="inner">里面按钮</button><script>document.getElementById('inner').addEventListener('click', () => fetch('/api/framed', { method: 'POST', body: '{}' }));</script>`,
    '/long.html': () => `${HEAD}<div id="status">idle</div><div style="height:4000px">上面很长</div><button class="ant-btn" id="far">很远的按钮</button><div style="height:1200px"></div>
<script>${BASE_JS}
$('#far').addEventListener('click', () => post('/api/far', {}).then(() => log('far-clicked')));
window.__ready = true;</script>`,
    '/slow.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="slow">加载</button>
<script>${BASE_JS}
$('#slow').addEventListener('click', () => fetch('/api/slow').then((r) => r.json()).then(() => log('loaded')));
window.__ready = true;</script>`,
    '/hoverrow.html': () => `${HEAD}<div id="status">idle</div><style>.actions{visibility:hidden}.hrow:hover .actions{visibility:visible}</style>
<table class="ant-table"><tbody><tr class="ant-table-row hrow" data-id="3001"><td>3001</td><td>悬停商品</td><td><span class="actions"><a class="row-action" data-act="off">下架</a></span></td></tr></tbody></table>
<script>${BASE_JS}
document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]'); if (a) post('/api/off', { id: '3001' }).then(() => log('off:3001')); });
window.__ready = true;</script>`,
    '/antd.html': () => `${HEAD}<style>
.ant-modal-root .ant-modal-mask{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.45);z-index:1000}
.ant-modal-root .ant-modal-wrap{display:block;background:none;position:fixed;top:0;left:0;right:0;bottom:0;overflow:auto;z-index:1000}
.ant-modal-root .ant-modal{position:relative;width:420px;margin:100px auto;background:#fff}
.ant-modal-content{padding:16px;position:relative}.ant-modal-close{position:absolute;top:8px;right:8px;border:0;background:none}
.ant-modal-footer{text-align:right;margin-top:16px}
.ant-btn-primary{background:#1677ff;color:#fff}
.ant-select{display:inline-block;width:160px}.ant-select-selector{border:1px solid #bbb;padding:2px 8px;position:relative;cursor:pointer;height:28px}
.ant-select-selection-search-input{position:absolute;top:0;left:0;width:100%;height:100%;opacity:0;cursor:pointer}
.ant-select-dropdown{position:absolute;background:#fff;border:1px solid #bbb;z-index:1050;width:160px}.ant-select-item{padding:4px 8px;cursor:pointer}
.ant-tabs-tab{display:inline-block;padding:6px 14px;cursor:pointer}.ant-tabs-tab-active{border-bottom:2px solid #1677ff}
.ant-dropdown-menu{list-style:none;margin:0;padding:0;border:1px solid #bbb;background:#fff;position:absolute;z-index:1050}
.ant-dropdown-menu-item{padding:5px 12px;cursor:pointer}
</style><div id="status">idle</div>
<div class="ant-tabs-nav"><div class="ant-tabs-nav-wrap"><div class="ant-tabs-nav-list">
<div class="ant-tabs-tab ant-tabs-tab-active" id="t1"><div role="tab" aria-selected="true" class="ant-tabs-tab-btn" tabindex="0">出售中</div></div>
<div class="ant-tabs-tab" id="t2"><div role="tab" aria-selected="false" class="ant-tabs-tab-btn" tabindex="0">已下架</div></div></div></div></div>
<div class="ant-select ant-select-single ant-select-show-search" id="sel"><div class="ant-select-selector"><span class="ant-select-selection-search"><input type="search" class="ant-select-selection-search-input" role="combobox" aria-haspopup="listbox" aria-expanded="false" readonly></span><span class="ant-select-selection-item" title="全部">全部</span></div></div>
<div style="margin:10px 0"><div class="ant-table-wrapper"><table><tbody class="ant-table-tbody">
<tr class="ant-table-row ant-table-row-level-0" data-row-key="5001"><td class="ant-table-cell ant-table-selection-column"><label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox" class="ant-checkbox-input" value=""><span class="ant-checkbox-inner"></span></span></label></td><td class="ant-table-cell">5001</td><td class="ant-table-cell"><button type="button" class="ant-btn ant-btn-link ant-btn-sm" id="del5001"><span>删 除</span></button></td></tr>
<tr class="ant-table-row ant-table-row-level-0" data-row-key="5002"><td class="ant-table-cell ant-table-selection-column"><label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox" class="ant-checkbox-input" value=""><span class="ant-checkbox-inner"></span></span></label></td><td class="ant-table-cell">5002</td><td class="ant-table-cell"><button type="button" class="ant-btn ant-btn-link ant-btn-sm"><span>删 除</span></button></td></tr>
</tbody></table></div></div>
<div class="ant-modal-root" id="root" style="display:none"><div class="ant-modal-mask"></div><div tabindex="-1" class="ant-modal-wrap" role="dialog" aria-labelledby="mt"><div role="document" class="ant-modal">
<div tabindex="0" aria-hidden="true" style="width:0;height:0;overflow:hidden;outline:none"></div><div class="ant-modal-content">
<button type="button" aria-label="Close" class="ant-modal-close"><span class="ant-modal-close-x"><span role="img" aria-label="close" class="anticon anticon-close ant-modal-close-icon"><svg viewBox="64 64 896 896" width="1em" height="1em"><path d="M0 0"/></svg></span></span></button>
<div class="ant-modal-header"><div class="ant-modal-title" id="mt">删除确认</div></div><div class="ant-modal-body"><p>确定要删除这条记录吗？</p></div>
<div class="ant-modal-footer"><button type="button" class="ant-btn ant-btn-default" id="mno"><span>取 消</span></button><button type="button" class="ant-btn ant-btn-primary" id="myes"><span>确 定</span></button></div></div>
<div tabindex="0" aria-hidden="true" style="width:0;height:0;overflow:hidden;outline:none"></div></div></div></div>
<script>${BASE_JS}
const sel = $('#sel'); let dd = null;
sel.addEventListener('click', () => { if (dd) { dd.remove(); dd = null; return; } dd = document.createElement('div'); dd.className = 'ant-select-dropdown'; const r = sel.getBoundingClientRect(); dd.style.left = (r.left + scrollX) + 'px'; dd.style.top = (r.bottom + scrollY) + 'px';
  dd.innerHTML = '<div role="listbox"><div class="rc-virtual-list"><div class="rc-virtual-list-holder"><div role="option" class="ant-select-item ant-select-item-option" aria-selected="false" title="已上架"><div class="ant-select-item-option-content">已上架</div></div><div role="option" class="ant-select-item ant-select-item-option" aria-selected="false" title="已下架"><div class="ant-select-item-option-content">已下架</div></div></div></div></div>';
  dd.addEventListener('click', (e) => { const o = e.target.closest('[role=option]'); if (o) { $('.ant-select-selection-item').textContent = o.getAttribute('title'); dd.remove(); dd = null; fetch('/api/select?v=' + encodeURIComponent(o.getAttribute('title'))).then(() => log('selected')); } }); document.body.appendChild(dd); });
document.querySelectorAll('.ant-tabs-tab').forEach((t) => t.addEventListener('click', () => { document.querySelectorAll('.ant-tabs-tab').forEach((x) => { x.classList.toggle('ant-tabs-tab-active', x === t); x.firstChild.setAttribute('aria-selected', String(x === t)); }); fetch('/api/tab?id=' + t.id).then(() => log('tab:' + t.id)); }));
document.querySelectorAll('.ant-table-row').forEach((r) => { r.querySelector('input').addEventListener('change', (e) => r.querySelector('.ant-checkbox').classList.toggle('ant-checkbox-checked', e.target.checked)); r.querySelector('.ant-btn').addEventListener('click', () => { $('#root').dataset.id = r.dataset.rowKey; $('#root').style.display = 'block'; }); });
$('#mno').addEventListener('click', () => { $('#root').style.display = 'none'; });
document.querySelector('.ant-modal-close').addEventListener('click', () => { $('#root').style.display = 'none'; });
$('#myes').addEventListener('click', () => { $('#root').style.display = 'none'; post('/api/antd-delete', { id: $('#root').dataset.id }).then(() => log('antd-delete:' + $('#root').dataset.id)); });
window.__ready = true;</script>`,
    '/anim.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="open">打开</button>
<div class="ant-modal-wrap" role="dialog" id="wrap" style="display:none;opacity:0;transition:opacity .2s"><div class="ant-modal"><button class="ant-btn" id="ok">确定</button></div></div>
<script>${BASE_JS}
$('#open').addEventListener('click', () => { const w = $('#wrap'); w.style.display = 'block'; requestAnimationFrame(() => requestAnimationFrame(() => { w.style.opacity = '1'; })); });
$('#ok').addEventListener('click', () => post('/api/anim-ok', {}).then(() => log('anim-ok')));
window.__ready = true;</script>`,
    '/timer.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="deb">防抖提交</button>
<script>${BASE_JS}
$('#deb').addEventListener('click', () => { const t = performance.now(); setTimeout(() => { window.__latency = Math.round(performance.now() - t); post('/api/debounced', {}).then(() => log('debounced')); }, 300); });
window.__ready = true;</script>`,
    // ---- pages of the review round: the page changes at the instant of the press, the focus is stolen, a dialog is still fading, what a label may say
    '/swap.html': (q) => `${HEAD}<div id="status">idle</div><div style="position:relative;width:200px;height:50px;margin:20px">
<button class="ant-btn" id="a" style="position:absolute;left:0;top:0;width:200px;height:50px">下架</button>
<button class="ant-btn" id="b" style="position:absolute;left:0;top:0;width:200px;height:50px;display:none;background:#fdd">全部删除</button></div>
<script>${BASE_JS}
$('#a').addEventListener('click', () => post('/api/a', {})); $('#b').addEventListener('click', () => post('/api/b', {}));
let flip = false; const B = $('#b'); const step = () => { flip = !flip; B.style.display = flip ? 'block' : 'none'; };
const beat = ${JSON.stringify(q.get('beat') ?? 'mc')};
if (beat === 'mc') { const ch = new MessageChannel(); ch.port1.onmessage = () => { step(); ch.port2.postMessage(0); }; ch.port2.postMessage(0); }
else if (beat === 'raf') { const f = () => { step(); requestAnimationFrame(f); }; requestAnimationFrame(f); }
else setInterval(step, Number(beat.split(':')[1]));
window.__ready = true;</script>`,
    '/shuffle.html': (q) => `${HEAD}<div id="status">idle</div><table class="ant-table"><tbody id="tb"></tbody></table>
<script>${BASE_JS}
let order = [1001, 1002];
const render = () => { $('#tb').innerHTML = order.map((id) => '<tr class="ant-table-row"><td>' + id + '</td><td><a class="act" tabindex="0" data-id="' + id + '">下架</a></td></tr>').join(''); };
document.addEventListener('click', (e) => { const a = e.target.closest('.act'); if (a) post('/api/off', { id: a.dataset.id }); });
render(); const swap = () => { order.reverse(); render(); };
const beat = ${JSON.stringify(q.get('beat') ?? 'mc')};
if (beat === 'mc') { const ch = new MessageChannel(); ch.port1.onmessage = () => { swap(); ch.port2.postMessage(0); }; ch.port2.postMessage(0); }
else { const f = () => { swap(); requestAnimationFrame(f); }; requestAnimationFrame(f); }
window.__ready = true;</script>`,
    '/thief.html': () => `${HEAD}<div id="status">idle</div><label for="n">名称</label> <input id="n"><br><label for="r">备注</label> <input id="r"><br><label for="q">搜索</label> <input id="q"><input id="pw" type="password">
<script>${BASE_JS}
$('#n').addEventListener('focus', () => setTimeout(() => $('#r').focus(), 0));
$('#q').addEventListener('focus', () => setTimeout(() => $('#pw').focus(), 0));
window.__ready = true;</script>`,
    '/closing.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="open">打开</button>
<div id="m1" class="ant-modal-wrap" role="dialog" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.2);z-index:1000;transition:opacity .6s"><div class="ant-modal" style="margin:80px auto;width:300px;background:#fff;padding:10px"><b>第一步</b> <button class="ant-btn" id="ok1">确定</button></div></div>
<div id="m2" class="ant-modal-wrap" role="dialog" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.2);z-index:1000"><div class="ant-modal" style="margin:80px auto;width:300px;background:#fff;padding:10px"><b>第二步</b> <button class="ant-btn" id="ok2">确定</button></div></div>
<script>${BASE_JS}
$('#open').addEventListener('click', () => { $('#m1').style.display = 'block'; });
$('#ok1').addEventListener('click', () => { post('/api/m1', {}); $('#m1').style.opacity = '0'; setTimeout(() => { $('#m1').style.display = 'none'; }, 600); setTimeout(() => { $('#m2').style.display = 'block'; }, 100); });
$('#ok2').addEventListener('click', () => { post('/api/m2', {}); $('#m2').style.display = 'none'; });
window.__ready = true;</script>`,
    '/stacking.html': () => `${HEAD}<div id="status">idle</div>
<div style="position:fixed;left:0;top:0;width:500px;height:200px;z-index:100;transform:translateZ(0)"><div role="dialog" id="d1" style="position:absolute;left:50px;top:50px;width:300px;height:80px;z-index:1;background:#eee"><button class="ant-btn" id="b1">确定</button></div></div>
<div role="dialog" id="d2" style="position:fixed;left:50px;top:50px;width:300px;height:80px;z-index:2;background:#ddd"><button class="ant-btn" id="b2">确定</button></div>
<script>${BASE_JS}
['b1', 'b2'].forEach((id) => document.getElementById(id).addEventListener('click', () => post('/api/' + id, {})));
window.__ready = true;</script>`,
    '/exitlinks.html': () => `${HEAD}<div id="status">idle</div>
${['退出', '安全退出', '退出系统', '⎋ Logout', 'Log off', '登出系统'].map((l, i) => `<button class="ant-btn" id="lo${i}">${l}</button>`).join(' ')}
<button class="ant-btn" id="lo">退出登录<span id="ic" style="display:inline-block;width:14px;height:14px;background:#ccc">×</span></button>
<ul><li role="menuitem" id="mi" style="cursor:pointer">登出<i id="ic2" style="display:inline-block;width:14px;height:14px;background:#ccc"></i></li></ul>
<script>${BASE_JS}
for (let i = 0; i < 6; i += 1) $('#lo' + i).addEventListener('click', () => post('/aff/logout/' + i, {}));
$('#lo').addEventListener('click', () => post('/aff/logout-button', {})); $('#mi').addEventListener('click', () => post('/aff/logout-menu', {}));
window.__ready = true;</script>`,
    '/basetarget.html': () => `<!doctype html><meta charset="utf-8"><base target="_blank"><title>e2e</title><div id="status">idle</div><a id="lk" href="/x" class="act">打开详情</a><script>${BASE_JS}\nwindow.__ready = true;</script>`,
    '/disabled.html': () => `${HEAD}<div id="status">idle</div>
<button class="Btn_btn__9a Btn_disabled__2xYz" id="h">按钮哈希</button> <button data-disabled="true" id="d">按钮数据</button> <button class="btnDisabled" id="c">按钮驼峰</button> <button class="disabled-look" id="ok">按钮灰色</button>
<script>${BASE_JS}
for (const id of ['h', 'd', 'c', 'ok']) $('#' + id).addEventListener('click', () => post('/api/' + id, {}));
window.__ready = true;</script>`,
    '/presskeys.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="dangerous">删除全部</button> <button class="ant-btn" id="safe">取消</button> <button class="ant-btn" id="del">删除</button>
<div id="m" class="ant-modal" role="dialog" style="display:none;position:absolute;top:80px;left:100px;background:#eee;padding:10px"><span>确认？</span> <button class="ant-btn" id="no">取消弹层</button> <button class="ant-btn" id="ok">确定</button></div>
<script>${BASE_JS}
$('#dangerous').addEventListener('click', () => post('/api/dangerous', {})); $('#ok').addEventListener('click', () => post('/api/ok', {})); $('#no').addEventListener('click', () => post('/api/no', {}));
$('#del').addEventListener('click', () => { post('/api/del', {}); $('#m').style.display = 'block'; $('#ok').focus(); });
window.__ready = true;</script>`,
    '/ids.html': (q) => `${HEAD}<div id="status">idle</div><table class="ant-table"><tbody>${(q.get('rows') ?? '99,1234').split(',').map((id) => `<tr class="ant-table-row"><td>${id.startsWith('p') ? 'x' : id}</td><td>${id.startsWith('p') ? `¥${id.slice(1)}` : '商品'}</td><td><a class="act" tabindex="0" data-id="${id}">下架</a></td></tr>`).join('')}</tbody></table>
<script>${BASE_JS}
document.addEventListener('click', (e) => { const a = e.target.closest('.act'); if (a) post('/api/off', { id: a.dataset.id }); });
window.__ready = true;</script>`,
    '/blind.html': (q) => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="slow">加载</button>
<script>${BASE_JS}
$('#slow').addEventListener('click', () => fetch('/api/slow3').then((r) => ${q.get('read') === '0' ? 'r' : 'r.text()'}).then(() => log('loaded')));
window.__ready = true;</script>`,
    '/canaries.html': () => `${HEAD}<div id="status">idle</div>
<div class="header"><div class="user-info" tabindex="0" style="cursor:pointer" id="shopsw">小明的旗舰店</div><span class="nav-tab ClassCanaryZq15" tabindex="0" id="tab1">TabCanZq26</span><div role="menuitem" id="mi">MenuCanZq27</div></div>
<button class="ant-btn ClassCanaryZq15" id="sb">BtnCanZq03</button> <button class="ant-btn" id="ab" aria-label="AriaCanZq05"><svg width="10" height="10"><path d="M0 0h10v10H0z"/></svg></button>
<input id="i1" placeholder="PhCanZq07"> <a id="lk" href="/x">Nike</a>
<table class="ant-table"><tbody><tr class="ant-table-row"><td>8001</td><td><a class="act" tabindex="0" id="p1">夏季新款连衣裙</a></td><td>张三</td><td><a class="act" tabindex="0" id="p4">iPhone15 Pro</a><a class="act" tabindex="0">下架</a></td></tr></tbody></table>
<script>${BASE_JS}
document.addEventListener('click', (e) => { const a = e.target.closest('#lk'); if (a) e.preventDefault(); });
window.__ready = true;</script>`,
    '/spa-logout.html': () => `${HEAD}<div id="status">idle</div><button class="ant-btn" id="go">去别处</button>
<script>${BASE_JS}
$('#go').addEventListener('click', () => { setTimeout(() => history.pushState({}, '', '/aff/logout/'), 50); });
window.__ready = true;</script>`,
    '/csp.html': () => ({
        headers: { 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'" },
        body: `${HEAD}<div id="status">idle</div><button class="ant-btn" id="slow">加载</button>
<script>${BASE_JS}
$('#slow').addEventListener('click', () => fetch('/api/slow3').then((r) => r.text()).then(() => log('loaded')));
window.__ready = true;</script>`,
    }),
    '/focusevents.html': () => `${HEAD}<div id="status">idle</div><a id="lk" href="/x2">去</a><script>window.__ready = true;</script>`,
    '/x2': () => `${HEAD}<div id="status">page x2</div><script>window.__ready = true;</script>`,
    '/x': () => `${HEAD}<div id="status">page x</div><script>window.__ready = true;</script>`,
    '/ffa/mshop/homepage/index': () => `${HEAD}<div id="status">home</div><script>window.__ready = true;</script>`,
    '/ffa/govern-order-report/order_entry': () => `${HEAD}<div id="status">the page that would log the session out</div><script>window.__ready = true;</script>`,
};
let ORIGIN2 = 'http://localhost:0';

// ---------------------------------------------------------------------------------------------------------------- the local server
/** Every request that is not a page load is logged: the record of what the pages sent. Two origins on this machine (127.0.0.1 and localhost). */
export async function startServer() {
    const arrivals = [];
    const handle = (req, res) => {
        const u = new URL(req.url, 'http://x');
        const chunks = [];
        req.on('data', (d) => chunks.push(d));
        req.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            const page = PAGES[u.pathname];
            const send = (code, type, text, extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(text); };
            if (page && req.method === 'GET') {
                arrivals.push({ t: Date.now(), kind: 'page', method: req.method, path: u.pathname, host: req.headers.host });
                const out = page(u.searchParams); // (a string, or { body, headers } for a page that comes with headers of its own)
                return typeof out === 'string' ? send(200, 'text/html; charset=utf-8', out) : send(200, 'text/html; charset=utf-8', out.body, out.headers ?? {});
            }
            if (u.pathname === '/favicon.ico') return send(204, 'text/plain', '');
            arrivals.push({ t: Date.now(), kind: 'request', method: req.method, path: u.pathname + u.search, body: body.slice(0, 300), host: req.headers.host });
            if (u.pathname === '/api/slow') return setTimeout(() => send(200, 'application/json', '{"ok":true}'), 900);
            if (u.pathname === '/api/slow3') return setTimeout(() => send(200, 'application/json', '{"ok":true}'), 3000);
            return send(200, 'application/json', '{"ok":true}');
        });
    };
    const first = http.createServer(handle);
    await new Promise((resolve, reject) => { first.once('error', reject); first.listen(0, '127.0.0.1', resolve); });
    const port = first.address().port;
    const servers = [first];
    // the same port on ::1, so http://localhost:PORT is reachable however Chrome resolves the name
    const second = http.createServer(handle);
    if (await new Promise((resolve) => { second.once('error', () => resolve(false)); second.listen(port, '::1', () => resolve(true)); })) servers.push(second);
    ORIGIN2 = `http://localhost:${port}`;
    return {
        origin: `http://127.0.0.1:${port}`, origin2: ORIGIN2, arrivals,
        reset() { arrivals.length = 0; },
        requests: () => arrivals.filter((a) => a.kind === 'request').map((a) => `${a.method} ${a.path}${a.body ? ` ${a.body}` : ''}`),
        pages: () => arrivals.filter((a) => a.kind === 'page').map((a) => a.path),
        close() { for (const s of servers) { s.closeAllConnections?.(); s.close(); } },
    };
}

// ---------------------------------------------------------------------------------------------------------------- the throwaway Chrome
export function assertNotDebugPort(port) {
    if (Number(port) === DEBUG_PORT) throw new Error(`refusing port ${DEBUG_PORT}: that is the operator's Chrome-Debug; this tool starts its own browser`);
}
export function findChrome(env = process.env, exists = fs.existsSync) {
    const candidates = [env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
    return candidates.find((c) => c && exists(c)) ?? null;
}
/** Remove the profile; Chrome's helpers can hold files for a moment after the kill, so retry — and never throw for it. */
export async function removeDir(dir, { rm = fs.rmSync, wait = (ms) => new Promise((r) => setTimeout(r, ms)), attempts = 12, waitMs = 500 } = {}) {
    for (let i = 0; i < attempts; i += 1) {
        try { rm(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return true; } catch { /* retry */ }
        await wait(waitMs);
    }
    return false;
}
/** pids of processes whose command line mentions `needle` (the profile directory: only this tool's browser has it). */
export function pidsMentioning(needle) {
    try {
        const out = execFileSync('ps', ['-Ao', 'pid,command'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        return out.split('\n').filter((l) => l.includes(needle)).map((l) => Number(l.trim().split(/\s+/)[0])).filter((n) => Number.isInteger(n) && n !== process.pid);
    } catch { return []; }
}
const LAUNCHED = new Set(); // the browsers this process started and has not yet killed: a signal must not leave them running

export function signalCleanup({ chromes = () => [...LAUNCHED], servers = [], exit = (code) => process.exit(code) } = {}) {
    return () => {
        for (const c of chromes()) {
            try { c.killNow(); } catch { /* gone */ }
            try { fs.rmSync(c.profile, { recursive: true, force: true }); } catch { /* helpers may still hold files: the pid is in the header */ }
        }
        for (const s of servers) { try { s.close(); } catch { /* ignore */ } }
        exit(130);
    };
}

/** Start a headless Chrome of our own: fresh profile, the port Chrome picks (read from DevToolsActivePort), killed as a process group at the end. */
export async function launchChrome({ chrome = findChrome(), spawn = nodeSpawn, profileRoot = os.tmpdir() } = {}) {
    if (!chrome) throw new Error('no Chrome found: set CHROME_BIN or pass --chrome <path>');
    const profile = fs.mkdtempSync(path.join(profileRoot, 'dy-driver-e2e-'));
    const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions',
        '--disable-background-networking', 'about:blank'], { stdio: 'ignore', detached: true });
    const killNow = () => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
        try { child.kill('SIGKILL'); } catch { /* gone */ }
    };
    const entry = { killNow, profile };
    LAUNCHED.add(entry);
    const kill = async () => {
        killNow();
        LAUNCHED.delete(entry);
        await sleep(800);
        // whatever is still running with this profile (Chrome's helpers are in the group, but be sure)
        for (const pid of pidsMentioning(profile)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        await sleep(300);
        const removed = await removeDir(profile);
        return { removed, left: pidsMentioning(profile) };
    };
    process.once('exit', () => killNow());
    let port = 0;
    for (let i = 0; i < 80 && !port; i += 1) {
        try { port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(250); }
    }
    try {
        if (!port) throw new Error('the throwaway Chrome did not say which port it listens on');
        assertNotDebugPort(port);
        let version = null;
        for (let i = 0; i < 60 && !version; i += 1) {
            version = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) }).then((r) => (r.ok ? r.json() : null), () => null);
            if (!version) await sleep(250);
        }
        if (!version) throw new Error('the throwaway Chrome did not answer');
        const base = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []);
        return { port, profile, pid: child.pid, version: version.Browser, browserWs: version.webSocketDebuggerUrl, baseTab: base.find((t) => t.type === 'page')?.id ?? null, kill, killNow };
    } catch (err) {
        await kill();
        throw err;
    }
}

// ---------------------------------------------------------------------------------------------------------------- tabs
async function browserCall(chrome, method, params) {
    const b = await CdpConnection.open(chrome.browserWs);
    try { return await b.send(method, params); } finally { b.close(); }
}
const listPages = async (chrome) => (await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()).filter((t) => t.type === 'page');
/** Close every tab but the one the browser started with (a headless window whose last tab is closed is gone, and a new background tab needs a window). */
async function closeAllTabs(chrome) {
    for (const t of await listPages(chrome).catch(() => [])) {
        if (t.id === chrome.baseTab) continue;
        await browserCall(chrome, 'Target.closeTarget', { targetId: t.id }).catch(() => {});
    }
}
async function until(fn, { timeoutMs = 10000, everyMs = 100 } = {}) {
    const t0 = Date.now();
    for (;;) {
        let v; try { v = await fn(); } catch { v = null; }
        if (v) return v;
        if (Date.now() - t0 > timeoutMs * SLOW) throw new Error('timeout');
        await sleep(everyMs);
    }
}
/** Open a page in a new tab (in front, as a new tab is) and wait for its own "ready" flag. */
async function openTab(chrome, url, { background = false } = {}) {
    const { targetId } = await browserCall(chrome, 'Target.createTarget', { url, ...(background ? { background: true, newWindow: false } : {}) });
    const conn = await CdpConnection.open(`ws://127.0.0.1:${chrome.port}/devtools/page/${targetId}`);
    const t = { targetId, conn, eval: (expr) => evaluate(conn, expr) };
    if (url.startsWith('http')) await until(() => t.eval('window.__ready === true && document.readyState === "complete"'));
    return t;
}

// ---------------------------------------------------------------------------------------------------------------- the cases
const P = (p) => ({ page: p });
const clicked = (list, re) => list.some((l) => re.test(l));

/**
 * expect: { ok, stopReason?, error? (of the first failed step), requests: [exact list of the non-page requests the server got, "METHOD path body-prefix" —
 * a body is matched as a prefix], dom?: (t) => problems[], check?: (result, ctx) => problems[] }
 * `hidden`: run in a tab that another tab covers (the page is hidden). `armed`: a Fetch interception that fails every non-GET request is on the tab.
 */
export const CASES = [
    // ---- clicking in a table
    { id: 'row-action', desc: 'click 下架 in the row of 1001: one POST, the row\'s own', ...P('/table.html'),
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'waitFor', text: 'off:1001' }],
        expect: { ok: true, requests: ['POST /api/off {"id":"1001"}'] } },
    { id: 'row-action-restore', desc: 'click 恢复 in the row of 1003 (a row whose action set is not the others\'): one POST, the row\'s own', ...P('/table.html'),
        steps: [{ do: 'click', text: '恢复', row: { containing: '1003' } }, { do: 'waitFor', text: 'restore:1003' }],
        expect: { ok: true, requests: ['POST /api/restore {"id":"1003"}'] } },
    { id: 'ambiguous', desc: 'click 下架 without a row: three matches, nothing is sent', ...P('/table.html'),
        steps: [{ do: 'click', text: '下架' }], expect: { ok: false, error: 'AMBIGUOUS', requests: [] } },
    { id: 'nth', desc: 'nth picks the second 下架 (row 1002 has a popconfirm: no request until it is confirmed)', ...P('/table.html'),
        steps: [{ do: 'click', text: '下架', nth: 1 }], expect: { ok: true, requests: [] } },
    { id: 'row-missing', desc: 'a row that is not there', ...P('/table.html'),
        steps: [{ do: 'click', text: '下架', row: { containing: '9999' }, timeoutMs: 1500 }], expect: { ok: false, error: 'ROW_NOT_FOUND', requests: [] } },
    { id: 'check-bulk', desc: 'check two rows (the input is an invisible layer over a styled box), the bulk bar appears, click 批量下架', ...P('/table.html'),
        steps: [{ do: 'exists', text: '批量下架', expect: false }, { do: 'check', row: { containing: '1001' } }, { do: 'check', row: { containing: '1002' } }, { do: 'click', text: '批量下架' }, { do: 'waitFor', text: 'bulk-off' }],
        expect: { ok: true, requests: ['POST /api/bulk-off {"ids":["1001","1002"]}'] } },
    { id: 'check-again', desc: 'check an already checked row: no click; uncheck it', ...P('/table.html'),
        steps: [{ do: 'check', row: { containing: '1001' } }, { do: 'check', row: { containing: '1001' } }, { do: 'check', row: { containing: '1001' }, checked: false }],
        expect: { ok: true, requests: [] }, check: (r) => (r.steps[1].detail.clicked === false && r.steps[2].detail.after === 'unchecked' ? [] : ['the second check clicked, or the uncheck failed']) },
    { id: 'switch', desc: 'a div role=switch in the row of 1002', ...P('/table.html'),
        steps: [{ do: 'click', selector: '[role="switch"]', row: { containing: '1002' } }, { do: 'waitFor', text: 'switch:1002:true' }],
        expect: { ok: true, requests: ['POST /api/switch {"id":"1002","on":true}'] } },
    { id: 'modal', desc: 'the delete link opens a modal; 确定 inside the dialog', ...P('/table.html'),
        steps: [{ do: 'click', text: '删除', row: { containing: '1001' } }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'waitFor', text: 'delete:1001' }],
        expect: { ok: true, requests: ['POST /api/delete {"id":"1001"}'] } },
    { id: 'modal-cancel', desc: 'the same modal, 取消: nothing is sent', ...P('/table.html'),
        steps: [{ do: 'click', text: '删除', row: { containing: '1001' } }, { do: 'click', text: '取消', within: { dialog: true } }, { do: 'exists', text: '确认删除？', expect: false }],
        expect: { ok: true, requests: [] } },
    { id: 'popconfirm', desc: 'a popconfirm anchored to the 下架 link of row 1002', ...P('/table.html'),
        steps: [{ do: 'click', text: '下架', row: { containing: '1002' } }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'waitFor', text: 'off-confirm:1002' }],
        expect: { ok: true, requests: ['POST /api/off-confirm {"id":"1002"}'] } },
    { id: 'hover-menu', desc: 'hover 更多: the dropdown opens on mouseenter; click an item of it', ...P('/table.html'),
        steps: [{ do: 'hover', text: '更多' }, { do: 'click', text: '移入回收站' }, { do: 'waitFor', text: 'recycle:1003' }],
        expect: { ok: true, requests: ['POST /api/recycle {"id":"1003"}'] } },
    { id: 'tabs', desc: 'tabs: click 已下架, the panel changes (a GET)', ...P('/table.html'),
        steps: [{ do: 'click', text: '已下架' }, { do: 'waitFor', text: '面板:tab-off' }], expect: { ok: true, requests: ['GET /api/list?tab=tab-off'] } },
    { id: 'disabled', desc: 'a disabled button and an aria-disabled link: refused, nothing sent', ...P('/table.html'),
        steps: [{ do: 'click', text: '提交', timeoutMs: 1200 }], expect: { ok: false, error: 'DISABLED', requests: [] } },
    { id: 'disabled-aria', desc: 'an aria-disabled link', ...P('/table.html'),
        steps: [{ do: 'click', text: '不可用', timeoutMs: 1200 }], expect: { ok: false, error: 'DISABLED', requests: [] } },
    { id: 'covered', desc: 'a button under a transparent full-page mask: never clicked through', ...P('/covered.html'),
        steps: [{ do: 'click', text: '下架', timeoutMs: 1500 }], expect: { ok: false, error: 'COVERED', requests: [] } },
    { id: 'covered-then-free', desc: 'the mask goes away after 1.2 s: the click waits and then goes through', ...P('/covered.html?unmask=1200'),
        steps: [{ do: 'click', text: '下架' }], expect: { ok: true, requests: ['POST /api/covered {}'] } },
    { id: 'dup-rows', desc: 'two rows that contain the same word', ...P('/dup.html'),
        steps: [{ do: 'click', text: '下架', row: { containing: '同名商品' } }], expect: { ok: false, error: 'ROW_AMBIGUOUS', requests: [] } },
    { id: 'dup-rows-by-id', desc: 'the same rows by their ids', ...P('/dup.html'),
        steps: [{ do: 'click', text: '下架', row: { containing: '2002' } }, { do: 'waitFor', text: 'off:2002' }], expect: { ok: true, requests: ['POST /api/off {"id":"2002"}'] } },
    { id: 'hover-row', desc: 'row actions that are only visible while the row is hovered: hover the row first', ...P('/hoverrow.html'),
        steps: [{ do: 'click', text: '下架', timeoutMs: 800 }], expect: { ok: false, error: 'HIDDEN', requests: [] } },
    { id: 'hover-row-then-click', desc: '…then hover the row and click', ...P('/hoverrow.html'),
        steps: [{ do: 'hover', selector: 'tr.hrow' }, { do: 'click', text: '下架' }, { do: 'waitFor', text: 'off:3001' }], expect: { ok: true, requests: ['POST /api/off {"id":"3001"}'] } },
    { id: 'virtual-list', desc: 'a virtual list renders rows on scroll: wheel scroll, then find the row and click', ...P('/virtual.html'),
        steps: [{ do: 'exists', text: '9020', expect: false }, { do: 'scroll', selector: '#vp', y: 600 }, { do: 'waitFor', text: '9020' }, { do: 'click', text: '下架', row: { containing: '9020' } }, { do: 'waitFor', text: 'off:9020' }],
        expect: { ok: true, requests: ['POST /api/off {"id":"9020"}'] } },
    { id: 'far-button', desc: 'a button 4000px down is scrolled into view and clicked', ...P('/long.html'),
        steps: [{ do: 'click', text: '很远的按钮' }, { do: 'waitFor', text: 'far-clicked' }], expect: { ok: true, requests: ['POST /api/far {}'] } },
    { id: 'scroll-into-view', desc: 'scroll to an element by text, then y by wheel', ...P('/long.html'),
        steps: [{ do: 'scroll', selector: '#far' }, { do: 'scroll', y: -300 }], expect: { ok: true, requests: [] },
        dom: async (t) => ((await t.eval('window.scrollY')) > 1000 ? [] : ['the page did not scroll']) },
    // ---- what the driver cannot see
    { id: 'iframe-same', desc: 'a button that exists only inside a same-origin iframe: out of scope, said so', ...P('/iframe.html'),
        steps: [{ do: 'click', text: '里面按钮', timeoutMs: 1200 }], expect: { ok: false, error: 'OUT_OF_SCOPE', requests: [] } },
    { id: 'iframe-cross', desc: 'a button inside a cross-origin iframe: not found, the error says the page has iframes it cannot read', ...P('/iframe.html'),
        steps: [{ do: 'click', text: '不存在的按钮', timeoutMs: 1200 }], expect: { ok: false, error: 'NOT_FOUND', requests: [] },
        check: (r) => (r.steps[0].detail.frames === 2 ? [] : [`frames ${r.steps[0].detail.frames}, expected 2`]) },
    { id: 'iframe-click-refused', desc: 'a click on a same-origin iframe element itself: refused before the pointer goes there (what is inside cannot be seen), the page in the frame never gets a click', ...P('/iframe.html'),
        steps: [{ do: 'click', selector: '#same', timeoutMs: 1200 }], expect: { ok: false, error: 'FRAME_CLICK', requests: [] } },
    { id: 'iframe-wrapper-refused', desc: 'a click on a container whose centre is a cross-origin iframe: refused as well', ...P('/iframe.html'),
        steps: [{ do: 'click', selector: '#wrap-cross', timeoutMs: 1200 }], expect: { ok: false, error: 'FRAME_CLICK', requests: [] } },
    { id: 'iframe-hover-allowed', desc: 'a hover over an iframe only moves the pointer: allowed', ...P('/iframe.html'),
        steps: [{ do: 'hover', selector: '#same' }], expect: { ok: true, requests: [] } },
    { id: 'select-refused', desc: 'a native <select>: refused before the pointer goes there (its menu cannot be seen or answered over CDP, and on a headed Chrome it may stay on the screen)', ...P('/popup.html'),
        steps: [{ do: 'click', selector: '#sel', timeoutMs: 1200 }], expect: { ok: false, error: 'NATIVE_POPUP', requests: [] } },
    { id: 'color-refused', desc: 'a colour input: refused as well (it opens the system colour chooser)', ...P('/popup.html'),
        steps: [{ do: 'click', selector: '#col', timeoutMs: 1200 }], expect: { ok: false, error: 'NATIVE_POPUP', requests: [] } },
    { id: 'shadow-open', desc: 'a button inside an open shadow root', ...P('/shadow.html'),
        steps: [{ do: 'click', text: '深处按钮' }, { do: 'waitFor', text: 'shadow-clicked' }], expect: { ok: true, requests: ['POST /api/shadow {}'] } },
    { id: 'shadow-closed', desc: 'a button inside a closed shadow root: the page\'s script cannot see it, the browser\'s DOM view can — the error says it is in a closed root (and nothing is clicked)', ...P('/shadow.html'),
        steps: [{ do: 'click', text: '封闭按钮', timeoutMs: 1200 }], expect: { ok: false, error: 'OUT_OF_SCOPE', requests: [] },
        check: (r) => (r.steps[0].detail.why === 'closed-shadow' && r.steps[0].detail.inClosed === 1 ? [] : [`detail ${JSON.stringify(r.steps[0].detail)}`]) },
    // ---- where a click may take the tab
    { id: 'link-same-origin', desc: 'a same-origin link is followed; the run goes on in the new page', ...P('/links.html'),
        steps: [{ do: 'click', text: '同源链接' }, { do: 'waitFor', text: 'page x' }], expect: { ok: true, requests: [] } },
    { id: 'link-logout-page', desc: 'the link to the 订单报备 page (LOGOUT_PAGES) is refused BEFORE the click: the server never sees the request', ...P('/links.html'),
        steps: [{ do: 'click', text: '订单报备' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/links.html'] },
    { id: 'link-blank', desc: 'a target=_blank link is refused', ...P('/links.html'), steps: [{ do: 'click', text: '新窗口' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] } },
    { id: 'link-other-origin', desc: 'a link to another origin is refused', ...P('/links.html'), steps: [{ do: 'click', text: '外站' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] } },
    { id: 'link-js', desc: 'a javascript: link is the page\'s own code: clicked', ...P('/links.html'),
        steps: [{ do: 'click', text: '脚本链接' }, { do: 'waitFor', text: 'js-link' }], expect: { ok: true, requests: [] } },
    { id: 'link-mail-download', desc: 'mailto and download links are refused', ...P('/links.html'),
        steps: [{ do: 'click', text: '邮件' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] } },
    { id: 'logout-control', desc: 'a button labelled 退出登录 is refused, however it is found', ...P('/links.html'),
        steps: [{ do: 'click', selector: '#quit' }], expect: { ok: false, error: 'LOGOUT_CONTROL', requests: [] } },
    { id: 'nav-cross-origin', desc: 'a button whose script sends the tab to another origin: the run stops (after the fact)', ...P('/links.html'),
        steps: [{ do: 'click', text: '跳外站' }, { do: 'wait', ms: 10 }], expect: { ok: false, stopReason: 'navigation', error: 'NAVIGATION', requests: [] } },
    { id: 'nav-logout', desc: 'a button whose script sends the tab to the 订单报备 page: the run stops (the page\'s own act; the driver cannot prevent it)', ...P('/links.html'),
        steps: [{ do: 'click', text: '去报备页' }, { do: 'wait', ms: 10 }], expect: { ok: false, stopReason: 'logout-page', error: 'LOGOUT_PAGE', requests: [] }, pagesLoaded: ['/links.html', '/ffa/govern-order-report/order_entry'] },
    { id: 'window-open', desc: 'a button that opens a window: the run stops; the window is there (cannot be prevented) and is closed by this tool', ...P('/links.html'),
        steps: [{ do: 'click', text: '开窗口' }, { do: 'wait', ms: 10 }], expect: { ok: false, stopReason: 'window-opened', error: 'WINDOW_OPENED', requests: [] } },
    // ---- what a click or Enter would send the page to, other than a plain link: a form, a link around a button, the focused control
    { id: 'form-logout', desc: 'a submit button of a form that posts to a logout address: refused BEFORE the click, the server never sees the POST', ...P('/forms.html'),
        steps: [{ do: 'click', text: '提交甲' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/forms.html'] },
    { id: 'form-other-origin', desc: 'a form that posts to another origin', ...P('/forms.html'),
        steps: [{ do: 'click', text: '提交外站' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/forms.html'] },
    { id: 'form-logout-page', desc: 'a form that posts to the 订单报备 page (LOGOUT_PAGES)', ...P('/forms.html'),
        steps: [{ do: 'click', text: '提交乙' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/forms.html'] },
    { id: 'form-same-site', desc: 'a form of the site whose page sends it by fetch: clicked, one POST', ...P('/forms.html'),
        steps: [{ do: 'click', text: '提交本站' }, { do: 'waitFor', text: 'form-ok' }], expect: { ok: true, requests: ['POST /api/form-ok {}'] } },
    { id: 'button-in-link', desc: 'a button inside a link to another origin: refused before the click (Chrome would follow the link)', ...P('/forms.html'),
        steps: [{ do: 'click', text: '链内按钮' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/forms.html'] },
    { id: 'enter-on-danger-link', desc: 'the focus is on a link to a logout page (a Tab could put it there): Enter is refused, the page is never loaded', ...P('/forms.html'),
        steps: [{ do: 'click', text: '聚焦危险链接' }, { do: 'press', key: 'Enter' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/forms.html'],
        dom: async (t) => ((await t.eval('location.pathname')) === '/forms.html' ? [] : ['the page left']) },
    { id: 'enter-in-danger-form', desc: 'Enter in a text field of a form that posts to another origin (implicit submission) is refused', ...P('/forms.html'),
        steps: [{ do: 'type', selector: '#f-field', value: 'abc' }, { do: 'press', key: 'Enter' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/forms.html'],
        dom: async (t) => ((await t.eval('document.getElementById("f-field").value')) === 'abc' ? [] : ['the text was not typed (it is the Enter that must be refused)']) },
    // ---- a native file chooser and a download: neither can be answered or undone over CDP
    { id: 'file-input-refused', desc: 'a file input is refused by a click (the chooser would sit on the screen)', ...P('/chooser.html'),
        steps: [{ do: 'click', selector: '#f' }], expect: { ok: false, error: 'FILE_CHOOSER', requests: [] } },
    { id: 'file-label-refused', desc: 'a label of a file input is refused by a click', ...P('/chooser.html'),
        steps: [{ do: 'click', text: '上传标签' }], expect: { ok: false, error: 'FILE_CHOOSER', requests: [] } },
    { id: 'file-chooser-by-script', desc: 'a button whose script opens the chooser: the browser reports it instead of showing it, and the run stops', ...P('/chooser.html'),
        steps: [{ do: 'click', text: '脚本打开选择器' }, { do: 'wait', ms: 300 }], expect: { ok: false, stopReason: 'file-chooser', error: 'FILE_CHOOSER', requests: [] } },
    { id: 'download-by-script', desc: 'a button whose script starts a download: the run stops (measured: does headless Chrome report Page.downloadWillBegin?)', ...P('/chooser.html'),
        steps: [{ do: 'click', text: '下载文件' }, { do: 'wait', ms: 500 }], expect: { ok: false, stopReason: 'download', error: 'DOWNLOAD', requests: [] } },
    // ---- native dialogs
    { id: 'dialog-stop', desc: 'confirm(): default policy stops the run, dismisses it (Cancel); the page saw "cancelled"', ...P('/dialog.html'),
        steps: [{ do: 'click', text: '删除' }, { do: 'click', text: '提示' }], expect: { ok: false, stopReason: 'dialog', requests: [] },
        dom: async (t) => ((await t.eval('window.__log.join()')) === 'cancelled' ? [] : [`the page logged ${await t.eval('window.__log.join()')}`]) },
    { id: 'dialog-accept', desc: 'confirm() with dialog: accept: the page goes on and posts', ...P('/dialog.html'),
        steps: [{ do: 'click', text: '删除', dialog: 'accept' }, { do: 'waitFor', text: 'confirmed' }], expect: { ok: true, requests: ['POST /api/confirmed {}'] } },
    { id: 'dialog-dismiss', desc: 'confirm() with dialog: dismiss, then alert() and prompt() answered', ...P('/dialog.html'),
        steps: [{ do: 'click', text: '删除', dialog: 'dismiss' }, { do: 'waitFor', text: 'cancelled' }, { do: 'click', text: '提示', dialog: 'accept' }, { do: 'waitFor', text: 'alerted' }, { do: 'click', text: '命名', dialog: 'accept' }, { do: 'waitFor', text: 'prompt:text' }],
        expect: { ok: true, requests: [] } },
    { id: 'dialog-fail', desc: 'dialog: fail fails the step', ...P('/dialog.html'),
        steps: [{ do: 'click', text: '删除', dialog: 'fail' }], expect: { ok: false, stopReason: 'dialog', error: 'DIALOG', requests: [] } },
    { id: 'beforeunload', desc: 'a beforeunload dialog on a same-origin link click is never accepted: the page stays', ...P('/dialog.html'),
        steps: [{ do: 'click', text: '离开' }, { do: 'click', text: '去别处', dialog: 'accept' }, { do: 'wait', ms: 300 }],
        expect: { ok: true, requests: [] }, dom: async (t) => ((await t.eval('location.pathname')) === '/dialog.html' ? [] : ['the page left']) },
    // ---- the caller ends the run (capture interrupted): the step that is waiting is cut short, the next one sends nothing
    { id: 'abort-mid-run', desc: 'the caller aborts 700 ms into a waitFor of 8 s: the run ends at once (stopReason aborted); the click after it is never made', ...P('/table.html'), abortAfterMs: 700,
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'waitFor', text: '不会出现的文字', timeoutMs: 8000 }, { do: 'click', text: '删除', row: { containing: '1001' } }],
        expect: { ok: false, stopReason: 'aborted', error: 'ABORTED', requests: ['POST /api/off {"id":"1001"}'] },
        check: (r) => (r.steps.length === 2 && r.ms < 4000 && r.notRun === 1 ? [] : [`${r.steps.length} step(s), ${r.ms} ms, notRun ${r.notRun}`]) },
    // ---- typing
    { id: 'type-search', desc: 'type into a field found by its label, then into one found by placeholder, press Enter: a GET', ...P('/form.html'),
        steps: [{ do: 'type', label: '商品ID', value: '123456' }, { do: 'type', label: '搜索', value: 'shirt' }, { do: 'press', key: 'Enter' }, { do: 'waitFor', text: 'search-done' }],
        expect: { ok: true, requests: ['GET /api/search?q=shirt'] },
        dom: async (t) => ((await t.eval('document.getElementById("pid").value')) === '123456' ? [] : ['the first field does not hold what was typed']) },
    { id: 'type-clear', desc: 'clear and type again; a textarea; a contenteditable', ...P('/form.html'),
        steps: [{ do: 'type', selector: '#kw', value: 'first' }, { do: 'type', selector: '#kw', value: 'second', clear: true }, { do: 'type', selector: '#note', value: '备注内容' }, { do: 'type', selector: '#ce', value: '可编辑', clear: true }],
        expect: { ok: true, requests: [] },
        dom: async (t) => { const v = await t.eval('[document.getElementById("kw").value, document.getElementById("note").value, document.getElementById("ce").textContent].join("|")'); return v === 'second|备注内容|可编辑' ? [] : [`fields hold ${v}`]; } },
    { id: 'type-empty-clear', desc: 'type with an empty value and clear: the field is emptied', ...P('/form.html'),
        steps: [{ do: 'type', selector: '#kw', value: 'something' }, { do: 'type', selector: '#kw', value: '', clear: true }], expect: { ok: true, requests: [] },
        dom: async (t) => ((await t.eval('document.getElementById("kw").value')) === '' ? [] : ['not emptied']) },
    { id: 'type-password', desc: 'a password field is refused; nothing typed', ...P('/form.html'),
        steps: [{ do: 'type', selector: '#pw', value: 'hunter2' }], expect: { ok: false, error: 'PASSWORD_FIELD', requests: [] },
        dom: async (t) => ((await t.eval('document.getElementById("pw").value')) === '' ? [] : ['the password field was typed into']) },
    // ---- the network
    { id: 'wait-idle', desc: 'waitIdle waits for a slow request (0.9 s) started by the click', ...P('/slow.html'), network: 'enable',
        steps: [{ do: 'click', text: '加载' }, { do: 'waitIdle', quietMs: 300 }, { do: 'exists', text: 'loaded', expect: true }], expect: { ok: true, requests: ['GET /api/slow'] },
        check: (r) => (r.steps[1].ms >= 700 ? [] : [`waitIdle took only ${r.steps[1].ms} ms`]) },
    { id: 'invalid-selector', desc: 'a selector the page rejects fails at once', ...P('/table.html'),
        steps: [{ do: 'click', selector: 'button:bogus', timeoutMs: 8000 }], expect: { ok: false, error: 'INVALID_SELECTOR', requests: [] },
        check: (r) => (r.steps[0].ms < 3000 ? [] : ['it waited for the timeout']) },
    // ---- with the interception the driver is made for
    { id: 'armed-row-action', desc: 'a Fetch interception that fails every non-GET (what capture --block-writes does) is on the tab: the click posts, the server never sees it', ...P('/table.html'), armed: true, network: 'assume',
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'waitIdle', quietMs: 300 }, { do: 'exists', text: 'off:1001', expect: false }],
        expect: { ok: true, requests: [] }, check: (r, ctx) => (ctx.intercepted.length === 1 && /POST .*\/api\/off/.test(ctx.intercepted[0]) ? [] : [`the interception saw ${JSON.stringify(ctx.intercepted)}`]) },
    { id: 'armed-modal-flow', desc: 'the whole delete flow (link, modal, confirm) under the interception: one intercepted POST, nothing at the server', ...P('/table.html'), armed: true, network: 'assume',
        steps: [{ do: 'click', text: '删除', row: { containing: '1001' } }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'waitIdle', quietMs: 300 }],
        expect: { ok: true, requests: [] }, check: (r, ctx) => (ctx.intercepted.length === 1 && /\/api\/delete/.test(ctx.intercepted[0]) ? [] : [`the interception saw ${JSON.stringify(ctx.intercepted)}`]) },
    // ---- markup copied from the shape of Ant Design 5 (modal root / mask / wrap, spaced two-character buttons, tab buttons, a custom select, checkbox cells)
    { id: 'antd-modal', desc: 'an Ant Design-shaped modal: the "删 除" button has a space between its two characters, the dialog is root > mask + wrap[role=dialog], its footer says "取 消" and "确 定"', ...P('/antd.html'),
        steps: [{ do: 'click', text: '删除', row: { containing: '5002' } }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'waitFor', text: 'antd-delete:5002' }],
        expect: { ok: true, requests: ['POST /api/antd-delete {"id":"5002"}'] } },
    { id: 'antd-modal-close-icon', desc: 'the close button of the modal has only an icon; cancel does not send', ...P('/antd.html'),
        steps: [{ do: 'click', text: '删除', row: { containing: '5001' } }, { do: 'click', text: '取消', within: { dialog: true } }, { do: 'exists', text: '删除确认', expect: false }], expect: { ok: true, requests: [] } },
    { id: 'antd-tabs', desc: 'antd tabs: the tab is a div.ant-tabs-tab around a div[role=tab] with the same text: one match', ...P('/antd.html'),
        steps: [{ do: 'click', text: '已下架' }, { do: 'waitFor', text: 'tab:t2' }], expect: { ok: true, requests: ['GET /api/tab?id=t2'] } },
    { id: 'antd-select', desc: 'an antd-shaped select: an invisible input layer over the selected item; open it, pick an option from the dropdown appended to the body', ...P('/antd.html'),
        steps: [{ do: 'click', selector: '.ant-select-selector' }, { do: 'click', text: '已上架' }, { do: 'waitFor', text: 'selected' }, { do: 'exists', text: '已上架', expect: true }], expect: { ok: true, requests: ['GET /api/select?v=%E5%B7%B2%E4%B8%8A%E6%9E%B6'] } },
    { id: 'antd-check', desc: 'antd checkbox cells (label > span.ant-checkbox > input + span.ant-checkbox-inner) in a table', ...P('/antd.html'),
        steps: [{ do: 'check', row: { containing: '5001' } }, { do: 'check', row: { containing: '5002' } }, { do: 'check', row: { containing: '5001' }, checked: false }], expect: { ok: true, requests: [] },
        dom: async (t) => { const v = await t.eval('[...document.querySelectorAll("tbody input")].map((i) => i.checked).join()'); return v === 'false,true' ? [] : [`checked: ${v}`]; } },
    { id: 'antd-survey', desc: 'a survey of the antd-shaped page: short labels and structure only; the modal is not open, so no dialog and the row ids never appear', ...P('/antd.html'),
        steps: [{ do: 'survey' }], expect: { ok: true, requests: [] },
        check: (r) => { const d = r.steps[0].detail; const text = JSON.stringify(d); return [...(/5001|5002/.test(text) ? ['a row id is in the survey'] : []), ...(d.dialogCount === 0 ? [] : [`dialogCount ${d.dialogCount}`]), ...(d.rows.length === 2 && d.rows.every((x) => x.checkboxes === 1) ? [] : [`rows ${JSON.stringify(d.rows)}`])]; } },
    // ---- a page that is not the one in front
    { id: 'hidden-row-action', desc: 'in a HIDDEN tab (another tab is in front): click 下架 in a row; afterwards the tab sees itself hidden again (the emulation is undone; the click itself gave the page focus: measured, it does so without the emulation too)', ...P('/table.html'), hidden: true,
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'waitFor', text: 'off:1001' }], expect: { ok: true, requests: ['POST /api/off {"id":"1001"}'] },
        check: (r) => (r.page.focusEmulation === true && r.cleanup === undefined ? [] : [`page ${JSON.stringify(r.page)}, cleanup ${JSON.stringify(r.cleanup)}`]),
        dom: async (t) => { const v = await t.eval('document.visibilityState + "/" + document.hasFocus()'); return v === 'hidden/true' ? [] : [`after the run the page says ${v}, expected hidden/true (hidden again; focused by the click itself)`]; } },
    { id: 'hidden-emulation-undone', desc: 'in a HIDDEN tab, a script with no input but the emulation forced on (focusEmulation: true): during the run the page believes it is visible and focused; afterwards it is hidden and unfocused again, exactly as before', ...P('/table.html'), hidden: true, focusEmulation: true,
        steps: [{ do: 'exists', text: '出售中', expect: true }], expect: { ok: true, requests: [] },
        check: (r) => (r.page.focusEmulation === true && r.page.visibility === 'hidden' && r.cleanup === undefined ? [] : [`page ${JSON.stringify(r.page)}, cleanup ${JSON.stringify(r.cleanup)}`]),
        dom: async (t) => { const v = await t.eval('document.visibilityState + "/" + document.hasFocus()'); return v === 'hidden/false' ? [] : [`after the run the page says ${v}, expected hidden/false`]; } },
    { id: 'hidden-check-bulk', desc: 'in a hidden tab: check rows and click the bulk button', ...P('/table.html'), hidden: true,
        steps: [{ do: 'check', row: { containing: '1001' } }, { do: 'click', text: '批量下架' }, { do: 'waitFor', text: 'bulk-off' }], expect: { ok: true, requests: ['POST /api/bulk-off {"ids":["1001"]}'] } },
    { id: 'hidden-hover-menu', desc: 'in a hidden tab: hover and click a menu item', ...P('/table.html'), hidden: true,
        steps: [{ do: 'hover', text: '更多' }, { do: 'click', text: '移入回收站' }, { do: 'waitFor', text: 'recycle:1003' }], expect: { ok: true, requests: ['POST /api/recycle {"id":"1003"}'] } },
    { id: 'hidden-type', desc: 'in a hidden tab: type and press Enter', ...P('/form.html'), hidden: true,
        steps: [{ do: 'type', label: '搜索', value: 'shirt' }, { do: 'press', key: 'Enter' }, { do: 'waitFor', text: 'search-done' }], expect: { ok: true, requests: ['GET /api/search?q=shirt'] } },
    { id: 'hidden-scroll', desc: 'in a hidden tab: scroll into view and click', ...P('/long.html'), hidden: true,
        steps: [{ do: 'click', text: '很远的按钮' }, { do: 'waitFor', text: 'far-clicked' }], expect: { ok: true, requests: ['POST /api/far {}'] } },
    { id: 'hidden-dialog', desc: 'in a hidden tab: a confirm() dialog', ...P('/dialog.html'), hidden: true,
        steps: [{ do: 'click', text: '删除', dialog: 'accept' }, { do: 'waitFor', text: 'confirmed' }], expect: { ok: true, requests: ['POST /api/confirmed {}'] } },
    { id: 'hidden-wait-idle', desc: 'in a hidden tab: waitIdle', ...P('/slow.html'), hidden: true, network: 'enable',
        steps: [{ do: 'click', text: '加载' }, { do: 'waitIdle', quietMs: 300 }, { do: 'exists', text: 'loaded', expect: true }], expect: { ok: true, requests: ['GET /api/slow'] } },
    { id: 'hidden-anim-modal', desc: 'in a hidden tab: a modal that fades in from a requestAnimationFrame (frames do not run in a hidden tab, the driver emulates focus)', ...P('/anim.html'), hidden: true,
        steps: [{ do: 'click', text: '打开' }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'waitFor', text: 'anim-ok' }], expect: { ok: true, requests: ['POST /api/anim-ok {}'] } },
    { id: 'background-tab', desc: 'a tab opened with Target.createTarget({ background: true }), as transport.mjs opens the tool\'s own tabs: hidden, and driven all the same', ...P('/table.html'), background: true,
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'hover', text: '更多' }, { do: 'click', text: '移入回收站' }, { do: 'waitFor', text: 'recycle:1003' }],
        expect: { ok: true, requests: ['POST /api/off {"id":"1001"}', 'POST /api/recycle {"id":"1003"}'] },
        check: (r) => (r.page.visibility === 'hidden' && r.page.focusEmulation === true ? [] : [`page ${JSON.stringify(r.page)}, ${r.ms} ms`]) },
    { id: 'hidden-timer', desc: 'in a HIDDEN tab: the page\'s 300 ms timer (a debounce) fires after about 300 ms while the focus is emulated', ...P('/timer.html'), hidden: true,
        steps: [{ do: 'click', text: '防抖提交' }, { do: 'waitFor', text: 'debounced', timeoutMs: 6000 }], expect: { ok: true, requests: ['POST /api/debounced {}'] },
        dom: async (t) => { const v = await t.eval('window.__latency'); return v < 900 ? [] : [`the 300 ms timer fired after ${v} ms`]; } },
    // ---- the measurements behind that: what a hidden tab does WITHOUT the emulation (focusEmulation: false). These are not defects of the driver.
    { id: 'hidden-no-emulation-timer', desc: 'MEASURE: in a hidden tab without emulation the page\'s timers are aligned to a one-second tick: a 300 ms timer fires somewhere between 300 ms and two seconds (measured 400 to 1100 ms, by phase)', ...P('/timer.html'), hidden: true, focusEmulation: false,
        steps: [{ do: 'click', text: '防抖提交', timeoutMs: 12000 }, { do: 'waitFor', text: 'debounced', timeoutMs: 6000 }], expect: { ok: true, requests: ['POST /api/debounced {}'] },
        dom: async (t) => { const v = await t.eval('window.__latency'); return v >= 300 && v <= 2500 ? [] : [`the 300 ms timer fired after ${v} ms (measured: 400 to 1100, it depends on where in Chrome's one-second tick the click fell)`]; } },
    { id: 'hidden-no-emulation-click', desc: 'MEASURE: in a hidden tab without emulation a click works but every pointer move takes about 5 s', ...P('/table.html'), hidden: true, focusEmulation: false,
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'waitFor', text: 'off:1001' }], expect: { ok: true, requests: ['POST /api/off {"id":"1001"}'] },
        check: (r) => (r.steps[0].ms >= 4000 && r.steps[0].ms < 9500 ? [] : [`the click took ${r.steps[0].ms} ms (measured: about 5000)`]) },
    { id: 'hidden-no-emulation-wheel', desc: 'MEASURE: in a hidden tab without emulation a wheel event is never answered: the step times out', ...P('/virtual.html'), hidden: true, focusEmulation: false,
        steps: [{ do: 'scroll', selector: '#vp', y: 300, timeoutMs: 3000 }], expect: { ok: false, error: 'CDP_TIMEOUT', requests: [] } },
    { id: 'hidden-no-emulation-anim', desc: 'MEASURE: in a hidden tab without emulation a modal that waits for an animation frame never shows: the driver reports it hidden', ...P('/anim.html'), hidden: true, focusEmulation: false,
        steps: [{ do: 'click', text: '打开', timeoutMs: 12000 }, { do: 'click', text: '确定', within: { dialog: true }, timeoutMs: 1500 }], expect: { ok: false, error: 'WITHIN_NOT_FOUND', requests: [] } },
    { id: 'hidden-no-emulation-type', desc: 'MEASURE: typing in a hidden tab without emulation works (keys and text are not gated on frames); does focus fire focusin?', ...P('/form.html'), hidden: true, focusEmulation: false,
        steps: [{ do: 'type', selector: '#kw', value: 'abc' }], expect: { ok: true, requests: [] },
        dom: async (t) => { const v = await t.eval('document.getElementById("kw").value + "|" + window.__focusEvents.join()'); return v.startsWith('abc|') ? [] : [`field/focus events: ${v}`]; } },

    // ---- the review round: what the page does at the instant of the press, the focus, a dialog that is still fading, what a label may say
    { id: 'race-decoy-mc', desc: 'a decoy button that covers the target on every other message-channel beat (sub-millisecond): 40 scripts of "click 下架" — the decoy is never pressed (before the guard 28 of 40 were)', ...P('/swap.html?beat=mc'), repeat: 40, focusEmulation: false,
        steps: [{ do: 'click', text: '下架', timeoutMs: 3000 }], expect: { never: ['POST /api/b'], outcomes: ['ok', 'MOVED', 'COVERED'] } },
    { id: 'race-decoy-raf', desc: 'the same decoy, swapped every animation frame (a press gets through only when the target is on top at the last look AND at the press: most runs end COVERED or MOVED at their 0.8 s; the decoy is never pressed)', ...P('/swap.html?beat=raf'), repeat: 30, focusEmulation: false,
        steps: [{ do: 'click', text: '下架', timeoutMs: 800 }], expect: { never: ['POST /api/b'], outcomes: ['ok', 'MOVED', 'COVERED'] } },
    { id: 'race-rows-mc', desc: 'a live table that swaps its two rows on every message-channel beat: 40 scripts of "click 下架 in the row of 1001" — the row of 1002 is never the one clicked', ...P('/shuffle.html?beat=mc'), repeat: 40, focusEmulation: false,
        steps: [{ do: 'click', text: '下架', row: { containing: '1001' }, timeoutMs: 3000 }], expect: { never: ['POST /api/off {"id":"1002"'], outcomes: ['ok', 'MOVED', 'COVERED', 'ROW_NOT_FOUND'] } },
    { id: 'type-focus-thief', desc: 'focusing 名称 makes the page move the focus to 备注 (setTimeout 0): the text goes to neither field — cancelled in the page, NOT_FOCUSED', ...P('/thief.html'),
        steps: [{ do: 'type', label: '名称', value: 'Canary12345' }], expect: { ok: false, error: 'NOT_FOCUSED', requests: [] },
        dom: async (t) => { const v = await t.eval('document.getElementById("n").value + "|" + document.getElementById("r").value'); return v === '|' ? [] : [`fields hold "${v}"`]; } },
    { id: 'type-focus-to-password', desc: 'focusing 搜索 makes the page focus a password field: the password field is never typed into', ...P('/thief.html'),
        steps: [{ do: 'type', label: '搜索', value: 'hello' }], expect: { ok: false, error: 'NOT_FOCUSED', requests: [] },
        dom: async (t) => { const v = await t.eval('document.getElementById("q").value + "|" + document.getElementById("pw").value'); return v === '|' ? [] : [`fields hold "${v}"`]; } },
    { id: 'closing-modal-second-confirm', desc: 'modal 1 fades out over 600 ms after its 确定 while modal 2 opens 100 ms later: click 确定 within dialog twice — m1 once, then m2 (not m1 twice)', ...P('/closing.html'),
        steps: [{ do: 'click', text: '打开' }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'click', text: '确定', within: { dialog: true } }],
        expect: { ok: true, requests: ['POST /api/m1 {}', 'POST /api/m2 {}'] } },
    { id: 'dialog-stacking-contexts', desc: 'two overlapping dialogs, the one on top has the LOWER z-index of its own (its parent makes a stacking context): within dialog means the one a click at its centre would reach (what a real browser alone can tell)', ...P('/stacking.html'),
        steps: [{ do: 'click', text: '确定', within: { dialog: true }, timeoutMs: 1500 }], expect: { ok: true, requests: ['POST /api/b1 {}'] } },
    { id: 'logout-label-variants', desc: 'log-out controls with words the first list did not know (安全退出, 退出系统, ⎋ Logout, Log off, 登出系统) are refused; a lone 退出 is not', ...P('/exitlinks.html'), focusEmulation: false,
        runs: [0, 1, 2, 3, 4, 5].map((i) => [{ do: 'click', selector: `#lo${i}`, timeoutMs: 800 }]),
        expect: { outcomes: ['ok', 'LOGOUT_CONTROL'], outcomeList: ['ok', 'LOGOUT_CONTROL', 'LOGOUT_CONTROL', 'LOGOUT_CONTROL', 'LOGOUT_CONTROL', 'LOGOUT_CONTROL'], requests: ['POST /aff/logout/0 {}'] } },
    { id: 'logout-control-child', desc: 'the icon INSIDE a log-out button, and the icon inside a log-out menu item, are refused (the click would reach the control around them)', ...P('/exitlinks.html'), focusEmulation: false,
        runs: [[{ do: 'click', selector: '#ic', timeoutMs: 800 }], [{ do: 'click', selector: '#ic2', timeoutMs: 800 }]],
        expect: { outcomeList: ['LOGOUT_CONTROL', 'LOGOUT_CONTROL'], requests: [] } },
    { id: 'base-target-blank', desc: '<base target="_blank"> and a plain same-origin link: refused BEFORE the click, no window, the page is never loaded', ...P('/basetarget.html'),
        steps: [{ do: 'click', text: '打开详情' }], expect: { ok: false, error: 'LINK_BLOCKED', requests: [] }, pagesLoaded: ['/basetarget.html'] },
    { id: 'disabled-variants', desc: 'controls the page marks disabled by a hashed class (Btn_disabled__2xYz), data-disabled and a camelCase class are refused; a class that only looks grey is clicked', ...P('/disabled.html'), focusEmulation: false,
        runs: [[{ do: 'click', text: '按钮哈希', timeoutMs: 500 }], [{ do: 'click', text: '按钮数据', timeoutMs: 500 }], [{ do: 'click', text: '按钮驼峰', timeoutMs: 500 }], [{ do: 'click', text: '按钮灰色' }]],
        expect: { outcomeList: ['DISABLED', 'DISABLED', 'DISABLED', 'ok'], requests: ['POST /api/ok {}'] } },
    { id: 'press-tab-enter-blind', desc: 'Tab lands on the first control of the page (删除全部): the Enter that follows is refused — KEY_TARGET — and that control never hears of it', ...P('/presskeys.html'),
        steps: [{ do: 'press', key: 'Tab' }, { do: 'press', key: 'Enter' }], expect: { ok: false, error: 'KEY_TARGET', requests: [] },
        check: (r) => (r.steps[0].detail.tag === 'body' && r.steps[1].detail.tag === 'button' ? [] : [`receivers ${JSON.stringify(r.steps.map((x) => x.detail.tag))}`]) },
    { id: 'press-enter-after-click', desc: 'a click leaves the modal\'s 确定 focused (autofocus): an Enter that names nothing is refused, nothing is confirmed', ...P('/presskeys.html'),
        steps: [{ do: 'click', text: '删除', timeoutMs: 3000 }, { do: 'press', key: 'Enter' }], expect: { ok: false, error: 'KEY_TARGET', requests: ['POST /api/del {}'] } },
    { id: 'press-enter-named', desc: '…and an Enter that names it goes there: the focused 确定 of the dialog is activated by the keyboard, once', ...P('/presskeys.html'),
        steps: [{ do: 'click', text: '删除', timeoutMs: 3000 }, { do: 'press', key: 'Enter', text: '确定', within: { dialog: true } }, { do: 'waitFor', text: 'idle', timeoutMs: 1500 }], expect: { ok: true, requests: ['POST /api/del {}', 'POST /api/ok {}'] },
        check: (r) => (r.steps[1].detail.tag === 'button' && r.steps[1].detail.label === '确定' ? [] : [`receiver ${JSON.stringify(r.steps[1].detail)}`]) },
    { id: 'row-whole-number-absent', desc: 'rows 99 and 1234 only, the script means product 123: the row of 1234 is not the row of 123', ...P('/ids.html?rows=99,1234'),
        steps: [{ do: 'click', text: '下架', row: { containing: '123' }, timeoutMs: 800 }], expect: { ok: false, error: 'ROW_NOT_FOUND', requests: [] } },
    { id: 'row-whole-number-both', desc: 'rows 123 and 1234: 123 is the one row that holds it as a number', ...P('/ids.html?rows=123,1234'),
        steps: [{ do: 'click', text: '下架', row: { containing: '123' } }, { do: 'waitFor', text: 'idle' }], expect: { ok: true, requests: ['POST /api/off {"id":"123"}'] } },
    { id: 'row-whole-number-price', desc: 'only a row whose price is ¥1123.50: 123 is not in it', ...P('/ids.html?rows=p1123.50'),
        steps: [{ do: 'click', text: '下架', row: { containing: '123' }, timeoutMs: 800 }], expect: { ok: false, error: 'ROW_NOT_FOUND', requests: [] } },
    { id: 'waitidle-blind', desc: 'network "assume" while nobody enabled the Network domain: waitIdle is NETWORK_BLIND (before: idle:true of a page with a 3 s request in flight)', ...P('/blind.html'), network: 'assume',
        steps: [{ do: 'click', text: '加载' }, { do: 'waitIdle', quietMs: 300 }], expect: { ok: false, error: 'NETWORK_BLIND', requests: ['GET /api/slow3'] } },
    { id: 'waitidle-assume-enabled', desc: 'network "assume" with the domain on (as capture has it): the probe is reported, waitIdle waits for the 3 s request', ...P('/blind.html'), armed: true, network: 'assume',
        steps: [{ do: 'click', text: '加载' }, { do: 'waitIdle', quietMs: 300 }, { do: 'exists', text: 'loaded', expect: true }], expect: { ok: true, requests: ['GET /api/slow3'] },
        check: (r) => (r.steps[1].ms >= 2500 ? [] : [`waitIdle took only ${r.steps[1].ms} ms`]) },
    { id: 'waitidle-csp-page', desc: 'a page whose Content-Security-Policy (connect-src \'self\') blocks a data: fetch, with the Network domain on as capture has it: the probe is still reported (the same-origin fetch that is only answered from the cache), so waitIdle is not called blind', ...P('/csp.html'), armed: true, network: 'assume',
        steps: [{ do: 'click', text: '加载' }, { do: 'waitIdle', quietMs: 300 }, { do: 'exists', text: 'loaded', expect: true }], expect: { ok: true, requests: ['GET /api/slow3'] },
        check: (r) => (r.steps[1].ms >= 2500 ? [] : [`waitIdle took only ${r.steps[1].ms} ms`]) },
    { id: 'waitidle-unread-body', desc: 'a fetch whose body the page never reads has no loadingFinished: waitIdle gives up on it two seconds after its response (before: NOT_IDLE)', ...P('/blind.html?read=0'), network: 'enable',
        steps: [{ do: 'click', text: '加载' }, { do: 'waitIdle', quietMs: 300, timeoutMs: 15000 }], expect: { ok: true, requests: ['GET /api/slow3'] } },
    { id: 'page-events-survive', desc: 'the caller listens to Page.frameNavigated (Page enabled by itself): after a run that enabled Page too, a navigation still reaches the caller (before: the run\'s Page.disable killed it)', ...P('/focusevents.html'), network: 'assume',
        pre: async (t, ctx) => { ctx.frameNavigated = 0; t.conn.on('Page.frameNavigated', () => { ctx.frameNavigated += 1; }); await t.conn.send('Page.enable', {}); },
        steps: [{ do: 'exists', text: '去', expect: true }], expect: { ok: true, requests: [] },
        post: async (t, ctx) => { const before = ctx.frameNavigated; await t.eval('document.getElementById("lk").click()'); await sleep(800); return ctx.frameNavigated > before ? [] : [`no Page.frameNavigated after the run (${before} -> ${ctx.frameNavigated})`]; } },
    { id: 'output-canaries', desc: 'a page with a shop switcher, product links, a brand, a short title, class names: a survey and clicks say none of it (only chrome words, and how long the rest is) — in the result or in the log lines', ...P('/canaries.html'),
        steps: [{ do: 'survey', max: 300 }, { do: 'survey', scope: { row: { containing: '8001' } } }, { do: 'hover', selector: '#shopsw' }, { do: 'click', selector: '#p1' }, { do: 'click', selector: '#p4' }, { do: 'click', selector: '#sb' }, { do: 'click', selector: '#lk' }],
        expect: { ok: true, requests: [] },
        check: (r, ctx) => { const text = JSON.stringify(r) + ctx.logs.join('\n'); const leaks = ['小明的旗舰店', '夏季新款连衣裙', 'Nike', 'iPhone15', 'BtnCanZq03', 'TabCanZq26', 'MenuCanZq27', 'ClassCanaryZq15', 'AriaCanZq05', 'PhCanZq07', '张三'].filter((c) => text.includes(c)); return leaks.length ? [`leaked: ${leaks.join(', ')}`] : (r.steps[0].detail.elements.some((x) => x.label === '下架') ? [] : ['the chrome word 下架 is not in the survey']); } },
    { id: 'output-canaries-reveal', desc: 'the same page surveyed with reveal: true: the result holds the page\'s words (marked revealed), the log lines still none', ...P('/canaries.html'),
        steps: [{ do: 'survey', max: 300, reveal: true }], expect: { ok: true, requests: [] },
        check: (r, ctx) => { const text = JSON.stringify(r); const inLog = ['小明的旗舰店', '夏季新款连衣裙', 'Nike', 'BtnCanZq03'].filter((c) => ctx.logs.join('\n').includes(c)); return [...(r.steps[0].detail.revealed === true && text.includes('小明的旗舰店') && text.includes('BtnCanZq03') ? [] : ['the revealed survey does not hold the page words']), ...(inLog.length ? [`in the log: ${inLog.join(', ')}`] : [])]; } },
    { id: 'nav-spa-aff-logout', desc: 'the page pushes the state /aff/logout/ (not in LOGOUT_PAGES): the run stops as on a logout page', ...P('/spa-logout.html'),
        steps: [{ do: 'click', text: '去别处' }, { do: 'waitFor', text: '不会出现', timeoutMs: 3000 }], expect: { ok: false, stopReason: 'logout-page', requests: [] } },
];

// ---------------------------------------------------------------------------------------------------------------- running a case
/** What a run came to in one word: ok, the error of its first failed step, or why it stopped. */
const outcomeOf = (r) => (r.ok ? 'ok' : (r.steps.find((x) => !x.ok)?.detail?.error ?? r.stopReason ?? 'failed'));

async function runCase(def, { chrome, server }) {
    server.reset();
    const rec = { id: def.id, error: null, problems: [], load: Number(os.loadavg()[0].toFixed(1)), logs: [] };
    const tabs = [];
    let intercepted = [];
    try {
        const url = `${server.origin}${def.page}`;
        const t = await openTab(chrome, url, { background: def.background === true });
        tabs.push(t);
        rec.probe = await t.eval('({ vis: document.visibilityState, focus: document.hasFocus() })');
        if (def.hidden) {
            const front = await openTab(chrome, 'about:blank');
            tabs.push(front);
            await sleep(500);
            rec.probeHidden = await t.eval('({ vis: document.visibilityState, focus: document.hasFocus() })');
        }
        if (def.armed) {
            // what `dy capture --block-writes` does after arming, in miniature: Network on with capture's settings, then Fetch failing every non-GET
            await t.conn.send('Network.enable', { maxPostDataSize: 65536 });
            t.conn.on('Fetch.requestPaused', (p) => {
                const rq = p.request ?? {};
                if (['GET', 'HEAD', 'OPTIONS'].includes(rq.method)) t.conn.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
                else { intercepted.push(`${rq.method} ${new URL(rq.url).pathname}`); t.conn.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
            });
            await t.conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'XHR', requestStage: 'Request' }, { urlPattern: '*', resourceType: 'Fetch', requestStage: 'Request' }] });
        }
        const ctx = {};
        if (def.pre) await def.pre(t, ctx);
        const t0 = Date.now();
        const abort = new AbortController();
        const abortTimer = def.abortAfterMs ? setTimeout(() => abort.abort(), def.abortAfterMs * SLOW) : null;
        const once = (steps) => runSteps({
            tab: tabFromConnection(t.conn), steps, network: def.network ?? 'enable', focusEmulation: def.focusEmulation ?? 'auto', signal: abort.signal,
            sleep: (ms) => sleep(ms), log: (l) => rec.logs.push(l),
            limits: SLOW > 1 ? { stepTimeoutMs: 10_000 * SLOW, assertTimeoutMs: 3_000 * SLOW, setupCallMs: 10_000 * SLOW, minCallMs: 1_500 * SLOW } : {},
        });
        // a case is one script, or several scripts one after the other in the same tab (`runs`), or one script over and over (`repeat`: a race is a matter of odds)
        const scripts = def.runs ?? (def.repeat ? Array.from({ length: def.repeat }, () => def.steps) : null);
        if (scripts) {
            rec.runs = [];
            for (const steps of scripts) rec.runs.push(await once(steps));
            rec.result = rec.runs.at(-1);
        } else rec.result = await once(def.steps);
        rec.wallMs = Date.now() - t0;
        if (abortTimer) clearTimeout(abortTimer);
        await sleep(400);
        rec.requests = server.requests();
        rec.pages = server.pages();
        rec.intercepted = intercepted;
        if (def.dom) rec.problems.push(...await def.dom(t).catch((e) => [`dom check threw: ${e.message}`]));
        if (def.post) rec.problems.push(...await def.post(t, ctx).catch((e) => [`post check threw: ${e.message}`]));
        rec.after = await t.eval('({ href: location.pathname, vis: document.visibilityState })').catch(() => null);
    } catch (err) {
        rec.error = String(err?.stack ?? err).split('\n').slice(0, 3).join(' | ');
    } finally {
        for (const t of tabs) { try { t.conn.close(); } catch { /* ignore */ } }
        await closeAllTabs(chrome);
        await sleep(200);
    }
    return rec;
}

const describeDriver = (rec) => {
    const r = rec.result;
    if (rec.error) return 'ERROR';
    if (rec.runs) {
        const tally = {};
        for (const x of rec.runs) { const k = outcomeOf(x); tally[k] = (tally[k] ?? 0) + 1; }
        return `${rec.runs.length} runs: ${Object.entries(tally).map(([k, n]) => `${k} ${n}`).join(', ')}`;
    }
    const failed = r.steps.find((s) => !s.ok);
    return r.ok ? `ok ${r.steps.length} step(s), ${r.ms} ms` : `${r.stopReason}${failed ? ` ${failed.detail.error ?? ''}` : ''}`;
};

/**
 * Pair what the server got with what was expected, one to one (a request is matched by equality or as a prefix — a body is matched as a prefix): { missing, extra }.
 * One expected request is used up by ONE seen request: expecting the same request twice is not satisfied by seeing it once plus something else.
 */
export function pairRequests(want, got) {
    const left = [...got];
    const missing = [];
    for (const w of want) {
        const at = left.findIndex((g) => g === w || g.startsWith(w));
        if (at < 0) missing.push(w); else left.splice(at, 1);
    }
    return { missing, extra: left };
}

/** Compare a run with what the case expects; returns the list of differences (empty: as expected). */
export function differences(def, rec) {
    if (rec.error) return [`error: ${rec.error}`];
    const out = [];
    const e = def.expect;
    const r = rec.result;
    if (rec.runs) {
        // several scripts: what each came to (outcomeList, in order), what every one may come to (outcomes)
        const got = rec.runs.map(outcomeOf);
        if (e.outcomeList && JSON.stringify(got) !== JSON.stringify(e.outcomeList)) out.push(`the runs came to ${JSON.stringify(got)}, expected ${JSON.stringify(e.outcomeList)}`);
        if (e.outcomes) { const odd = [...new Set(got.filter((o) => !e.outcomes.includes(o)))]; if (odd.length) out.push(`a run came to ${odd.join(', ')} (allowed: ${e.outcomes.join(', ')})`); }
    } else {
        if (r.ok !== e.ok) out.push(`ok ${r.ok}, expected ${e.ok}${r.ok ? '' : ` (${r.stopReason}: ${r.steps.at(-1)?.detail?.error ?? r.error ?? ''} ${r.steps.at(-1)?.detail?.message ?? ''})`}`);
        const failed = r.steps.find((s) => !s.ok);
        if (e.error && failed?.detail?.error !== e.error) out.push(`error ${failed?.detail?.error}, expected ${e.error}${failed ? ` (${failed.detail.message})` : ''}`);
        if (e.stopReason && r.stopReason !== e.stopReason) out.push(`stopReason ${r.stopReason}, expected ${e.stopReason}`);
    }
    const got = rec.requests ?? [];
    if (e.requests) {
        const { missing, extra } = pairRequests(e.requests, got);
        if (missing.length || extra.length) out.push(`the server received ${JSON.stringify(got)}, expected ${JSON.stringify(e.requests)}`);
    }
    for (const never of e.never ?? []) { const hit = got.filter((g) => g.startsWith(never)); if (hit.length) out.push(`the server received ${hit.length} x ${never} (must never)`); }
    if (def.pagesLoaded && JSON.stringify(rec.pages) !== JSON.stringify(def.pagesLoaded)) out.push(`pages loaded ${JSON.stringify(rec.pages)}, expected ${JSON.stringify(def.pagesLoaded)}`);
    if (def.check) {
        try { out.push(...def.check(r, { intercepted: rec.intercepted ?? [], logs: rec.logs ?? [], runs: rec.runs })); } catch (err) { out.push(`the check threw (${String(err?.message ?? err).slice(0, 80)}): the result had no ${err instanceof TypeError ? 'such field' : 'expected shape'}`); }
    }
    out.push(...rec.problems);
    return out;
}

// ---------------------------------------------------------------------------------------------------------------- the command
const USAGE = `node tools/driver-e2e.mjs --list
node tools/driver-e2e.mjs [--case id[,id…]] [--json <file>] [--chrome <path>] [--slow 2]
Runs the cases against a throwaway headless Chrome of its own (never the operator's Chrome-Debug on ${DEBUG_PORT}).`;

export async function main(argv, deps = {}) {
    const out = deps.out ?? ((s) => process.stdout.write(s));
    const err = deps.err ?? ((s) => process.stderr.write(s));
    const opts = { cases: [] };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        const next = () => argv[i += 1];
        if (a === '--list') opts.list = true;
        else if (a === '--case') opts.cases.push(...String(next()).split(',').filter(Boolean));
        else if (a === '--json') opts.json = next();
        else if (a === '--chrome') opts.chrome = next();
        else if (a === '--slow') opts.slow = Number(next());
        else if (a === '--help' || a === '-h') { out(`${USAGE}\n`); return 0; }
        else { err(`unknown argument ${a}\n${USAGE}\n`); return 2; }
    }
    if (opts.list) {
        for (const c of CASES) out(`${c.id.padEnd(24)} ${c.hidden ? '[hidden tab] ' : ''}${c.armed ? '[interception] ' : ''}${c.desc}\n`);
        return 0;
    }
    if (/:9222\b/.test(process.env.DY_CDP_ENDPOINT ?? '')) { err(`refusing to run with DY_CDP_ENDPOINT pointing at ${DEBUG_PORT}: this tool starts its own browser\n`); return 2; }
    if (opts.slow !== undefined) {
        if (!(opts.slow >= 1)) { err('--slow must be a number of at least 1\n'); return 2; }
        SLOW = opts.slow;
    }
    const unknown = opts.cases.filter((id) => !CASES.some((c) => c.id === id));
    if (unknown.length) { err(`unknown case(s): ${unknown.join(', ')} (see --list)\n`); return 2; }
    const chosen = CASES.filter((c) => opts.cases.length === 0 || opts.cases.includes(c.id));

    const server = await (deps.startServer ?? startServer)();
    const onSignal = deps.onSignal ?? ((fn) => { for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, fn); return () => { for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeListener(sig, fn); }; });
    const unregister = onSignal(signalCleanup({ servers: [server], exit: deps.exit }));
    let chrome = null;
    let cleanup = null;
    const rows = [];
    try {
        chrome = await (deps.launch ?? launchChrome)({ chrome: opts.chrome ?? findChrome() });
        assertNotDebugPort(chrome.port);
        out(`# Chrome ${chrome.version} (pid ${chrome.pid}, profile ${chrome.profile}), port ${chrome.port}, pages from ${server.origin} (and ${server.origin2})${SLOW > 1 ? `, --slow ${SLOW}` : ''}\n`);
        const load = os.loadavg();
        out(`# machine: ${CORES} cores, load average ${load.map((x) => x.toFixed(1)).join(' / ')}${load[0] > BUSY_LOAD ? ` — BUSY: a covered tab is a background-priority renderer and answers late on a busy machine (measured: ~80 ms per click at load 6, 0.5 to 5 s at load 20 to 70, and sometimes no answer within 5 s); a hidden-tab case that fails while the load is above ${BUSY_LOAD} is run once more and said so; --slow 3 gives every wait more room` : ''}\n`);
        out(`${'case'.padEnd(24)} ${'verdict'.padEnd(11)} ${'visible'.padEnd(9)} ${'server saw'.padEnd(46)} driver\n`);
        for (const def of chosen) {
            let rec = await runCase(def, { chrome, server });
            let diff = differences(def, rec);
            // A covered tab on a busy machine is the one thing whose speed is not the driver's: run it once more, and say that it was needed.
            let firstTry = null;
            if (diff.length && (def.hidden || def.background) && rec.load > BUSY_LOAD) {
                firstTry = { diff, load: rec.load, driver: describeDriver(rec) };
                rec = await runCase(def, { chrome, server });
                diff = differences(def, rec);
            }
            const r = rec.result;
            const driver = describeDriver(rec);
            const vis = def.hidden ? `hidden→${rec.probeHidden?.vis ?? '?'}` : def.background ? (r?.page?.visibility ?? '?') : rec.probe?.vis ?? '?';
            rows.push({
                id: def.id, verdict: diff.length ? 'UNEXPECTED' : firstTry ? 'as expected (second try)' : 'as expected', diff, load: rec.load, page: r?.page, probe: rec.probe, probeHidden: rec.probeHidden, requests: rec.requests,
                intercepted: rec.intercepted, driver, wallMs: rec.wallMs, steps: r?.steps.map((s) => ({ do: s.do, ok: s.ok, ms: s.ms, error: s.detail?.error })), firstTry,
            });
            const saw = (rec.requests ?? []).map((q) => q.slice(0, 44)).join('; ') || '-';
            const pad = ' '.repeat(26);
            const notes = [
                ...(firstTry ? [`first try failed at load ${firstTry.load} (${firstTry.driver}): ${firstTry.diff.join(' | ').slice(0, 200)}`] : []),
                ...diff,
                ...(diff.length && rec.load > BUSY_LOAD ? [`(the machine load was ${rec.load} on ${CORES} cores)`] : []),
            ];
            out(`${def.id.padEnd(24)} ${(diff.length ? 'UNEXPECTED' : firstTry ? 'ok (2nd try)' : 'ok').padEnd(11)} ${vis.padEnd(9)} ${saw.padEnd(46).slice(0, 46)} ${driver}${notes.length ? `\n${pad}${notes.join(`\n${pad}`)}` : ''}\n`);
        }
    } finally {
        unregister();
        server.close();
        if (chrome) {
            cleanup = await chrome.kill();
            out(`# cleanup: the browser was killed${cleanup.removed ? ', its profile removed' : `; the profile ${chrome.profile} could NOT be removed (remove it by hand)`}; ${cleanup.left.length ? `processes still mentioning the profile: ${cleanup.left.join(', ')}` : 'no process of this tool\'s browser is left (checked with ps)'}\n`);
        }
    }
    const bad = rows.filter((r) => r.diff.length > 0);
    const retried = rows.filter((r) => r.firstTry && r.diff.length === 0);
    out(`\n${rows.length - bad.length}/${rows.length} cases as expected${retried.length ? ` (${retried.length} only on a second try, on a busy machine: ${retried.map((r) => r.id).join(', ')})` : ''}${bad.length ? `; UNEXPECTED: ${bad.map((r) => r.id).join(', ')}` : ''}\n`);
    if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify({ chrome: chrome?.version, cleanup, rows }, null, 2)}\n`);
    return bad.length || (cleanup && (!cleanup.removed || cleanup.left.length)) ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}

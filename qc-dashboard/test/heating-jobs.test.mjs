import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('public dashboard has no heating creation UI or stale job polling', () => {
  const app = read('public/app.js');
  const html = read('public/index.html');
  const css = read('public/styles.css');
  for (const forbidden of ['create-heat', 'heating-form', 'execute-form', 'loadHeatingJobs', 'previewJob']) {
    assert.equal(app.includes(forbidden), false, `app.js still contains ${forbidden}`);
    assert.equal(html.includes(forbidden), false, `index.html still contains ${forbidden}`);
  }
  for (const forbidden of ['.create-layout', '.heat-form', '.jobs-list', '#execute-form']) {
    assert.equal(css.includes(forbidden), false, `styles.css still contains ${forbidden}`);
  }
  assert.match(app, /renderPlanStatus\(data\.plans/);
  assert.match(html, /data-tab="plans"/);
});

test('server and collector expose no heating creation or worker path', () => {
  const server = read('server.mjs');
  const collector = read('collector.mjs');
  for (const forbidden of ['createHeatingJobStore', 'createPreview', 'createExecute', 'heatingJobs']) {
    assert.equal(server.includes(forbidden), false, `server.mjs still contains ${forbidden}`);
  }
  for (const forbidden of ['createHeatingWorker', 'heatingWorker', 'processJobs', 'REMOTE_BASE']) {
    assert.equal(collector.includes(forbidden), false, `collector.mjs still contains ${forbidden}`);
  }
  assert.match(server, /pathname === '\/api\/live'/);
  assert.match(collector, /'heating-list'/);
});

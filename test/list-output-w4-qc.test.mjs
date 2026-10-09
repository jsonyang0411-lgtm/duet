import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as aiRepairTasks from '../src/commands/qianchuan/ai-repair-tasks.mjs';
import * as auditSuggestions from '../src/commands/qianchuan/audit-suggestions.mjs';
import * as preAuditTasks from '../src/commands/qianchuan/pre-audit-tasks.mjs';
import { NOW, fakeTransport } from './qianchuan-report-helpers.mjs';

// --fields and --format ndjson on the 千川 list commands that came with w4-qc, after the contract of the list output was written (test/list-output-contract.test.mjs):
//   audit-suggestions    takes them, and they work: its projection is readList's `project`, so the lines written as the pages are read are the records the JSON output holds;
//   ai-repair-tasks, pre-audit-tasks   keep their rows under `tasks`, where the list output does not look: they do not take the options (an unknown option, a usage error) and say so.
// The platform is a stand-in in the shapes those commands' tests use; every id, text and figure is made up.

const A = '1000000000000000001';
const MAT = '1000000000000000071';
const PROD = '1000000000000000081';
const COMMANDS = { qianchuan: { 'audit-suggestions': auditSuggestions, 'ai-repair-tasks': aiRepairTasks, 'pre-audit-tasks': preAuditTasks } };

/** A stand-in for stdout that behaves like a Writable: it keeps the text (and tells `onText`), and calls the write callback a moment later — a --format ndjson run waits for it. */
const healthy = (sink, onText = null) => ({ write: (text, callback) => { sink.push(text); onText?.(text); if (callback) setImmediate(callback, null); return true; } });

async function run(name, argv, fake, events = []) {
    const out = [];
    const err = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: healthy(out, (s) => events.push(['write', s])), stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, now: () => NOW,
    });
    const lines = () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return {
        code, out: out.join(''), err: err.join(''), events, json: () => JSON.parse(out.join('')),
        lines, rows: () => lines().filter((l) => !('_summary' in l)), summary: () => lines().at(-1)._summary,
    };
}

// ---- audit-suggestions ---------------------------------------------------------------------------------------------------------

const reason = (over = {}) => ({
    baseReasonDetail: { violationReason: '测试拒审理由', violationDetail: { text: '测试违规详情', images: ['https://example.invalid/evidence.png'] }, modifySuggestions: '测试修改建议', sourceObjectId: MAT },
    auditRecordEffectiveLevel: 2, auditCode: '9901', ...over,
});
const record = (n) => ({
    type: 21, auditPlatform: 2, reasonDetails: [reason()],
    auditContent: { content: `测试内容${n}`, videoMaterial: { videoId: 'v0200fake', coverImage: { webUrl: 'https://example.invalid/cover.png' }, awemeItemId: '7000000000000000001' } },
    legoMId: MAT, relatedVideoMid: '1000000000000000072', showAnchorId: '9200000000000000001', productId: PROD, auditId: `72000000000000000${String(n).padStart(2, '0')}`,
    repairInfo: { taskId: '7100000000000000001', repairStatus: 1, repairVideoId: 'v0200fixed' },
});
/** 12 records, paged as asked (the drawer's own sizes: 10 → two pages). `events` is the run's log of what happened in order. */
function drawer(events = [], total = 12) {
    const all = Array.from({ length: total }, (_, i) => record(i + 1));
    return fakeTransport((req) => {
        const { Page, PageSize } = JSON.parse(req.body).PageParams;
        events.push(['request', Page]);
        return {
            status_code: 0, message: 'success',
            data: { auditRecords: { [A]: { baseAuditRecords: all.slice((Page - 1) * PageSize, Page * PageSize), totalRepairableTasks: 1, paginations: { totalNum: String(total), page: Page }, allRepairableTaskIDs: ['7100000000000000001'] } } },
        };
    });
}

test('audit-suggestions --format ndjson: the lines are the projected records of the JSON output, one page after the other; the summary holds the rest of the result, without rows', async () => {
    const events = [];
    const r = await run('audit-suggestions', ['--id', A, '--format', 'ndjson'], drawer(events), events);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '', 'nothing on stderr: the rows written are the rows the result holds');
    assert.deepEqual(events.map((e) => e[0]).join(' '), 'request write request write write', 'a page, its rows, the next page, its rows, the summary');
    const json = (await run('audit-suggestions', ['--id', A], drawer())).json();
    assert.equal(json.rows.length, 12);
    assert.deepEqual(r.rows(), json.rows, 'the lines are the records the JSON output holds: projected (typeWords, reasons …), not the platform\'s');
    assert.ok(r.rows().every((x) => 'typeWords' in x && !('reasonDetails' in x)));
    const summary = r.summary();
    assert.equal('rows' in summary, false);
    assert.deepEqual([summary.planId, summary.scene, summary.total, summary.returned, summary.complete, summary.pages], [A, 'plan', 12, 12, true, 2]);
    assert.deepEqual(Object.keys(summary), Object.keys(json).filter((k) => k !== 'rows'), 'the summary is the result without its rows, in its order');
    assert.equal('streamedRowsNotInResult' in summary, false);
});

test('audit-suggestions --raw --format ndjson: the lines are the platform\'s records as sent', async () => {
    const r = await run('audit-suggestions', ['--id', A, '--raw', '--format', 'ndjson'], drawer());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.rows().length, 12);
    assert.ok(r.rows().every((x) => 'reasonDetails' in x && !('typeWords' in x)));
    assert.deepEqual(r.rows(), (await run('audit-suggestions', ['--id', A, '--raw'], drawer())).json().rows);
    assert.equal(r.err, '');
});

test('audit-suggestions --fields: the columns asked for, in both outputs (the JSON result says which)', async () => {
    const fields = 'auditId,typeWords,priority,reasons.0.reason,material.id,nothing';
    const nd = await run('audit-suggestions', ['--id', A, '--format', 'ndjson', '--fields', fields], drawer());
    assert.equal(nd.code, 0, nd.err);
    assert.deepEqual(Object.keys(nd.rows()[0]), ['auditId', 'typeWords', 'priority', 'reasons.0.reason', 'material.id', 'nothing']);
    assert.deepEqual(nd.rows()[0], { auditId: '7200000000000000001', typeWords: '视频', priority: true, 'reasons.0.reason': '测试拒审理由', 'material.id': MAT, nothing: null });
    assert.deepEqual(nd.summary().fields, fields.split(','));
    const js = await run('audit-suggestions', ['--id', A, '--fields', fields], drawer());
    assert.equal(js.code, 0, js.err);
    assert.deepEqual(js.json().rows, nd.rows(), 'the same columns in the JSON output');
    assert.deepEqual(Object.keys(js.json()).slice(0, 3), ['site', 'command', 'fields']);
});

test('audit-suggestions --limit with --format ndjson stops at the limit: the lines are the first rows, the summary says the read is not complete', async () => {
    const fake = drawer();
    const r = await run('audit-suggestions', ['--id', A, '--limit', '3', '--format', 'ndjson'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1, 'one page is enough for three rows');
    assert.deepEqual(r.rows().map((x) => x.auditId), ['7200000000000000001', '7200000000000000002', '7200000000000000003']);
    assert.deepEqual([r.summary().returned, r.summary().complete], [3, false]);
});

test('audit-suggestions: a record the command cannot read is the SCHEMA_MISMATCH it was; with --format ndjson the lines before it stay and the last line says the run failed', async () => {
    const all = [record(1), record(2), { ...record(3), reasonDetails: 'not a list' }];
    const fake = fakeTransport(() => ({
        status_code: 0, message: 'success',
        data: { auditRecords: { [A]: { baseAuditRecords: all, totalRepairableTasks: 1, paginations: { totalNum: '3', page: 1 }, allRepairableTaskIDs: [] } } },
    }));
    const json = await run('audit-suggestions', ['--id', A], fake);
    assert.equal(json.code, 1);
    assert.match(json.err, /SCHEMA_MISMATCH/);
    assert.equal(json.out, '');
    const nd = await run('audit-suggestions', ['--id', A, '--format', 'ndjson'], fake);
    assert.equal(nd.code, 1);
    assert.match(nd.err, /SCHEMA_MISMATCH/);
    assert.equal(nd.rows().length, 0, 'the page is checked as a whole before any of its rows is written');
    assert.deepEqual([nd.summary().complete, nd.summary().error.code, nd.summary().error.exitCode], [false, 'SCHEMA_MISMATCH', 1]);
});

test('audit-suggestions: the help words --fields and --format like every command that takes them', () => {
    assert.match(auditSuggestions.help, /^ {2}--fields <a,b\.c> /m);
    assert.match(auditSuggestions.help, /^ {2}--format <f> /m);
    assert.match(auditSuggestions.help, /ndjson/);
    assert.ok(auditSuggestions.options.fields && auditSuggestions.options.format);
});

// ---- ai-repair-tasks and pre-audit-tasks: the tasks are not under `rows`, so the options are not offered -----------------------------

test('ai-repair-tasks and pre-audit-tasks do not take --fields or --format: an unknown option, a usage error before anything is opened — and say why in their help', async () => {
    for (const [name, mod] of [['ai-repair-tasks', aiRepairTasks], ['pre-audit-tasks', preAuditTasks]]) {
        for (const extra of [['--fields', 'taskId'], ['--format', 'ndjson'], ['--format', 'json']]) {
            const fake = fakeTransport(() => ({ status_code: 999, message: 'must not be asked' }));
            const r = await run(name, extra, fake);
            assert.equal(r.code, 2, `${name} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, new RegExp(`unknown option ${extra[0]}`));
            assert.equal(r.out, '');
            assert.deepEqual([fake.state.made, fake.sent.length], [0, 0], `${name}: nothing opened, nothing sent`);
        }
        for (const option of ['page-size', 'limit', 'max-pages', 'raw']) assert.ok(Object.hasOwn(mod.options, option), `${name} still takes --${option}`);
        assert.equal(Object.hasOwn(mod.options, 'fields') || Object.hasOwn(mod.options, 'format'), false);
        assert.match(mod.help, /--fields and --format ndjson, which the other list commands take, are not offered here: this command keeps its tasks under "tasks", where their list output looks for "rows"\./);
        assert.doesNotMatch(mod.help, /^ {2}--(?:fields|format) /m, 'and the help does not offer them as options');
    }
});

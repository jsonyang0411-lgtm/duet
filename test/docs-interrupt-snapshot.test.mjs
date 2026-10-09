import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The write base's interrupt snapshot (src/write-plan.mjs; VALIDATION section 25) was reviewed twice, and both reviewers found documents that still called it "not wired" or
// "to be merged" after the code said otherwise (REG-05), and a statement about its bound that the code did not bear out (REG-06). These checks read the documents only: nothing
// here is a platform value or a platform request. A document that describes an older state on purpose (a commit message, a review finding) quotes it in other words than these.
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DOCS = ['README.md', 'CLAUDE.md', ...fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

/** The text of `file` from the heading line that starts with `heading` to the next heading of the same level (or the end). */
function section(file, heading, level = '## ') {
    const text = read(file);
    const start = text.indexOf(`\n${heading}`);
    assert.ok(start >= 0, `${file} has the heading "${heading}"`);
    const next = text.indexOf(`\n${level}`, start + 1);
    return text.slice(start + 1, next < 0 ? text.length : next);
}

test('REG-05: no document calls the write base\'s interrupt snapshot pending, unwired, unmerged or still to be wired — it is in main, and the documents say so', () => {
    // (the branch name and the "pending" word count only when they stand close together: a line that lists other branches still to be merged is not stale)
    const stale = [
        [/interrupt-snapshot[^\n]{0,40}(待合并|to be merged)/, 'calls the branch interrupt-snapshot pending'],
        [/(待合并|to be merged)[^\n]{0,40}interrupt-snapshot/, 'calls the branch interrupt-snapshot pending'],
        [/活动运行快照[^\n]{0,60}(还没接|没接上|未接)/, 'says the active-run snapshot is not wired'],
        [/(还没接|还要接|没接上)[^\n]{0,60}活动运行快照/, 'says the active-run snapshot is still to be wired'],
        [/其余命令照旧只说一句话就退出/, 'says every command but capture still only says one sentence on an interrupt'],
        [/合并(时|之前)[^\n]{0,20}(同步改|一起改|还是旧话)/, 'keeps a to-do list for the merge'],
        [/(待合并时更新|在合并之前还是旧话)/, 'keeps a to-do list for the merge'],
    ];
    const found = [];
    for (const file of DOCS) {
        const text = read(file);
        for (const [pattern, why] of stale) {
            const hit = pattern.exec(text);
            if (hit !== null) found.push(`${file}: ${why} (${JSON.stringify(hit[0].slice(0, 70))})`);
        }
    }
    assert.deepEqual(found, []);
});

test('REG-05: the reference (docs/REFERENCE.md, the README until 2026-10-10) says what an interrupt prints for a write in flight, and that the missing line proves nothing; WRITE-PLAN section 4 says the hook is merged and was never seen on a real platform', () => {
    const exitCodes = read('docs/REFERENCE.md').split('\n').find((l) => l.startsWith('- 退出码：'));
    assert.ok(exitCodes !== undefined, 'the reference (docs/REFERENCE.md) has its exit-code line');
    const interrupt = exitCodes.slice(exitCodes.indexOf('130 中断'));
    assert.match(interrupt, /写请求在途/, 'the exit-code line says a write in flight is named on an interrupt');
    assert.match(interrupt, /快照/);
    assert.match(interrupt, /不等于没有发出/, 'and that the absence of that line does not mean nothing was sent');
    assert.match(interrupt, /从未在真实平台或真实 Chrome 上见过/, 'and that the line was never seen on a real platform or a real Chrome');
    const limits = read('docs/WRITE-PLAN.md').split('\n').find((l) => l.startsWith('**已知限制**'));
    assert.ok(limits !== undefined, 'WRITE-PLAN section 4 has its known limits');
    assert.match(limits, /已并入/, 'the hook is merged');
    assert.match(limits, /从未在真实平台/, 'and the paragraph says it was never seen on a real platform');
    assert.doesNotMatch(limits, /holds no account|令牌、账号/, 'and does not claim the line holds no account: the plan ids are printed as the run holds them');
    assert.match(limits, /原样/, 'it says the ids are printed as they are');
});

test('REG-05: HANDOFF (opening, known limits, work state, next round) and VALIDATION section 14 and the heading of section 25 say the snapshot is merged', () => {
    assert.match(section('docs/HANDOFF.md', '## 二、'), /快照/, 'HANDOFF section 2 (known limits) names the snapshot');
    assert.match(section('docs/HANDOFF.md', '## 三、'), /interrupt-snapshot[^\n]{0,80}已并入/, 'HANDOFF section 3 lists the branch as merged');
    assert.match(section('docs/HANDOFF.md', '## 四、'), /写入底座[^\n]{0,400}中断快照/, 'HANDOFF section 4 item 4 describes the write base with its snapshot');
    const heading = read('docs/VALIDATION.md').split('\n').find((l) => l.startsWith('## 二十五、'));
    assert.ok(heading !== undefined && heading.includes('已并入 main') && !heading.includes('待合并'), `the heading of VALIDATION section 25 says the work is merged: ${heading}`);
    assert.match(read('docs/VALIDATION.md').split('\n').find((l) => l.startsWith('**没做、已记录**：写入发出之后进程被信号结束时没有结果')) ?? '', /第二十五节/, 'VALIDATION section 14 points to section 25');
});

test('REG-06: VALIDATION section 25 lists every commit of the work (5d24fc4 among them), says the snapshot was never seen on a real platform or Chrome, says what the ids are, and states the open point SAF-1 plainly', () => {
    const text = section('docs/VALIDATION.md', '## 二十五、');
    for (const commit of ['f8320d9', 'bb6657b', '9480f13', '5d24fc4', 'c7031cb']) assert.ok(text.includes(commit), `the commit ${commit} is listed`);
    assert.match(text, /从未在真实平台或真实 Chrome 上见过/);
    assert.match(text, /不遮/, 'it says the ids are not masked');
    assert.match(text, /代码不保证/, 'and that the code does not guarantee that no account-level id is a plan id');
    assert.match(text, /SAF-1/);
    for (const [word, why] of [['12.5 秒', 'the patient read-back'], ['asset-upload-image', 'the gap between its two runs'], ['出结果', 'the making of the result'], ['130', 'the exit code'], ['不要重发', 'the advice for a create / upload'], ['下一步', 'extending the window is the next step']]) {
        assert.ok(text.includes(word), `SAF-1 is stated with ${why}`);
    }
    assert.doesNotMatch(text, /不到 2500 个字符/, 'the bound is the measured worst case, not the 2500 of one test');
});

test('checker: what the documents promise about the snapshot is tied to the code or to a check — the number of targets, the api --execute exception, the limit the code does not guarantee, the convention for a missing line, the next step, the never-seen statement', () => {
    const targets = Number(/const SNAPSHOT_TARGETS = (\d+);/.exec(read('src/write-plan.mjs'))[1]);
    const exitCodes = read('docs/REFERENCE.md').split('\n').find((l) => l.startsWith('- 退出码：'));
    assert.match(exitCodes, new RegExp(`最多 ${targets} 个加总数`));
    assert.match(exitCodes, /不经过写入底座的 `api --execute`/);
    const limits = read('docs/WRITE-PLAN.md').split('\n').find((l) => l.startsWith('**已知限制**'));
    assert.match(limits, new RegExp(`最多前 ${targets} 个，加总数`));
    assert.match(limits, /代码不保证这一点/);
    assert.match(section('docs/HANDOFF.md', '## 五、'), /被信号打断的写（退出 130）[^\n]*没有这一行不等于没有发出/);
    assert.match(section('docs/HANDOFF.md', '## 四、'), /下一步[^\n]{0,20}快照的窗口[^\n]{0,80}整次运行结束/);
    assert.ok((section('docs/VALIDATION.md', '## 二十五、').match(/从未在真实平台或真实 Chrome 上见过/g) ?? []).length >= 2);
});

test('the documents give the same two reads and the same words for what the snapshot says about a retry: this tool made none, and a read that still looks unchanged is read again later', () => {
    const code = read('src/write-plan.mjs');
    assert.match(code, /'This tool made no retry\. Do NOT send it again/, 'the line limits the retry sentence to this tool');
    assert.match(code, /and again later if they still look unchanged/, 'and asks for a later read when a read looks unchanged');
    for (const file of ['docs/VALIDATION.md', 'docs/WRITE-PLAN.md', 'docs/HANDOFF.md']) {
        const text = read(file);
        assert.doesNotMatch(text, /No retry was made/, `${file} quotes the retry sentence in its present words`);
        assert.match(text, /This tool made no retry/, `${file} names the retry sentence`);
        assert.match(text, /仍没变就过一阵再读/, `${file} says the second read is followed by a later one when nothing changed`);
    }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TAGS_READ_BACK_WAITS_MS } from '../src/commands/qianchuan/material-tags-set.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';

// `qianchuan material-tags-set` reads back on its own, longer schedule (TAGS_READ_BACK_WAITS_MS) while every other command with a patient read-back keeps the shared one
// (READ_BACK_WAITS_MS). The review of that change found the documents still giving the command the shared 2.5, 4 and 6 s — "最多读 4 次", "最长等 12.5 秒" — as its present state.
// These checks read the documents only, and take every number from the code: when a schedule changes, the places that describe the command now must change with it. Sentences that
// tell what happened in the real run of 2026-10-01 (4 reads, 12.5 s) are history and stay as they are; nothing here forbids them.
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const seconds = (ms) => ms / 1000;
const sum = (list) => list.reduce((a, b) => a + b, 0);
/** "2.5、4、6、10、15、20、30、30 秒", "最多读 9 次", "117.5 秒" — and the shared schedule's "12.5 秒" — as the documents write them. */
const LIST = `${TAGS_READ_BACK_WAITS_MS.map(seconds).join('、')} 秒`;
const READS = `最多读 ${TAGS_READ_BACK_WAITS_MS.length + 1} 次`;
const TOTAL = `${seconds(sum(TAGS_READ_BACK_WAITS_MS))} 秒`;
const SHARED_TOTAL = `${seconds(sum(READ_BACK_WAITS_MS))} 秒`;
/** The one line of `file` that starts with `start` (each of these paragraphs and table rows is one line). */
function line(file, start) {
    const found = read(file).split('\n').filter((l) => l.startsWith(start));
    assert.equal(found.length, 1, `${file} has one line that starts with ${JSON.stringify(start)}`);
    return found[0];
}
/** Every one of `words` is in `text`; the message names the ones that are not. */
function includesAll(text, words, where) {
    const missing = words.filter((w) => !text.includes(w));
    assert.deepEqual(missing, [], `${where} names ${missing.join(' / ')}`);
}

test('the numbers the documents are checked against are the schedules\' own: 2.5、4、6、10、15、20、30、30 秒, at most 9 reads, 117.5 s — beside the shared 12.5 s', () => {
    assert.equal(LIST, '2.5、4、6、10、15、20、30、30 秒');
    assert.equal(READS, '最多读 9 次');
    assert.equal(TOTAL, '117.5 秒');
    assert.equal(SHARED_TOTAL, '12.5 秒');
});

test('WRITE-PLAN section 4: the patient read-back paragraph names material-tags-set\'s own schedule (its constant, the waits, the reads, the total, tagsSeen); the known limits give its bound beside the shared 12.5 s', () => {
    const para = line('docs/WRITE-PLAN.md', '   **读回可以等一等再读');
    includesAll(para, ['`material-tags-set` 例外', '`TAGS_READ_BACK_WAITS_MS`', LIST, READS, `共等 ${TOTAL}`, '`tagsSeen`', '只有离线测试'], 'the read-back paragraph of WRITE-PLAN section 4');
    const limits = line('docs/WRITE-PLAN.md', '**已知限制**');
    includesAll(limits, [`耐心读回最长等 ${SHARED_TOTAL}，\`material-tags-set\` 的最长 ${TOTAL}`], 'the known limits of WRITE-PLAN section 4');
});

test('HANDOFF: the lagging-list bullet and the known limits of section 2, the command\'s row in section 1 and the re-check item of section 4 give the longer read-back (offline only) and what will measure it', () => {
    includesAll(line('docs/HANDOFF.md', '- **列表滞后**'), ['`material-tags-set` 此后改用自己的更长等待', LIST, READS, TOTAL, '`tagsSeen`', '只有离线测试'], 'the lagging-list bullet of HANDOFF section 2');
    includesAll(line('docs/HANDOFF.md', '- 已知限制：写入发出之后'), [`耐心读回最长等 ${SHARED_TOTAL}，\`material-tags-set\` 最长 ${TOTAL}`], 'the known limits of HANDOFF section 2');
    includesAll(line('docs/HANDOFF.md', '| `material-tags-set` |'), [`更长的等待（已加：最多 ${TOTAL}，离线）有没有用，未知，由下一次真实运行的 \`tagsSeen\` 来量`], 'the command\'s row of HANDOFF section 1');
    includesAll(line('docs/HANDOFF.md', '2. **第二批之后的复验与缺口**'), [`更长的等待（已加：最多 ${TOTAL}，离线）有没有用，未知，由下一次真实运行的 \`tagsSeen\` 来量`], 'item 2 of HANDOFF section 4');
});

test('QIANCHUAN-CRUD, MODULE-MAP (sections 9 and 12), the reference (docs/REFERENCE.md, the README until 2026-10-10) and FEATURE-MAP say the same of the command', () => {
    const later = TAGS_READ_BACK_WAITS_MS.slice(READ_BACK_WAITS_MS.length).map(seconds).join('、');
    includesAll(line('docs/QIANCHUAN-CRUD.md', '确认对象及变化后'), [`等 ${READ_BACK_WAITS_MS.map(seconds).join('、')} 秒再读（\`material-tags-set\` 再加 ${later} 秒，${READS}、共 ${TOTAL}，只有离线测试；`], 'the read-back sentence of QIANCHUAN-CRUD');
    includesAll(line('docs/MODULE-MAP.md', '| `qianchuan material-tags-set` | QC-10 |'), [`此后这条命令有了自己更长的等待（最多 ${TOTAL}、${TAGS_READ_BACK_WAITS_MS.length + 1} 次读，结果有 \`tagsSeen\`），只有离线测试`], 'the row of MODULE-MAP section 9');
    includesAll(line('docs/MODULE-MAP.md', '| `qianchuan material-tags-set` | 是 |'), [LIST, '`tagsSeen`'], 'the row of MODULE-MAP section 12');
    includesAll(line('docs/REFERENCE.md', '| `qianchuan material-tags-set` |'), [`耐心读回用自己的等待（${LIST}，${READS}、${TOTAL}`, '结果有 `tagsSeen`', '此后加的更长等待没有真实跑过', '包住它的脚本的超时要留够'], 'the row of docs/REFERENCE.md');
    includesAll(line('docs/FEATURE-MAP.md', '**这一批造成的命令改动**'), [`打标签此后改为自己的更长等待（${READS}、共 ${TOTAL}，只有离线测试）`], 'the changes of that batch in FEATURE-MAP');
});

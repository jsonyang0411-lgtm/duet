#!/usr/bin/env node
// tools/acceptance-qc-run2.mjs — the SECOND real acceptance of the 千川 write commands: what the first run (tools/acceptance-qc-run1.mjs) could not reach. It was written FOR an approval the user
// gave on 2026-10-01 (「同意第二批」, after the plan it prints had been shown) and was run in eleven invocations that day (docs/VALIDATION.md section 23). It still prints its plan and does NOTHING unless --go is
// given, and the approval it asks for is the plan it prints (every object and change below is a constant): a NEW real run needs a NEW written approval. The permission rule for this script that the
// user added is still in the user's settings; removing it is the user's call.
//
// Every object is made by this run itself, named with the prefix 「DY验收」 (or the tag 「dy-验收-1001」), and removed by this run before it ends:
//   plan      one future-start, paused 商品控成本 test plan C created with AIGC OFF; `plan-edit-aigc --to on` on it (the write the first run could not send: a tool-made plan reads AIGC on,
//             all 26 pre-existing plans read it off and are NOT touched); C is deleted.
//   audience  one basic audience package X (the values a real acceptance already verified), a copy Y of it, both deleted.
//   materials two generated PNG images uploaded to the image library (the multipart upload through the real page transport), one renamed and tagged with a new tag, an image-text (atlas)
//             made of the two, then atlas, images and tag deleted.
//   report    one small export task created, read once, deleted.
//
//   node tools/acceptance-qc-run2.mjs                          the plan (steps, commands, business writes); nothing is contacted, no file is written
//   node tools/acceptance-qc-run2.mjs --go                     run it, serially, one command at a time
//   node tools/acceptance-qc-run2.mjs --go --only plan,audience   only the named groups (plan, audience, materials, report)
//   node tools/acceptance-qc-run2.mjs --go --expect-shop-id <id>   also make every command check who the session is first
//   node tools/acceptance-qc-run2.mjs --cleanup-from <ledger.jsonl> --go   delete what an interrupted run made (the ledger is written line by line, as it goes)
//   node tools/acceptance-qc-run2.mjs --go --only materials,report --adopt M1|M2|A1|T=<id> [--adopt tag]   carry on after a run stopped with an object it made but could not prove (an image M1 / M2, the
//                                                   atlas A1, the report task T, the tag): it is found again by an independent read (by id AND an approved name, for M1 the upload's or the renamed one;
//                                                   the task and the tag as the only one of their list), then it counts as this run's own and the step that made it is skipped (the rename too when
//                                                   M1 already shows its new name). A tag that is already on M1 is a known result of the tagging step (NO_CHANGE_NEEDED, nothing sent).
//                                                   A resumed run (--adopt) makes nothing new by itself: a step that would make an object (plan-create pkg-create pkg-copy img-up-1 img-up-2 tag-create atlas-create
//                                                   rep-submit) stops the run before that step sends anything (the reads of the baseline and of the adoption come first; nothing is written), unless it is named with
//                                                   --create <step,…> or left out with --skip <step,…> (any step except the local ones and the deleting ones)
//   node tools/acceptance-qc-run2.mjs --go --identity-from <file>   make every command check who the session is, against the shopId and aavid of a private 0600 JSON file (env of the child only)
//   options: --pause-ms <n> (between commands, default 2500)
//
// Rules the run keeps (as run 1): every write command is a `dy … --execute` of the registered command, sent ONCE, never retried; it stops at the first result it did not expect, at once on a
// wall / login problem / identity mismatch (76 / 77 / 79), and after an unexpected result it cleans NOTHING up by itself (a person looks first; --cleanup-from does it on purpose); the
// baseline of every object kind it touches is read first and compared with the end; ids come from the commands' own answers and are written to the ledger the moment they are known.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { APPROVED as RUN1, approvedAweme, fingerprint, runDyProcess } from './acceptance-qc-run1.mjs';

/** What the user is asked to approve (constants: the command line only picks the groups, who the session must be (--identity-from or --expect-shop-id), a resume (--adopt, --skip, --create) and a ledger to clean up from). */
export const APPROVED2 = Object.freeze({
    planName: 'DY验收计划C-20261001', budget: '300', roi: '2.5', start: '2026-10-07', end: '2026-10-08',
    pkgName: 'DY验收包X-1001', pkgCopyName: 'DY验收包Y-1001', pkgDesc: 'DY验收用，随后删除',
    img1: 'DY验收图1-1001', img1Renamed: 'DY验收图1-改名-1001', img2: 'DY验收图2-1001', atlas: 'DY验收图文-1001', tag: 'dy-验收-1001',
    reportType: 'overall', reportGrain: 'day', reportGoal: 'live', reportDaysAgo: [10, 9],
});
export const GROUPS = Object.freeze(['plan', 'audience', 'materials', 'report']);
/** The steps that MAKE a new object. A resumed run (--adopt) makes nothing new unless the step is named with --create: a step whose object was deleted in the meantime would make it again. */
export const CREATING_STEPS = Object.freeze(['plan-create', 'pkg-create', 'pkg-copy', 'img-up-1', 'img-up-2', 'tag-create', 'atlas-create', 'rep-submit']);
const WALL_EXITS = new Set([76, 77, 79]);
const VIEWS = [['product', 'custom'], ['product', 'nobid'], ['shop', 'custom'], ['shop', 'nobid']];
const ID = /^\d{6,25}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The Beijing date `n` days ago, as the command's own date rules compute it. */
export const daysAgo = (n, now = Date.now()) => new Date(now + 8 * 3600e3 - n * 86400e3).toISOString().slice(0, 10);

/** A valid solid-colour PNG (8-bit RGB) made locally: no file of the account, no real image. */
export function makePng(width, height, [r, g, b]) {
    const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc32 = (buf) => { let c = 0xffffffff; for (const byte of buf) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
        return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
    const stride = width * 3 + 1;
    const raw = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const o = y * stride + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function parse(res) {
    let json = null;
    try { json = JSON.parse(res.stdout); } catch { /* not JSON */ }
    const items = Array.isArray(json?.items) ? json.items : [];
    return {
        exit: res.status, json, raw: json === null ? String(res.stdout ?? '').slice(0, 20000) : undefined, stderr: res.stderr, overall: json?.overall ?? null, executed: json?.executed === true,
        writes: Number.isInteger(json?.platformWrites) ? json.platformWrites : null,
        outcomes: items.map((i) => ({ target: i.targetId, outcome: i.outcome })), requests: json?.transport?.platformRequests ?? null,
    };
}

/**
 * Text that goes to the terminal and the ledger: whitespace squeezed, every run of 12 or more digits shortened to its first and last three (an account identifier never sits in the ledger in
 * full) unless it is an id this run made itself, then capped. The full answer of every command is in the step file instead (outside the repository, 0600).
 */
export function shown(text, own = new Set(), cap = 400) {
    return String(text ?? '').replace(/\s+/g, ' ').trim().replace(/\d{12,}/g, (d) => (own.has(d) ? d : `${d.slice(0, 3)}…${d.slice(-3)}`)).slice(0, cap);
}

/** Why a command did not end as expected, as far as its own answer says: each item's outcome and detail, the warning, the end of stderr. Never throws. */
export function explain(res, own = new Set()) {
    try {
        const items = (Array.isArray(res.json?.items) ? res.json.items : []).map((i) => ({ target: shown(i?.targetId, own, 40), outcome: i?.outcome, detail: shown(i?.detail, own) }));
        const tail = String(res.stderr ?? '').trimEnd().split('\n').slice(-6).join('\n');
        return {
            exit: res.exit, overall: res.overall, items,
            ...(res.json?.warning ? { warning: shown(res.json.warning, own) } : {}),
            ...(tail ? { stderr: shown(tail, own, 600) } : {}),
            ...(res.json === null && res.raw ? { stdout: shown(res.raw, own, 300) } : {}),
        };
    } catch { return { exit: res?.exit, note: 'the answer could not be summarised: read the step file' }; }
}

/** The command line as kept in the step file: the Douyin account id after --aweme and the identity after --expect-* are not written out. */
const IDENTITY_FLAGS = new Set(['--expect-shop-id', '--expect-user-id', '--expect-aavid']);
export const maskedArgv = (argv) => argv.map((a, i) => (argv[i - 1] === '--aweme' ? '<approved aweme>' : IDENTITY_FLAGS.has(argv[i - 1]) ? '<expected id>' : a));

/** Keeps each command's whole answer in `dir` (created 0700, one file per step, 0600): the ledger has the verdicts, this has the reasons. */
export function stepSaver(dir) {
    let n = 0;
    return (id, payload) => {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const file = path.join(dir, `${String(++n).padStart(2, '0')}-${String(id).replace(/[^\w-]/g, '_')}.json`);
        fs.writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), step: id, ...payload }, null, 1)}\n`, { mode: 0o600 });
        return file;
    };
}

/** The steps, as data. `local` steps make a file; the others are `dy` commands (writes get --execute from the runner). `capture` answers the ids this step's result names. */
export function buildSteps(state, groups = GROUPS) {
    const a = APPROVED2;
    const id = (k) => state.ids[k];
    const has = (...k) => k.every((x) => Boolean(state.ids[x]));
    const steps = [];
    if (groups.includes('plan')) {
        steps.push(
            { id: 'plan-create', group: 'plan', title: '新建测试计划 C（商品 P1，控成本，未来开始，AIGC 关闭）', write: true, writes: 1,
                argv: () => ['qianchuan', 'plan-create-uni-product', '--name', a.planName, '--aweme', approvedAweme(), '--product', RUN1.productA, '--bid', 'custom', '--budget', a.budget, '--roi', a.roi, '--start', a.start, '--end', a.end, '--qcpx', 'off', '--aigc', 'off'],
                capture: (j) => ({ C: j?.created?.adId }), planId: 'C' },
            { id: 'plan-pause', group: 'plan', title: '暂停 C', write: true, writes: 1, argv: () => ['qianchuan', 'plan-switch', '--id', id('C'), '--to', 'off'], needs: () => has('C') },
            { id: 'plan-aigc', group: 'plan', title: 'C 开启 AIGC 动态创意（第一次真实发出；不可复原，C 随后删除；平台不允许或已开启都算已知结果）', write: true, writes: 1, refusalOk: true, noChangeOk: true,
                argv: () => ['qianchuan', 'plan-edit-aigc', '--id', id('C'), '--to', 'on'], needs: () => has('C') },
            { id: 'plan-delete', group: 'plan', title: '删除 C（不可恢复；只删本次新建的）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'plan-delete', '--id', id('C')], needs: () => has('C'), deleted: 'C' },
        );
    }
    if (groups.includes('audience')) {
        steps.push(
            { id: 'pkg-spec', group: 'audience', title: '（本地）写定向包规格文件：不限地域、性别 2、年龄 3 和 4、不智能放量——第一次验收里已真实读回的取值', local: 'spec', writes: 0 },
            { id: 'pkg-create', group: 'audience', title: '新建基础定向包 X', write: true, writes: 1, argv: () => ['qianchuan', 'audience-package-create', '--spec', state.files.spec], capture: (j) => ({ X: j?.createdId }), needs: () => Boolean(state.files.spec) },
            { id: 'pkg-copy', group: 'audience', title: '复制 X 为 Y（平台可能按「与已有定向包重复」拒绝：已知结果，不算失败）', write: true, writes: 1, refusalOk: true,
                argv: () => ['qianchuan', 'audience-package-copy', '--source', id('X'), '--name', a.pkgCopyName], capture: (j) => ({ Y: j?.createdId }), needs: () => has('X') },
            { id: 'pkg-delete-copy', group: 'audience', title: '删除 Y（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'audience-package-delete', '--id', id('Y')], needs: () => has('Y'), deleted: 'Y' },
            { id: 'pkg-delete', group: 'audience', title: '删除 X（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'audience-package-delete', '--id', id('X')], needs: () => has('X'), deleted: 'X' },
        );
    }
    if (groups.includes('materials')) {
        steps.push(
            { id: 'png-make', group: 'materials', title: '（本地）生成两张 800×800 的纯色 PNG', local: 'png', writes: 0 },
            { id: 'img-up-1', group: 'materials', title: '上传图片 1（多部分文件体经真实页面传输；上传 + 入库两次写）', write: true, writes: 2, argv: () => ['qianchuan', 'asset-upload-image', '--file', state.files.png1, '--name', a.img1],
                capture: (j) => ({ M1: j?.createdRow?.materialId }), needs: () => Boolean(state.files.png1) && !has('M1'), names: { M1: a.img1 } },
            { id: 'img-up-2', group: 'materials', title: '上传图片 2', write: true, writes: 2, argv: () => ['qianchuan', 'asset-upload-image', '--file', state.files.png2, '--name', a.img2],
                capture: (j) => ({ M2: j?.createdRow?.materialId }), needs: () => Boolean(state.files.png2) && !has('M2'), names: { M2: a.img2 } },
            { id: 'img-rename', group: 'materials', title: '图片 1 改名', write: true, writes: 1, argv: () => ['qianchuan', 'material-rename', '--type', 'image', '--id', id('M1'), '--from', a.img1, '--to', a.img1Renamed], needs: () => has('M1') && state.names.M1 === a.img1, names: { M1: a.img1Renamed } },
            { id: 'tag-create', group: 'materials', title: '新建素材标签（标签库原为空）', write: true, writes: 1, argv: () => ['qianchuan', 'material-tag-create', '--name', a.tag], sets: 'tag', needs: () => !state.flags.tag },
            { id: 'img-tag', group: 'materials', title: '给图片 1 打上这个标签', write: true, writes: 1, noChangeOk: true, argv: () => ['qianchuan', 'material-tags-set', '--type', 'image', '--id', id('M1'), '--add', a.tag], needs: () => has('M1') && state.flags.tag },
            { id: 'atlas-create', group: 'materials', title: '用两张图新建图文', write: true, writes: 1, argv: () => ['qianchuan', 'asset-create-atlas', '--name', a.atlas, '--images', `${id('M1')},${id('M2')}`],
                capture: (j) => ({ A1: j?.createdId }), needs: () => has('M1', 'M2') && !has('A1') },
            { id: 'atlas-delete', group: 'materials', title: '删除图文（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'material-delete', '--type', 'atlas', '--id', id('A1'), '--from', a.atlas], needs: () => has('A1'), deleted: 'A1' },
            { id: 'img-delete-1', group: 'materials', title: '删除图片 1（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'material-delete', '--type', 'image', '--id', id('M1'), '--from', state.names.M1], needs: () => has('M1'), deleted: 'M1' },
            { id: 'img-delete-2', group: 'materials', title: '删除图片 2（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'material-delete', '--type', 'image', '--id', id('M2'), '--from', state.names.M2], needs: () => has('M2'), deleted: 'M2' },
            { id: 'tag-delete', group: 'materials', title: '删除这个标签（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'material-tag-delete', '--name', a.tag], needs: () => Boolean(state.flags.tag), deleted: 'tag' },
        );
    }
    if (groups.includes('report')) {
        steps.push(
            { id: 'rep-submit', group: 'report', title: '提交一个小的导出任务（全域投放 · 分天 · 推直播间，两天的范围）', write: true, writes: 1,
                argv: () => ['qianchuan', 'report-export-submit', '--type', a.reportType, '--grain', a.reportGrain, '--goal', a.reportGoal, '--start', daysAgo(a.reportDaysAgo[0], state.now), '--end', daysAgo(a.reportDaysAgo[1], state.now)],
                capture: (j) => ({ T: j?.created?.downloadId }), captureText: (j) => ({ Tname: j?.created?.fileName }), needs: () => !has('T') },
            { id: 'rep-status', group: 'report', title: '读这个任务的状态（只读）', write: false, writes: 0, read: true, argv: () => ['qianchuan', 'report-download-status', '--id', id('T')], needs: () => has('T') },
            { id: 'rep-delete', group: 'report', title: '删除这个任务（不可恢复）', write: true, writes: 1, cleanup: true, argv: () => ['qianchuan', 'report-download-delete', '--id', id('T'), '--from', state.text.Tname], needs: () => has('T') && Boolean(state.text.Tname), deleted: 'T' },
        );
    }
    return steps.map((step) => (CREATING_STEPS.includes(step.id) ? { ...step, creates: true } : step));
}

export function describePlan({ groups = GROUPS } = {}) {
    const state = { ids: { C: '<C>', X: '<X>', Y: '<Y>', M1: '<M1>', M2: '<M2>', A1: '<A1>', T: '<T>' }, flags: { tag: true }, names: { M1: APPROVED2.img1Renamed, M2: APPROVED2.img2 }, text: { Tname: '<file name>' }, files: { spec: '<spec file>', png1: '<png 1>', png2: '<png 2>' }, now: Date.now() };
    // the aweme id comes from a file outside the repository: the plan shows a placeholder for it, so printing the plan needs no such file
    const steps = buildSteps(state, groups);
    const show = (s) => {
        if (s.local) return `（本地，不发请求）${s.title}`;
        let argv;
        try { argv = s.argv(); } catch { argv = ['…']; }
        return `dy ${argv.join(' ')}${s.write ? ' --execute' : ''}`;
    };
    return { writes: steps.reduce((n, s) => n + (s.writes ?? 0), 0), commands: steps.filter((s) => s.write).length, steps: steps.map((s) => ({ id: s.id, group: s.group, title: s.title, writes: s.writes ?? 0, command: show(s) })) };
}

async function snapshot(dy, common, groups) {
    const snap = {};
    const read = (argv, what) => {
        const res = parse(dy([...argv, ...common]));
        if (res.exit !== 0 || !res.json) return { ok: false, why: `${what} exited ${res.exit}`, exit: res.exit };
        return { ok: true, json: res.json };
    };
    if (groups.includes('plan')) {
        const plans = new Map();
        for (const [view, bid] of VIEWS) {
            const r = read(['qianchuan', 'uni-campaigns', '--view', view, '--bid', bid, '--max-pages', '6', '--no-optional'], `uni-campaigns --view ${view} --bid ${bid}`);
            if (!r.ok) return r;
            for (const l of r.json.listings ?? []) {
                if (l.complete !== true) return { ok: false, why: `the ${view}/${bid} plan list was not complete`, exit: 0 };
                for (const row of l.rows ?? []) plans.set(String(row.id), fingerprint(row));
            }
        }
        if (plans.size === 0) return { ok: false, why: 'the plan baseline found no plan at all: the run cannot check that it leaves the existing plans alone', exit: 0 };
        snap.plans = plans;
    }
    const total = (argv, key, what) => {
        const r = read(argv, what);
        if (!r.ok) return r;
        const n = r.json[key];
        if (!Number.isInteger(n)) return { ok: false, why: `${what} gave no whole-number ${key}`, exit: 0 };
        return { ok: true, n };
    };
    const totals = [];
    if (groups.includes('audience')) totals.push(['packages', ['qianchuan', 'audience-packages', '--limit', '1', '--max-pages', '1'], 'total', 'audience-packages']);
    if (groups.includes('materials')) totals.push(['images', ['qianchuan', 'materials', '--type', 'image', '--limit', '1', '--max-pages', '1'], 'reportedTotal', 'materials --type image'],
        ['atlases', ['qianchuan', 'material-atlases', '--limit', '1', '--max-pages', '1'], 'reportedTotal', 'material-atlases'], ['tags', ['qianchuan', 'material-tags'], 'total', 'material-tags']);
    if (groups.includes('report')) totals.push(['downloads', ['qianchuan', 'report-downloads', '--limit', '1', '--max-pages', '1'], 'total', 'report-downloads']);
    for (const [key, argv, field, what] of totals) {
        const r = total(argv, field, what);
        if (!r.ok) return r;
        snap[key] = r.n;
    }
    return { ok: true, snap };
}

const diffSnap = (before, after) => {
    const out = {};
    for (const [k, v] of Object.entries(before)) {
        if (k === 'plans') {
            const changed = [...v].filter(([id, f]) => after.plans.get(id) !== f).map(([id]) => id);
            const added = [...after.plans.keys()].filter((id) => !v.has(id));
            if (changed.length || added.length) out.plans = { changed, added };
        } else if (after[k] !== v) out[k] = { before: v, after: after[k] };
    }
    return out;
};

/**
 * What a run can take over after it stopped with the object made and not proven: the key of the plan → how to recognise it. An image or an atlas carries one of the approved names of its
 * key (APPROVED2 fields: the upload's name and, for the image the plan renames, the new one — a rename that was applied while its read-back lagged); a report task has a platform-made file name and is
 * recognised as the ONLY task of the list (the account held none before the run); the tag is recognised the same way, as the only tag of the library under the approved name (it held none).
 */
export const ADOPTABLE = Object.freeze({
    M1: { kind: 'image', names: ['img1', 'img1Renamed'] },
    M2: { kind: 'image', names: ['img2'] },
    A1: { kind: 'atlas', names: ['atlas'] },
    T: { kind: 'report' },
    tag: { kind: 'tag' },
});
const ADOPT_READS = Object.freeze({
    image: { argv: ['qianchuan', 'materials', '--type', 'image', '--page-size', '50', '--limit', '100', '--max-pages', '2'], idField: 'materialId', nameField: 'fileName', total: 'images', group: 'materials', what: 'image' },
    atlas: { argv: ['qianchuan', 'material-atlases', '--page-size', '50', '--limit', '100', '--max-pages', '2'], idField: 'materialId', nameField: 'fileName', total: 'atlases', group: 'materials', what: 'atlas' },
    report: { argv: ['qianchuan', 'report-downloads', '--limit', '100', '--max-pages', '1'], idField: 'downloadId', nameField: 'fileName', total: 'downloads', group: 'report', what: 'report task' },
    tag: { argv: ['qianchuan', 'material-tags'], idField: 'tagId', nameField: 'tagName', total: 'tags', group: 'materials', what: 'tag' },
});

/**
 * The independent read that makes an object this run's own. Image / atlas: the newest 100 rows of its list must hold exactly one row with this id, that row must carry one of the approved
 * names of its key, and no other row may carry any of them. Report task: the list must hold exactly one task and it must be this id. A read only. Returns the name the list shows for each
 * image / atlas key, the file name of the task, and how many of each kind were adopted (the totals the baseline must be reduced by).
 */
function checkAdopted(dy, common, adopt) {
    const rowsOf = {};
    for (const kind of new Set(Object.keys(adopt).map((key) => ADOPTABLE[key].kind))) {
        const res = parse(dy([...ADOPT_READS[kind].argv, ...common]));
        if (res.exit !== 0 || !Array.isArray(res.json?.rows)) return { ok: false, why: `the ${ADOPT_READS[kind].what} list could not be read to check the objects to adopt (exit ${res.exit})` };
        rowsOf[kind] = res.json.rows;
    }
    const names = {};
    const texts = {};
    const counts = {};
    for (const [key, id] of Object.entries(adopt)) {
        const spec = ADOPTABLE[key];
        const read = ADOPT_READS[spec.kind];
        const rows = rowsOf[spec.kind];
        const byId = spec.kind === 'tag' ? [] : rows.filter((r) => String(r?.[read.idField]) === id);
        if (spec.kind === 'tag') {
            const named = rows.filter((r) => r?.[read.nameField] === APPROVED2.tag);
            if (rows.length !== 1 || named.length !== 1) {
                return { ok: false, why: `${key}: the tag library holds ${rows.length} tag(s), ${named.length} with the approved name; it must be exactly one tag, that one, and nothing is adopted` };
            }
        } else if (spec.kind === 'report') {
            const file = byId[0]?.[read.nameField];
            if (rows.length !== 1 || byId.length !== 1 || typeof file !== 'string' || file.length < 1 || file.length > 300) {
                return { ok: false, why: `${key}: the list holds ${rows.length} report task(s), ${byId.length} with this id; it must be exactly one task, this one, with a file name, and nothing is adopted` };
            }
            texts.Tname = file;
        } else {
            const approved = spec.names.map((field) => APPROVED2[field]);
            const named = rows.filter((r) => approved.includes(r?.[read.nameField]));
            if (byId.length !== 1 || !approved.includes(byId[0][read.nameField]) || named.length !== 1) {
                return { ok: false, why: `${key}: the newest 100 rows hold ${byId.length} with this id and ${named.length} with an approved name of this ${read.what}; it must be exactly one, the same one, and nothing is adopted` };
            }
            names[key] = byId[0][read.nameField];
        }
        counts[read.total] = (counts[read.total] ?? 0) + 1;
    }
    return { ok: true, names, texts, counts };
}

/** The ids, names and flags a ledger line set. */
function applyLedger(state, line) {
    if (line.created) { if (line.created.text) state.text[line.created.key] = line.created.text; else state.ids[line.created.key] = line.created.id; }
    if (line.flag === 'tag') state.flags.tag = line.value === true;
    if (line.name) state.names[line.name.key] = line.name.value;
    if (line.deleted) { delete state.ids[line.deleted]; if (line.deleted === 'tag') state.flags.tag = false; }
}

/**
 * Runs the approved sequence. `deps` (tests): runDy(argv), sleep(ms), log(obj), now(), writeFile(path, buffer|text), readLedger(file).
 * @returns {Promise<object>}
 */
export async function run(opts = {}, deps = {}) {
    // `opts.childEnv` (the identity the session must have) goes to the child process only: no log line, no step file and no result carries it
    const dyRaw = deps.runDy ?? runDyProcess;
    const dy = (argv) => (opts.childEnv ? dyRaw(argv, { env: opts.childEnv }) : dyRaw(argv));
    const pause = deps.sleep ?? sleep;
    const log = deps.log ?? ((o) => console.log(JSON.stringify(o)));
    const make = deps.writeFile ?? ((file, data) => fs.writeFileSync(file, data, { mode: 0o600 }));
    const pauseMs = opts.pauseMs ?? 2500;
    const groups = opts.only ?? [...GROUPS];
    const common = opts.expectShopId ? ['--expect-shop-id', String(opts.expectShopId)] : [];
    const filesDir = opts.filesDir ?? path.join(os.homedir(), 'Desktop/douyin-engineering-evidence/w4-plan-test/run2-files');
    const state = { ids: {}, names: { M1: APPROVED2.img1, M2: APPROVED2.img2 }, text: {}, flags: { tag: false }, files: {}, now: deps.now?.() ?? Date.now() };
    const summary = { ok: false, stoppedAt: null, reason: null, steps: [], writesSent: 0, created: [], leftover: [], baseline: {}, compare: null };
    const stop = (idOfStep, reason) => { summary.stoppedAt = idOfStep; summary.reason = reason; log({ stop: idOfStep, reason }); return summary; };
    const record = (line) => { applyLedger(state, line); log(line); };
    // what a command answered, in full, kept apart from the ledger; and why it ended as it did. Neither may ever stop or change the run: they only look.
    const saveStep = deps.saveStep ?? (() => {});
    const keep = (id, argv, res) => {
        try { saveStep(id, { argv: maskedArgv(argv), exit: res.exit, ...(res.json !== null ? { json: res.json } : { stdout: res.raw }), ...(res.stderr ? { stderr: String(res.stderr).slice(0, 20000) } : {}) }); } catch (e) { log({ step: id, saveFailed: e?.code ?? 'error' }); }
    };
    const why = (res) => explain(res, new Set(Object.values(state.ids)));

    // ---- cleanup of an interrupted run: only what ITS ledger says it made and did not delete
    if (opts.cleanupLedger) {
        const lines = opts.cleanupLedger;
        for (const l of lines) applyLedger(state, l);
        const todo = buildSteps(state, GROUPS).filter((s) => s.cleanup && s.needs?.());
        if (todo.length === 0) { summary.ok = true; log({ step: 'cleanup', nothing: true }); return summary; }
        for (const s of todo) {
            await pause(pauseMs);
            const argv = [...s.argv(), ...common, '--execute'];
            const res = parse(dy(argv));
            keep(`cleanup-${s.id}`, argv, res);
            if (WALL_EXITS.has(res.exit)) { log({ step: s.id, exit: res.exit, wall: true, why: why(res) }); return stop(s.id, `exit ${res.exit}: everything stops here`); }
            const writes = res.writes ?? 0;
            summary.writesSent += writes;
            const okOutcomes = res.exit === 0 && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'VERIFIED_SUCCESS' || o.outcome === 'NO_CHANGE_NEEDED');
            log({ step: s.id, cleanup: true, exit: res.exit, outcomes: res.outcomes.map((o) => o.outcome), writes, ...(okOutcomes ? {} : { why: why(res) }) });
            if (!okOutcomes) { summary.leftover.push(s.deleted); continue; }
            record({ deleted: s.deleted });
        }
        summary.ok = summary.leftover.length === 0;
        if (!summary.ok) summary.reason = `these objects were not cleaned up (${summary.leftover.join(', ')}): read them back before anything else`;
        return summary;
    }

    const base = await snapshot(dy, common, groups);
    if (!base.ok) return stop('baseline', base.why);
    summary.baseline = Object.fromEntries(Object.entries(base.snap).map(([k, v]) => [k, v instanceof Map ? v.size : v]));
    summary.baselineMap = base.snap.plans ? Object.fromEntries(base.snap.plans) : undefined;
    log({ step: 'baseline', ...summary.baseline });
    if (opts.childEnv) log({ step: 'identity', note: 'every command checks who the session is first, against the identity of the file given (values are not logged)' });

    // Images an earlier, stopped run made and could not prove: found again by an independent read, then this run's own. The library total read above already holds them, so the
    // baseline the end is compared with is that total less what was adopted.
    const adopted = Object.keys(opts.adopt ?? {});
    if (adopted.length > 0) {
        const missing = adopted.find((key) => !groups.includes(ADOPT_READS[ADOPTABLE[key].kind].group));
        if (missing !== undefined) return stop('adopt', `${missing} can only be adopted by a run that includes the ${ADOPT_READS[ADOPTABLE[missing].kind].group} group`);
        const found = checkAdopted(dy, common, opts.adopt);
        if (!found.ok) return stop('adopt', found.why);
        for (const [key, id] of Object.entries(opts.adopt)) {
            if (ADOPTABLE[key].kind === 'tag') { record({ flag: 'tag', value: true }); continue; }
            record({ created: { key, id }, adopted: 'found by this id, under an approved name where the object has one' });
            if (found.names[key] !== undefined && found.names[key] !== state.names[key] && ADOPTABLE[key].kind === 'image') record({ name: { key, value: found.names[key] } });
        }
        if (found.texts.Tname !== undefined) record({ created: { key: 'Tname', text: found.texts.Tname } });
        // the totals read above already hold what was adopted: the baseline the end is compared with is those totals less the adopted
        for (const [total, n] of Object.entries(found.counts)) { base.snap[total] -= n; summary.baseline[total] = base.snap[total]; }
        log({ step: 'adopt', adopted, baseline: { ...summary.baseline } });
    }

    let needsHuman = null;
    const skip = new Set(opts.skip ?? []);
    const allowed = new Set(opts.create ?? []);
    for (const s of buildSteps(state, groups)) {
        if (needsHuman) continue;
        if (s.needs && !s.needs()) { log({ step: s.id, skipped: true }); summary.steps.push({ id: s.id, skipped: true }); continue; }
        if (skip.has(s.id)) { log({ step: s.id, skipped: true, by: '--skip' }); summary.steps.push({ id: s.id, skipped: true }); continue; }
        // a resumed run makes nothing new by itself: what an earlier run made is adopted, and a step that would make it again (its object was deleted since) is left out with --skip or allowed with --create
        if (adopted.length > 0 && s.creates && !allowed.has(s.id)) {
            needsHuman = s.id;
            stop(s.id, `this run resumes an earlier one (--adopt) and ${s.id} would make a new object: give --create ${s.id} to allow it, or --skip ${s.id} to leave it out; nothing was sent`);
            summary.leftover = leftoverOf(state);
            continue;
        }
        if (s.local) {
            try {
                fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
                if (s.local === 'spec') {
                    const file = path.join(filesDir, 'audience-spec.json');
                    make(file, `${JSON.stringify({ name: APPROVED2.pkgName, desc: APPROVED2.pkgDesc, audience: { audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 } }, null, 1)}\n`);
                    state.files.spec = file;
                } else {
                    for (const [k, rgb] of [['png1', [200, 60, 60]], ['png2', [60, 120, 200]]]) { const file = path.join(filesDir, `${k}.png`); make(file, makePng(800, 800, rgb)); state.files[k] = file; }
                }
                log({ step: s.id, local: true });
                summary.steps.push({ id: s.id, local: true });
            } catch (e) { needsHuman = s.id; stop(s.id, `the local file could not be made (${e?.code ?? 'error'})`); summary.leftover = leftoverOf(state); }
            continue;
        }
        await pause(pauseMs);
        let argv;
        try { argv = [...s.argv(), ...common, ...(s.write ? ['--execute'] : [])]; } catch (e) { needsHuman = s.id; stop(s.id, `the command line could not be made: ${e?.message ?? e}`); summary.leftover = leftoverOf(state); continue; }
        const res = parse(dy(argv));
        keep(s.id, argv, res);
        if (WALL_EXITS.has(res.exit)) {
            summary.steps.push({ id: s.id, exit: res.exit });
            log({ step: s.id, exit: res.exit, wall: true, why: why(res) });
            summary.leftover = leftoverOf(state);
            return stop(s.id, `exit ${res.exit} (a wall, a login problem or an identity mismatch): everything stops here`);
        }
        const writes = res.writes ?? (s.write && res.executed ? 1 : 0);
        summary.writesSent += writes;
        const verdict = res.json?.transport?.identity?.verdict;
        const rec = { id: s.id, exit: res.exit, overall: res.overall, outcomes: res.outcomes.map((o) => o.outcome), writes, requests: res.requests, ...(verdict === undefined ? {} : { identity: verdict }) };
        summary.steps.push(rec);
        log({ step: s.id, ...rec });
        const fail = (why) => { needsHuman = s.id; stop(s.id, why); summary.leftover = leftoverOf(state); };
        if (s.read) { if (res.exit !== 0 || !res.json) { log({ step: s.id, unexpected: why(res) }); fail('a read that had to answer did not'); } continue; }
        const allOk = res.exit === 0 && res.executed && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'VERIFIED_SUCCESS');
        const cleanOk = s.cleanup && res.exit === 0 && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'NO_CHANGE_NEEDED') && res.writes === 0;
        if (allOk || cleanOk) {
            let bad = null;
            for (const [key, value] of Object.entries(s.capture?.(res.json) ?? {})) {
                const text = value === undefined || value === null ? '' : String(value);
                if (!ID.test(text)) { bad = `${key}: the answer names no usable id`; break; }
                if (s.planId === key && base.snap.plans?.has(text)) { bad = `${key}: the created plan id is one that existed before the run`; break; }
                record({ created: { key, id: text } });
            }
            if (bad === null) for (const [key, value] of Object.entries(s.captureText?.(res.json) ?? {})) {
                if (typeof value !== 'string' || value.length < 1 || value.length > 300) { bad = `${key}: the answer names no usable text`; break; }
                record({ created: { key, text: value } });
            }
            if (bad !== null) { fail(`${s.id} ended well but ${bad}: stopping, nothing else is touched`); continue; }
            if (s.sets === 'tag') record({ flag: 'tag', value: true });
            for (const [key, value] of Object.entries(s.names ?? {})) record({ name: { key, value } });
            if (s.deleted) record({ deleted: s.deleted });
            continue;
        }
        if (s.noChangeOk && res.exit === 0 && res.writes === 0 && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'NO_CHANGE_NEEDED')) {
            log({ step: s.id, noChange: true, note: 'already as wanted: the command sent no write; a known outcome, the run goes on' });
            rec.noChange = true;
            continue;
        }
        const onlyFailed = res.exit !== null && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'FAILED' || o.outcome === 'STATE_CONFLICT') && (res.writes ?? 0) <= 1;
        if (s.refusalOk && onlyFailed) { log({ step: s.id, refused: true, note: 'a platform refusal or a block: a known outcome, the run goes on' }); rec.refused = true; continue; }
        log({ step: s.id, unexpected: why(res) });
        fail(`unexpected result (exit ${res.exit}, outcomes ${res.outcomes.map((o) => o.outcome).join('/') || 'none'}): no retry, no automatic cleanup — read the objects back`);
    }
    if (needsHuman) return summary;

    const after = await snapshot(dy, common, groups);
    if (!after.ok) return stop('compare', after.why);
    summary.compare = diffSnap(base.snap, after.snap);
    log({ step: 'compare', differences: summary.compare });
    summary.leftover = leftoverOf(state);
    summary.ok = Object.keys(summary.compare).length === 0 && summary.leftover.length === 0;
    if (!summary.ok) summary.reason = 'the account differs from the baseline or an object of this run is left: look at `compare` and `leftover` before anything else';
    return summary;
}

/** The objects this run made and has not deleted. */
function leftoverOf(state) {
    const left = Object.keys(state.ids).map((k) => k);
    if (state.flags.tag) left.push('tag');
    return left;
}

/**
 * The identity a session must have, from a private file (0600, outside the repository): `shopId` and `aavid`, digits. Returns { shopId, aavid } or the words for a usage error that names neither value.
 * The values go to the child processes' environment (DY_EXPECT_SHOP_ID, DY_EXPECT_AAVID) and nowhere else.
 */
export function readIdentityFile(file) {
    let st;
    try { st = fs.statSync(file); } catch (e) { return `the identity file could not be read (${e?.code ?? 'error'})`; }
    if (!st.isFile()) return 'the identity file is not a regular file';
    if ((st.mode & 0o077) !== 0) return 'the identity file must not be readable by group or others (chmod 600)';
    let json;
    try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'the identity file is not JSON'; }
    const shopId = String(json?.shopId ?? '');
    const aavid = String(json?.aavid ?? '');
    if (!/^\d{6,20}$/.test(shopId)) return 'the identity file has no usable shopId (digits)';
    if (!/^\d{6,25}$/.test(aavid)) return 'the identity file has no usable aavid (digits)';
    return { shopId, aavid };
}

function usage(msg) {
    if (msg) console.error(msg);
    console.error('usage: node tools/acceptance-qc-run2.mjs [--go] [--only plan,audience,materials,report] [--expect-shop-id <id> | --identity-from <file>] [--adopt M1|M2|A1|T=<id> | --adopt tag] [--skip <steps>] [--create <steps> (only with --adopt)] [--pause-ms <n>] [--cleanup-from <ledger.jsonl> --go]');
    return 2;
}

export async function main(argv, deps = {}) {
    const opts = {};
    let go = false;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--go') go = true;
        else if (a === '--only') opts.only = String(argv[++i] ?? '').split(',').filter(Boolean);
        else if (a === '--expect-shop-id') opts.expectShopId = argv[++i];
        else if (a === '--pause-ms') opts.pauseMs = Number(argv[++i]);
        else if (a === '--cleanup-from') opts.cleanupFrom = argv[++i];
        else if (a === '--identity-from') opts.identityFrom = argv[++i];
        else if (a === '--skip') opts.skip = String(argv[++i] ?? '').split(',').filter(Boolean);
        else if (a === '--create') opts.create = String(argv[++i] ?? '').split(',').filter(Boolean);
        else if (a === '--adopt') {
            const idKeys = Object.keys(ADOPTABLE).filter((key) => ADOPTABLE[key].kind !== 'tag');
            const m = new RegExp(`^(?:(${idKeys.join('|')})=(\\d{6,25})|(tag))$`).exec(String(argv[++i] ?? ''));
            if (!m) return usage(`--adopt is ${idKeys.join('|')}=<id> (the id of an object this batch made and a stopped run could not prove) or tag (the approved tag)`);
            const key = m[1] ?? m[3];
            opts.adopt ??= {};
            if (key in opts.adopt) return usage(`--adopt ${key} is given twice`);
            opts.adopt[key] = m[2] ?? true;
        }
        else return usage(`unknown argument ${a}`);
    }
    if (opts.expectShopId !== undefined && !/^\d{1,20}$/.test(String(opts.expectShopId))) return usage('--expect-shop-id is digits');
    if (opts.pauseMs !== undefined && !(Number.isInteger(opts.pauseMs) && opts.pauseMs >= 0 && opts.pauseMs <= 60000)) return usage('--pause-ms is 0–60000');
    if (opts.only !== undefined && (opts.only.length === 0 || !opts.only.every((g) => GROUPS.includes(g)) || new Set(opts.only).size !== opts.only.length)) return usage(`--only takes some of ${GROUPS.join(', ')}, each once`);
    if (opts.cleanupFrom !== undefined && (opts.cleanupFrom === '' || opts.only !== undefined)) return usage('--cleanup-from takes a ledger file and no --only (it deletes what the ledger says was made)');
    if (opts.adopt !== undefined && (!go || opts.cleanupFrom !== undefined || Object.keys(opts.adopt).some((key) => !(opts.only ?? GROUPS).includes(ADOPT_READS[ADOPTABLE[key].kind].group)))) {
        return usage('--adopt needs --go, the group of the object (materials for M1 M2 A1, report for T), and no --cleanup-from');
    }
    const stepIds = buildSteps({ ids: {}, names: {}, text: {}, flags: {}, files: {}, now: 0 }, GROUPS);
    const dup = (list) => new Set(list).size !== list.length;
    if (opts.skip !== undefined) {
        const cleaning = stepIds.filter((x) => x.cleanup).map((x) => x.id);
        if (!go || opts.cleanupFrom !== undefined || opts.skip.length === 0 || dup(opts.skip) || !opts.skip.every((x) => stepIds.some((y) => y.id === x && !y.local)) || opts.skip.some((x) => cleaning.includes(x))) {
            return usage('--skip takes some step ids of the plan (not a local step, not a deleting step that the run must do), each once, with --go and without --cleanup-from');
        }
    }
    if (opts.create !== undefined) {
        if (!go || opts.adopt === undefined || opts.create.length === 0 || dup(opts.create) || !opts.create.every((x) => CREATING_STEPS.includes(x)) || (opts.skip ?? []).some((x) => opts.create.includes(x))) {
            return usage(`--create takes some of ${CREATING_STEPS.join(', ')}, each once, only together with --adopt (a resumed run), and not a step that --skip leaves out`);
        }
    }
    if (opts.identityFrom !== undefined && (opts.identityFrom === '' || opts.expectShopId !== undefined)) return usage('--identity-from takes a file, and replaces --expect-shop-id (give one of them)');
    const plan = describePlan({ groups: opts.only ?? GROUPS });
    if (!go) {
        console.log(JSON.stringify({ mode: 'PLAN ONLY: nothing is contacted, no file is written (add --go to run it)', groups: opts.only ?? GROUPS, businessWriteRequests: plan.writes, businessWriteCommands: plan.commands, steps: plan.steps }, null, 1));
        return 0;
    }
    if (opts.identityFrom !== undefined) {
        const identity = readIdentityFile(opts.identityFrom);
        if (typeof identity === 'string') return usage(identity);
        opts.childEnv = { ...process.env, DY_EXPECT_SHOP_ID: identity.shopId, DY_EXPECT_AAVID: identity.aavid };
    }
    // A test that reaches --go without handing over BOTH a stand-in `dy` and an output directory would run the real `dy` and write into the real evidence directory (a mutated test did, 2026-10-01: 228 stray
    // files; a real child process that finds the platform would not have stopped at the baseline). The test runner sets NODE_TEST_CONTEXT in every test process.
    if (process.env.NODE_TEST_CONTEXT !== undefined && !(deps.runDy && deps.outDir)) return usage('--go under the test runner needs an injected runDy and outDir: the real dy and the real evidence directory are not reached from a test');
    const out = deps.outDir ?? path.join(os.homedir(), 'Desktop/douyin-engineering-evidence/w4-plan-test');
    fs.mkdirSync(out, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const ledgerFile = path.join(out, `acceptance-qc-run2-${stamp}.jsonl`);
    const stepsDir = path.join(out, `acceptance-qc-run2-${stamp}.steps`);
    opts.filesDir ??= path.join(out, 'run2-files');
    const emit = deps.log ?? ((x) => console.log(JSON.stringify(x)));
    const log = (o) => { fs.appendFileSync(ledgerFile, `${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`, { mode: 0o600 }); emit(o); };
    if (opts.cleanupFrom) {
        let lines;
        try { lines = fs.readFileSync(opts.cleanupFrom, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return usage(`the ledger could not be read (${e?.code ?? 'not JSON'})`); }
        opts.cleanupLedger = lines;
    }
    const summary = await run(opts, { saveStep: stepSaver(stepsDir), ...deps, log });
    const file = path.join(out, `acceptance-qc-run2-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify({ summary }, null, 1), { mode: 0o600 });
    console.log(JSON.stringify({ ok: summary.ok, stoppedAt: summary.stoppedAt, reason: summary.reason, businessWritesSent: summary.writesSent, baseline: summary.baseline, compare: summary.compare, leftover: summary.leftover, ledger: ledgerFile, stepFiles: stepsDir, record: file }, null, 1));
    if (summary.leftover.length) console.log(`cleanup: node tools/acceptance-qc-run2.mjs --cleanup-from ${ledgerFile} --go`);
    return summary.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main(process.argv.slice(2)));

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as auditSuggestions from '../src/commands/qianchuan/audit-suggestions.mjs';
import {
    PAGE_SIZES, PATH, PRIORITY_LEVEL, READ_FIELDS, REASON_FIELDS, reasonOf, recordOf, suggestionBody, suggestionPage,
} from '../src/commands/qianchuan/audit-suggestions.mjs';
import { ITEM_TYPE_WORDS, REPAIR_STATES, SCENES } from '../src/commands/qianchuan/audit-common.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan audit-suggestions` (QC-05 / QC-10 / QC-11), grade B: POST audit/suggestion-v3 { Objects: [{ Type, ObjectID, AdId }], Filter, PageParams } and
// data.auditRecords[<plan id>] = { baseAuditRecords, totalRepairableTasks, paginations: { totalNum }, allRepairableTaskIDs }, as the audit drawer's table reads it;
// a reason as the SuggestionItem cell reads it (baseReasonDetail { violationReason, violationDetail { text, images }, modifySuggestions }, auditRecordEffectiveLevel,
// auditCode — the level is per reason). No answer has been captured: every answer below is made up in that shape (ids, texts and URLs are fake).

const COMMANDS = { qianchuan: { 'audit-suggestions': auditSuggestions } };
const A = '1000000000000000001';
const MAT = '1000000000000000071';
const PROD = '1000000000000000081';
const run = (argv, fake) => runWith(['qianchuan', 'audit-suggestions', ...argv], fake, COMMANDS);
const answer = (entry, id = A) => ({ status_code: 0, message: 'success', data: { auditRecords: entry === undefined ? {} : { [id]: entry } } });
const reason = (over = {}, base = {}) => ({
    baseReasonDetail: {
        violationReason: '测试拒审理由', violationDetail: { text: '测试违规详情', images: ['https://example.invalid/evidence.png'] }, modifySuggestions: '测试修改建议',
        sourceObjectId: MAT, ...base,
    },
    auditRecordEffectiveLevel: 2, auditCode: '9901', ...over,
});
const record = (over = {}) => ({
    type: 21, auditPlatform: 2, reasonDetails: [reason()],
    auditContent: { content: '测试内容', videoMaterial: { videoId: 'v0200fake', coverImage: { webUrl: 'https://example.invalid/cover.png' }, awemeItemId: '7000000000000000001' } },
    legoMId: MAT, relatedVideoMid: '1000000000000000072', showAnchorId: '9200000000000000001', productId: PROD, auditId: '7200000000000000001',
    repairInfo: { taskId: '7100000000000000001', repairStatus: 1, repairVideoId: 'v0200fixed' }, ...over,
});
const entry = (records, { total = records.length, tasks = 1, ids = ['7100000000000000001'] } = {}) => ({
    baseAuditRecords: records, totalRepairableTasks: tasks, paginations: { totalNum: String(total), page: 1 }, allRepairableTaskIDs: ids,
});

test('the request is the drawer\'s for the plan scene: POST, account in the query, JSON body in the page\'s key order, Type 1, the plan as ObjectID and AdId, an empty Filter', async () => {
    const fake = fakeTransport(() => answer(entry([])));
    const r = await run(['--id', A], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), PATH);
    assert.equal(PATH, '/ad/api/pmc/v1/audit/suggestion-v3');
    assert.deepEqual([...new URL(req.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.deepEqual(req.headers, [['Content-Type', 'application/json']]);
    assert.equal(req.body, `{"Objects":[{"Type":1,"ObjectID":"${A}","AdId":"${A}"}],"Filter":{},"PageParams":{"Page":1,"PageSize":10}}`);
    assertClosed(fake);
});

test('the material and product scenes filter by the id (as text); --repairable-only adds the flag after the ids; --page-size takes the drawer\'s sizes', async () => {
    const m = fakeTransport(() => answer(entry([])));
    await run(['--id', A, '--material', MAT], m);
    assert.equal(m.sent[0].body, `{"Objects":[{"Type":1,"ObjectID":"${A}","AdId":"${A}"}],"Filter":{"MaterialIDs":["${MAT}"]},"PageParams":{"Page":1,"PageSize":10}}`);
    const p = fakeTransport(() => answer(entry([])));
    await run(['--id', A, '--product', PROD, '--repairable-only', '--page-size', '50'], p);
    assert.equal(p.sent[0].body, `{"Objects":[{"Type":1,"ObjectID":"${A}","AdId":"${A}"}],"Filter":{"ProductIDs":["${PROD}"],"OnlyRepairableRecords":true},"PageParams":{"Page":1,"PageSize":50}}`);
    assert.deepEqual(JSON.parse(JSON.stringify(suggestionBody({ planId: A, repairableOnly: true, page: 2, pageSize: 20 }))), { Objects: [{ Type: 1, ObjectID: A, AdId: A }], Filter: { OnlyRepairableRecords: true }, PageParams: { Page: 2, PageSize: 20 } });
    assert.deepEqual(suggestionBody({ planId: A, page: 1, pageSize: 10 }).Filter, {}, 'only the repairable records are asked for when the caller says so');
    // the object a scene is about is named in the result; the plan scene has none
    const mj = (await run(['--id', A, '--material', MAT], fakeTransport(() => answer(entry([]))))).json();
    assert.deepEqual([mj.scene, mj.objectId, mj.repairableOnly], ['material', MAT, false]);
    const pj = (await run(['--id', A, '--product', PROD, '--repairable-only'], fakeTransport(() => answer(entry([]))))).json();
    assert.deepEqual([pj.scene, pj.objectId, pj.repairableOnly], ['product', PROD, true]);
    assert.deepEqual(Object.keys(SCENES), ['plan', 'material', 'product']);
    assert.deepEqual(PAGE_SIZES, [10, 20, 50, 100]);
    assert.throws(() => suggestionBody({ planId: A, scene: 'creative', page: 1, pageSize: 10 }), /unknown scene/);
});

test('records are projected: the item\'s words and text, the review, each reason with its level, the material\'s kind and ids without URLs, the repair task; unread keys named', async () => {
    const r = await run(['--id', A], fakeTransport(() => answer(entry([record({ extraKey: 1, reasonDetails: [reason({ extraReasonKey: true }), reason({ auditRecordEffectiveLevel: 1 })] })]))));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual([j.planId, j.scene, j.total, j.returned, j.complete, j.repairableTasks, j.repairableTaskIds], [A, 'plan', 1, 1, true, 1, 1]);
    assert.equal(j.objectId, undefined, 'the plan scene has no object of its own');
    assert.deepEqual([j.evidence.grade, j.evidence.seenOnTheWire], ['B', false], 'no answer of this request was ever seen');
    const projectedReason = (over = {}) => ({
        reason: '测试拒审理由', detail: '测试违规详情', detailImages: 1, suggestion: '测试修改建议', level: 2, levelName: 'Priority', levelWords: '优先修改', auditCode: '9901',
        otherFields: [], ...over,
    });
    assert.deepEqual(j.rows[0], {
        type: 21, typeWords: '视频', content: '测试内容', auditPlatform: 2, auditPlatformName: 'Content', auditPlatformWords: '内容审核',
        priority: true,
        reasons: [projectedReason({ otherFields: ['extraReasonKey'] }), projectedReason({ level: 1, levelName: 'Optional', levelWords: '可选修改' })],
        material: { id: MAT, relatedVideoId: '1000000000000000072', kind: 'video', videoId: 'v0200fake', awemeItemId: '7000000000000000001', images: null },
        productId: PROD, channel: null, awemeId: '9200000000000000001', auditId: '7200000000000000001',
        repair: { taskId: '7100000000000000001', state: 1, stateName: 'HasConfirmed', repairVideoId: 'v0200fixed' },
        otherFields: ['extraKey'],
    });
    assert.doesNotMatch(r.out, /example\.invalid/, 'no material or evidence URL in the projection');
    assert.match(j.rowShape, /unverified/);
    const rawRun = await run(['--id', A, '--raw'], fakeTransport(() => answer(entry([record()]))));
    assert.deepEqual(rawRun.json().rows, [record()], '--raw keeps the record as sent, URLs included');
});

test('the level is the REASON\'s: priority is true when one reason is 优先修改, false when none is, null without reasons; a level on the record itself is not read', () => {
    assert.equal(recordOf(record({ reasonDetails: [reason({ auditRecordEffectiveLevel: 1 }), reason()] }), 'x', 0).priority, true);
    assert.equal(recordOf(record({ reasonDetails: [reason({ auditRecordEffectiveLevel: 1 })] }), 'x', 0).priority, false);
    assert.equal(recordOf(record({ reasonDetails: [reason({ auditRecordEffectiveLevel: 0 })] }), 'x', 0).priority, false);
    assert.equal(recordOf(record({ reasonDetails: [] }), 'x', 0).priority, null);
    assert.equal(recordOf(record({ reasonDetails: undefined }), 'x', 0).priority, null);
    const onRecord = recordOf(record({ auditRecordEffectiveLevel: 2, reasonDetails: [reason({ auditRecordEffectiveLevel: 1 })] }), 'x', 0);
    assert.deepEqual([onRecord.priority, onRecord.otherFields, onRecord.level], [false, ['auditRecordEffectiveLevel'], undefined], 'named, never interpreted');
    assert.equal(PRIORITY_LEVEL, 2);
    const words = reasonOf(reason({ auditRecordEffectiveLevel: 0 }), 'x', 'r');
    assert.deepEqual([words.levelName, words.levelWords], ['Normar', null], 'the page tags only the two levels');
    const bare = reasonOf({}, 'x', 'r');
    assert.deepEqual(bare, { reason: null, detail: null, detailImages: null, suggestion: null, level: null, levelName: null, levelWords: null, auditCode: null, otherFields: [] });
    assert.equal(reasonOf(reason({ auditCode: 4242 }), 'x', 'r').auditCode, '4242');
    assert.equal(reasonOf(reason({}, { violationDetail: { text: '只有文字' } }), 'x', 'r').detailImages, null);
    assert.deepEqual(REASON_FIELDS, ['baseReasonDetail', 'auditRecordEffectiveLevel', 'auditCode']);
});

test('an image, an atlas, a channelled product, a bare record: what the cells would read, nothing invented — and the same keys every time', () => {
    const image = recordOf(record({ type: 20, auditContent: { imageMaterial: { images: [{ webUrl: 'u1' }], awemeItemId: 7 } } }), 'x', 0);
    assert.deepEqual([image.typeWords, image.material.kind, image.material.images, image.material.awemeItemId, image.material.videoId, image.content], ['图片', 'image', 1, '7', null, null]);
    const atlas = recordOf(record({ type: 41, auditContent: { imageMaterial: { images: [{}, {}], musicUrl: 'm' } } }), 'x', 0);
    assert.deepEqual([atlas.typeWords, atlas.material.kind, atlas.material.images], ['图文', 'atlas', 2]);
    const both = recordOf(record({ type: 41, auditContent: { videoMaterial: { videoId: 'v1' }, imageMaterial: { images: [{}] } } }), 'x', 0);
    assert.deepEqual([both.material.kind, both.material.videoId, both.material.images], ['video', 'v1', 1], 'the cell shows the video when there is one');
    const channelled = recordOf(record({ type: 121, channel: { channelId: '55', channelType: 2 } }), 'x', 0);
    assert.deepEqual([channelled.typeWords, channelled.channel], ['渠道品', { channelId: '55', channelType: 2 }]);
    assert.deepEqual(recordOf(record({ type: 121, channel: { channelId: '55', channelType: 0 } }), 'x', 0).channel, { channelId: '55', channelType: 0 }, 'a channel type of 0 is a type');
    assert.equal(recordOf(record({ type: 121, channel: { channelId: '55' } }), 'x', 0).channel.channelType, null);
    assert.equal(recordOf(record({ type: 121, channel: { channelId: '' } }), 'x', 0).typeWords, '商品', 'an empty channel id is not a channelled product');
    assert.equal(recordOf(record({ type: 121, channel: { channelId: 0 } }), 'x', 0).typeWords, '商品', 'nor is a number 0 (the cell\'s truthiness test)');
    const bare = recordOf({}, 'x', 0);
    assert.deepEqual(
        [bare.type, bare.typeWords, bare.content, bare.priority, bare.reasons, bare.repair, bare.awemeId, bare.auditId, bare.productId],
        [null, null, null, null, null, null, null, null, null],
    );
    assert.deepEqual(bare.material, { id: null, relatedVideoId: null, kind: null, videoId: null, awemeItemId: null, images: null }, 'no auditContent: the same keys, all null');
    assert.deepEqual(Object.keys(bare), Object.keys(recordOf(record(), 'x', 0)), 'a bare record has the keys of a full one');
    assert.equal(recordOf(record({ auditPlatform: 1 }), 'x', 0).auditPlatformWords, '广告审核');
    assert.deepEqual([1, 2, 0, 5].map((p) => recordOf(record({ auditPlatform: p }), 'x', 0).auditPlatformName), ['Ad', 'Content', 'Unknown', null]);
    assert.deepEqual([0, 5].map((p) => recordOf(record({ auditPlatform: p }), 'x', 0).auditPlatformWords), [null, null], 'the page words only the two reviews');
    assert.deepEqual([1, 2, 41, 121].map((t) => recordOf(record({ type: t }), 'x', 0).typeWords), ['计划', '商品', '图文', '商品']);
    assert.deepEqual([0, 1, 2, 6].map((s) => recordOf(record({ repairInfo: { repairStatus: s } }), 'x', 0).repair.stateName), ['FixCompleted', 'HasConfirmed', 'HasReplace', 'ApproveFail']);
    assert.equal(recordOf(record({ type: 999 }), 'x', 0).typeWords, null);
    assert.equal(recordOf(record({ productId: 81, legoMId: '' }), 'x', 0).productId, '81', 'a safe whole number is an id; "" is none');
    assert.deepEqual([ITEM_TYPE_WORDS[22], ITEM_TYPE_WORDS[31], ITEM_TYPE_WORDS[1001], REPAIR_STATES[6]], ['标题', '抖音号头像', '投放卡片', 'ApproveFail']);
    assert.equal(READ_FIELDS.length, 11);
    assert.equal(READ_FIELDS.includes('auditRecordEffectiveLevel'), false, 'the level is not a field of the record');
});

test('no records: an empty list, a missing entry and a missing auditRecords map are none — the missing ones say so, as the page reads them', async () => {
    const empty = (await run(['--id', A], fakeTransport(() => answer(entry([], { tasks: 0, ids: [] }))))).json();
    assert.deepEqual([empty.total, empty.returned, empty.complete, empty.rows, empty.note, empty.repairableTasks], [0, 0, true, [], undefined, 0]);
    const noEntry = (await run(['--id', A], fakeTransport(() => answer(undefined)))).json();
    assert.deepEqual([noEntry.total, noEntry.returned, noEntry.complete], [0, 0, true]);
    assert.match(noEntry.note, /no records for this plan/);
    const otherPlan = (await run(['--id', A], fakeTransport(() => answer(entry([record()]), '1000000000000000099')))).json();
    assert.deepEqual([otherPlan.returned, otherPlan.rows], [0, []], 'records under another plan id are not this plan\'s');
    assert.equal(empty.rowShape, undefined, 'no rows, no word about their shape');
    assert.equal(noEntry.rowShape, undefined);
    assert.equal(suggestionPage({ data: {} }, A, 'x').entry, 'absent');
    assert.deepEqual([suggestionPage({ data: {} }, A, 'x').total, suggestionPage(answer(undefined), A, 'x').total, suggestionPage({ data: { auditRecords: null } }, A, 'x').total], [0, 0, 0], 'no entry, no records: a total of 0');
    assert.equal(suggestionPage({ data: { auditRecords: { [A]: {} } } }, A, 'x').list.length, 0, 'an entry without its list is an empty list, as the page reads it');
    assert.equal(suggestionPage({ data: { auditRecords: { [A]: {} } } }, A, 'x').total, null, 'without paginations the total is unknown, not 0');
    // an entry without totalRepairableTasks / allRepairableTaskIDs: unknown (null), never an invented 0
    const unknown = suggestionPage({ data: { auditRecords: { [A]: { baseAuditRecords: [], paginations: { totalNum: '0' } } } } }, A, 'x');
    assert.deepEqual([unknown.repairableTasks, unknown.repairableTaskIds], [null, null]);
    // sent as null, they are as unknown as when they are left out
    const nulled = suggestionPage({ data: { auditRecords: { [A]: { baseAuditRecords: [], paginations: { totalNum: '0' }, totalRepairableTasks: null, allRepairableTaskIDs: null } } } }, A, 'x');
    assert.deepEqual([nulled.repairableTasks, nulled.repairableTaskIds], [null, null]);
    assert.deepEqual([suggestionPage(answer(entry([], { tasks: '3' })), A, 'x').repairableTasks, suggestionPage(answer(entry([], { tasks: 0 })), A, 'x').repairableTasks], [3, 0]);
    assert.equal(suggestionPage(answer(entry([], { tasks: '999999999999999' })), A, 'x').repairableTasks, 999999999999999, 'digits are a count as far as they are the platform\'s number exactly (15 of them)');
    const noTasks = (await run(['--id', A], fakeTransport(() => answer({ baseAuditRecords: [], paginations: { totalNum: 0 } })))).json();
    assert.deepEqual([noTasks.repairableTasks, noTasks.repairableTaskIds], [null, null]);
});

test('paging: Page from 1 to the platform\'s totalNum; --limit and --max-pages end it incomplete; a repeated first row is refused', async () => {
    const all = Array.from({ length: 25 }, (_, i) => record({ legoMId: String(1000000000000000100n + BigInt(i)) }));
    const handler = (req) => {
        const body = JSON.parse(req.body);
        const { Page, PageSize } = body.PageParams;
        return answer(entry(all.slice((Page - 1) * PageSize, Page * PageSize), { total: all.length }));
    };
    const fake = fakeTransport(handler);
    const r = await run(['--id', A], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [25, 25, true, 3]);
    assert.deepEqual(fake.sent.map((q) => JSON.parse(q.body).PageParams.Page), [1, 2, 3]);
    const limited = (await run(['--id', A, '--limit', '15'], fakeTransport(handler))).json();
    assert.deepEqual([limited.returned, limited.complete], [15, false]);
    assert.equal((await run(['--id', A, '--max-pages', '1'], fakeTransport(handler))).json().complete, false);
    const repeating = await run(['--id', A], fakeTransport(() => answer(entry(all.slice(0, 10), { total: 25 }))));
    assert.equal(repeating.code, 1);
    assert.match(repeating.err, /same first row/);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no rejection" — with or without --raw', async () => {
    const ok = (records) => answer(entry(records));
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data a list': { status_code: 0, message: 'ok', data: [] },
        'auditRecords a list': { status_code: 0, message: 'ok', data: { auditRecords: [] } },
        'entry text': answer('none'),
        'records an object': answer({ baseAuditRecords: {} }),
        'records false': answer({ baseAuditRecords: false }),
        'records zero': answer({ baseAuditRecords: 0 }),
        'records empty text': answer({ baseAuditRecords: '' }),
        'totalNum text': answer({ baseAuditRecords: [], paginations: { totalNum: 'many' } }),
        'totalNum negative': answer({ baseAuditRecords: [], paginations: { totalNum: -1 } }),
        'totalNum a fraction': answer({ baseAuditRecords: [], paginations: { totalNum: 1.5 } }),
        'totalNum digits above 2^53': answer({ baseAuditRecords: [], paginations: { totalNum: '99999999999999999999' } }),
        'totalNum a number above 2^53': answer({ baseAuditRecords: [], paginations: { totalNum: 2 ** 60 } }),
        'paginations a list': answer({ baseAuditRecords: [], paginations: [] }),
        'repairable tasks text': answer({ baseAuditRecords: [], totalRepairableTasks: 'three' }),
        'repairable tasks a fraction': answer({ baseAuditRecords: [], totalRepairableTasks: 1.5 }),
        'repairable tasks negative': answer({ baseAuditRecords: [], totalRepairableTasks: -1 }),
        'repairable tasks empty text': answer({ baseAuditRecords: [], totalRepairableTasks: '' }),
        'repairable tasks digits just above 2^53': answer({ baseAuditRecords: [], totalRepairableTasks: '9007199254740993' }),
        'repairable tasks digits far above 2^53': answer({ baseAuditRecords: [], totalRepairableTasks: '99999999999999999999' }),
        'repairable tasks a number above 2^53': answer({ baseAuditRecords: [], totalRepairableTasks: 2 ** 60 }),
        'task ids an object': answer({ baseAuditRecords: [], allRepairableTaskIDs: {} }),
        'record null': ok([null]),
        'record text': ok(['x']),
        'type text': ok([record({ type: '21' })]),
        'platform fraction': ok([record({ auditPlatform: 1.5 })]),
        'reasons text': ok([record({ reasonDetails: '测试' })]),
        'a reason that is text': ok([record({ reasonDetails: ['测试'] })]),
        'a reason that is null': ok([record({ reasonDetails: [null] })]),
        'reason level boolean': ok([record({ reasonDetails: [reason({ auditRecordEffectiveLevel: true })] })]),
        'reason level text': ok([record({ reasonDetails: [reason({ auditRecordEffectiveLevel: '2' })] })]),
        'reason base a list': ok([record({ reasonDetails: [reason({ baseReasonDetail: [] })] })]),
        'reason text a number': ok([record({ reasonDetails: [reason({}, { violationReason: 12 })] })]),
        'suggestion a list': ok([record({ reasonDetails: [reason({}, { modifySuggestions: ['a'] })] })]),
        'violation detail text': ok([record({ reasonDetails: [reason({}, { violationDetail: '测试' })] })]),
        'violation detail text a number': ok([record({ reasonDetails: [reason({}, { violationDetail: { text: 3 } })] })]),
        'evidence images an object': ok([record({ reasonDetails: [reason({}, { violationDetail: { images: {} } })] })]),
        'audit code an object': ok([record({ reasonDetails: [reason({ auditCode: {} })] })]),
        'content a list': ok([record({ auditContent: [] })]),
        'rejected text a number': ok([record({ auditContent: { content: 5 } })]),
        'video material a list': ok([record({ auditContent: { videoMaterial: [] } })]),
        'image material text': ok([record({ auditContent: { imageMaterial: 'x' } })]),
        'images an object': ok([record({ auditContent: { imageMaterial: { images: {} } } })]),
        'video id true': ok([record({ auditContent: { videoMaterial: { videoId: true } } })]),
        'aweme item id above 2^53': ok([record({ auditContent: { videoMaterial: { awemeItemId: 2 ** 60 } } })]),
        'material id above 2^53': ok([record({ legoMId: 2 ** 60 })]),
        'product id an object': ok([record({ productId: {} })]),
        'aweme id a list': ok([record({ showAnchorId: [] })]),
        'audit id false': ok([record({ auditId: false })]),
        'repair info text': ok([record({ repairInfo: 'done' })]),
        'repair state text': ok([record({ repairInfo: { repairStatus: '1' } })]),
        'repair task id a fraction': ok([record({ repairInfo: { taskId: 1.5 } })]),
        'channel a number': ok([record({ channel: 5 })]),
        'channel id a list': ok([record({ channel: { channelId: ['55'] } })]),
    };
    for (const [label, body] of Object.entries(broken)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run(['--id', A, ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, label);
            assert.equal(r.out, '', label);
            assertClosed(fake, label);
        }
    }
    // the message names the field and what it was (a text is shown cut to 20 characters, any other value by its kind)
    for (const [value, shown] of [['', '""'], ['three', '"three"'], ['9007199254740993', '"9007199254740993"'], ['9'.repeat(25), `"${'9'.repeat(20)}"`], [1.5, 'a number'], [-1, 'a number'], [2 ** 60, 'a number']]) {
        assert.throws(() => suggestionPage(answer({ baseAuditRecords: [], totalRepairableTasks: value }), A, 'x'), new RegExp(`"totalRepairableTasks" is ${shown}, not a count`), `totalRepairableTasks ${String(value)}`);
    }
});

test('a refusal is the platform\'s own error; login 77; a wall 76 with one request; usage errors before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40004, message: '计划不存在' }));
    const r = await run(['--id', A], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40004.*计划不存在/);
    assertClosed(refused);
    assert.equal((await run(['--id', A], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run(['--id', A], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [
        [], ['--id', ''], ['--id', 'x'], ['--id', `${A},1000000000000000002`], ['--id', A, '--material', MAT, '--product', PROD], ['--id', A, '--material', 'x'],
        ['--id', A, '--product', `${PROD},1000000000000000082`], ['--id', A, '--page-size', '30'], ['--id', A, '--page-size', '0'], ['--id', A, '--page-size', '200'],
        ['--id', A, '--limit', '0'], ['--id', A, '--aavid', 'x1'], ['--id', A, '--bogus'],
    ]) {
        const fake = fakeTransport(() => answer(entry([])));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    for (const argv of [[], ['--id', '']]) {
        assert.match((await run(argv, fakeTransport(() => answer(entry([]))))).err, /--id is required: the plan whose audit suggestions to read/, `${argv.join(' ')}: the missing id is named`);
    }
});

test('over HTTP the same POST goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer(entry([])));
    const r = await httpRun(['qianchuan', 'audit-suggestions', '--id', A, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    const posts = ok.calls.filter((c) => new URL(c.url).pathname === PATH);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].method, 'POST');
    assert.deepEqual(JSON.parse(posts[0].body).Objects, [{ Type: 1, ObjectID: A, AdId: A }]);
    const empty = fakeFetch((c) => (new URL(c.url).pathname === PATH ? new Response('', { status: 200, headers: { 'content-type': 'application/json' } }) : {}));
    const r2 = await httpRun(['qianchuan', 'audit-suggestions', '--id', A, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => new URL(c.url).pathname === PATH).length, 1);
});

test('--help says the scenes, the evidence grade, what is not offered and that the HTTP form is unsampled', async () => {
    const r = await runWith(['qianchuan', 'audit-suggestions', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan audit-suggestions — /);
    assert.match(r.out, /--material/);
    assert.match(r.out, /--product/);
    assert.match(r.out, /EVIDENCE GRADE B/);
    assert.match(r.out, /writes this tool does not offer/);
    assert.match(r.out, /HTTP form has not been sampled/);
});

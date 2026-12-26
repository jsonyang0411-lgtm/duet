// `aftersale-appeal` (appeal a ruling the platform made on an after-sales order — a liability duty) against a simulated platform. Read live 2026-10-13 and relied on: the list and the
// detail (no actions on a finished order). What a duty looks like — the rows of query_dutys, the reasons of query_guidance, the arbitration gray, the appeal's own answer — is the
// page code's: the account has no duty to appeal, so every shape below is the page's and every value is fictitious. Asserted: the requests the page sends (camelCase on the wire:
// the page calls these with transform false), that NOTHING is sent unless the gray is off, the duty is 「可申诉」 and the reason is one of the platform's, what is read back, and every
// outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/aftersale-appeal.mjs';
import { appealProblem, APPEAL_STATUS } from '../src/ark/aftersale-forms-write.mjs';
import {
    APPEAL_PATH, DUTIES_PATH, GREY_PATH, GUIDANCE_PATH, appealBody, appealOptions, dutiesBody, dutiesOf, greyBody, greyOf, guidanceBody, guidanceOf, judgeAppeal, observedAfter, previewBody,
} from '../src/ark/aftersale-appeal.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import {
    ID, LIST, PERSONAL_VALUES, PKG, T0, detailOf, detailPath, order, post, refused, rowOf, seq,
} from './support/aftersale-forms-platform.mjs';

const BASE = '/api/edith';
const WRITE_PATH = `${BASE}/governance/traction/batch_appeal`;
const DUTIES = `${BASE}/governance/traction/query_dutys`;
const GUIDANCE = `${BASE}/governance/traction/query_guidance`;
const GREY = `${BASE}/ark/violation/check_grey_status`;
const DETAIL = `GET returns_v3/${ID}`;
const BIZ = 'D900000000001';
const WORDS = '商家已按约定时间发货，物流单号可查';

const duty = (over = {}) => ({
    bizId: BIZ, id: 5001, status: 0, tagReason: '商家发货超时', appealDeadline: T0 + 7 * 86_400_000, platformRuleName: '发货时效规则', dutyTime: T0, orderId: PKG, skuIds: ['s1'],
    punishActions: [{ type: 1, desc: '赔付买家' }], ...over,
});
const GUIDANCE_DATA = { preAppealGuidanceDTO: { reasonList: ['商家无责', '证据不足'], appealGuidance: '请如实说明情况', statusName: '可申诉', tips: '申诉后平台将复核' }, appealCompensate: { tagId: 'TAG-1' }, appealDetails: [] };
const finished = (over = {}) => order({ status: 4, return_type: 1, refunded: true, refund_fee: 12.34, refund_status: 1, actions: undefined, ...over });

/**
 * The simulated platform: the list and the detail of one finished order, the gray, the duty list, the guidance of a duty and the one write. `effect` says what an appeal does:
 * 'appeal' (the duty goes to 1 申诉中 and the guidance carries the appeal), 'none' (ok and nothing), 'status-only' (the duty moves, the detail of the appeal is missing).
 */
function platform({ ord = finished(), grey = false, duties = [duty()], guidance = GUIDANCE_DATA, effect = 'appeal', lag = 0, answer, data, listRows, greyAnswer, dutiesAnswer, guidanceAnswer } = {}) {
    const st = { order: { ...ord }, duties: duties.map((d) => ({ ...d })), old: null, stale: 0, appeals: [], writes: [], reads: [] };
    st.guidance = JSON.parse(JSON.stringify(guidance));
    const handler = (r) => {
        if (r.pathname === LIST) {
            const rows = listRows ?? (r.query.keywords === ID ? [rowOf(st.order)] : []);
            return ok({ after_sales: rows, total_count: rows.length });
        }
        if (r.pathname === detailPath()) return ok(detailOf(st.order));
        if (r.pathname === GREY) { st.reads.push({ path: 'grey', body: r.body }); return greyAnswer ?? ok({ greyStatus: { arbitrationGreyStatus: grey } }); }
        if (r.pathname === DUTIES) {
            st.reads.push({ path: 'duties', body: r.body });
            const shown = st.stale > 0 ? st.old : st.duties;
            if (st.stale > 0) st.stale -= 1;
            return dutiesAnswer ?? ok({ dutyDtos: shown });
        }
        if (r.pathname === GUIDANCE) {
            st.reads.push({ path: 'guidance', body: r.body });
            return guidanceAnswer ?? ok(st.guidance);
        }
        if (r.method === 'POST' && r.pathname === WRITE_PATH) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = st.duties.map((d) => ({ ...d }));
            st.stale = lag;
            if (effect !== 'none') {
                for (const d of st.duties) if (r.body.compensateIds.includes(d.bizId)) d.status = 1;
                if (effect === 'appeal') st.guidance.appealDetails = [{ appealStatus: 1, summaryReason: r.body.summaryReason, appealReason: r.body.appealReason, appealTime: T0 + 9000 }];
            }
            return ok(data === undefined ? {} : data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ id: ID, duty: BIZ, reason: '商家无责', text: WORDS, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items?.[0], h, st: p.st };
};

// ════════ the pure parts ════════

test('appealOptions: the duty is the bizId; without --list it is required, with the words (at most 200); --list only reads', () => {
    assert.deepEqual(appealOptions({ duty: BIZ, reason: '商家无责', text: WORDS }), { duty: BIZ, reason: '商家无责', text: WORDS, list: false });
    assert.deepEqual(appealOptions({ duty: ['A1', BIZ], text: 'x' }), { duty: BIZ, reason: null, text: 'x', list: false }, 'the last of a repeated option');
    assert.deepEqual(appealOptions({ list: true }), { duty: null, reason: null, text: null, list: true });
    assert.deepEqual(appealOptions({ list: true, duty: BIZ }), { duty: BIZ, reason: null, text: null, list: true });
    for (const [o, re] of [
        [{ text: 'x' }, /--duty <bizId> is required/], [{ duty: 'a b', text: 'x' }, /--duty takes the duty's id/], [{ duty: '', text: 'x' }, /--duty takes the duty's id/], [{ duty: 'x'.repeat(65), text: 'x' }, /--duty takes the duty's id/],
        [{ duty: BIZ }, /--text is required/], [{ duty: BIZ, text: '  ' }, /--text is required/], [{ duty: BIZ, text: '字'.repeat(201) }, /at most 200/],
        [{ duty: BIZ, text: 'x', reason: '' }, /--reason takes one of/], [{ duty: BIZ, text: 'x', reason: 'r'.repeat(101) }, /--reason takes one of/],
        [{ list: true, reason: 'x' }, /--list only reads the duties; --reason belongs to the appeal itself/], [{ list: true, text: 'x' }, /--list only reads the duties; --text belongs to the appeal itself/],
    ]) assert.throws(() => appealOptions(o), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    assert.equal(appealOptions({ duty: BIZ, text: '字'.repeat(200) }).text.length, 200);
    assert.equal(appealOptions({ duty: BIZ, text: 'x', reason: 'r'.repeat(100) }).reason.length, 100, 'a reason of 100 characters is the box\'s limit, allowed');
});

test('the requests are the page\'s, camelCase (transform false): the gray, the duties, the guidance and the appeal key for key', () => {
    assert.deepEqual(greyBody(), { scene: ['arbitrationGreyStatus'] });
    assert.deepEqual(dutiesBody(ID, PKG), { entityId: ID, orderId: PKG });
    assert.deepEqual(guidanceBody(BIZ, PKG), { compensateId: BIZ, channel: 2, orderId: PKG });
    const b = appealBody({ reason: '商家无责', packageId: PKG, bizId: BIZ, text: WORDS });
    assert.deepEqual(b, { summaryReason: '商家无责', orderId: PKG, compensateIds: [BIZ], appealReason: WORDS, channel: 2, sourceType: 'pc-aftersale', appealType: '1', attchs: [] });
    assert.deepEqual(Object.keys(b), ['summaryReason', 'orderId', 'compensateIds', 'appealReason', 'channel', 'sourceType', 'appealType', 'attchs']);
    assert.deepEqual(previewBody({ reason: null, text: WORDS, duty: BIZ }), { summaryReason: null, orderId: null, compensateIds: [BIZ], appealReason: WORDS, channel: 2, sourceType: 'pc-aftersale', appealType: '1', attchs: [] });
    assert.deepEqual([DUTIES_PATH, GUIDANCE_PATH, APPEAL_PATH, GREY_PATH], ['edith:/governance/traction/query_dutys', 'edith:/governance/traction/query_guidance', 'edith:/governance/traction/batch_appeal', 'edith:/ark/violation/check_grey_status']);
});

test('dutiesOf: the list is read under either nesting (and either spelling), typed where the page reads it; no list is "no duties" and said; a changed shape is refused', () => {
    const r = dutiesOf({ dutyDtos: [duty(), duty({ bizId: 'D2', status: 1, tagReason: null, skuIds: undefined, punishActions: undefined })] });
    assert.deepEqual([r.listForm, r.rows.length], ['dutyDtos', 2]);
    assert.deepEqual(r.rows[0], {
        bizId: BIZ, status: 0, statusName: '可申诉', id: 5001, tagReason: '商家发货超时', appealDeadline: T0 + 7 * 86_400_000, platformRuleName: '发货时效规则', dutyTime: T0, orderId: PKG,
        skuCount: 1, punish: [{ type: 1, desc: '赔付买家' }],
    });
    assert.deepEqual([r.rows[1].statusName, r.rows[1].tagReason, r.rows[1].skuCount, r.rows[1].punish], ['申诉中', null, null, []]);
    assert.equal(dutiesOf({ data: { dutyDtos: [duty()] } }).rows.length, 1, 'nested once more');
    assert.equal(dutiesOf({ duty_dtos: [{ biz_id: 'D3', status: 2, tag_reason: 'x', punish_actions: [{ type: 2, desc: 'y' }] }] }).rows[0].punish[0].desc, 'y', 'the wire may be snake_case');
    assert.deepEqual(dutiesOf({}), { rows: [], listForm: 'no dutyDtos key (read as no duties, as the page does)' });
    assert.deepEqual(dutiesOf({ dutyDtos: null }).rows, []);
    // a list key that holds something that is not a list is a changed answer, not "no duties" — whatever falsy thing it is
    for (const odd of [0, '', false]) assert.throws(() => dutiesOf({ dutyDtos: odd }), (e) => mismatch(e) && /dutyDtos is not a list/.test(e.message), JSON.stringify(odd));
    assert.throws(() => dutiesOf({ dutyDtos: [duty(), 5] }), (e) => mismatch(e) && /duty 2 is not an object/.test(e.message));
    assert.equal(dutiesOf({ dutyDtos: [duty({ bizId: 77 })] }).rows[0].bizId, '77', 'a whole-number id is a text id');
    assert.equal(dutiesOf({ dutyDtos: [duty({ bizId: 1 })] }).rows[0].bizId, '1', 'the smallest whole-number id');
    // a 0 the platform states is kept as 0, never turned into "not stated"
    const zero = dutiesOf({ dutyDtos: [duty({ id: 0, appealDeadline: 0, punishActions: [{ type: 0, desc: '无' }] })] }).rows[0];
    assert.deepEqual([zero.id, zero.appealDeadline, zero.punish], [0, 0, [{ type: 0, desc: '无' }]]);
    assert.equal(dutiesOf({ dutyDtos: [duty({ status: 99 })] }).rows[0].statusName, null, 'a status the table does not name is not named');
    for (const [bad, why] of [
        [undefined, 'no data'], [null, 'null data'], [[], 'a list'], [{ dutyDtos: 'x' }, 'dutyDtos as text'], [{ dutyDtos: [5] }, 'a row that is a number'], [{ dutyDtos: [duty({ bizId: undefined })] }, 'no bizId'],
        [{ dutyDtos: [duty({ bizId: '' })] }, 'an empty bizId'], [{ dutyDtos: [duty({ bizId: 'a b' })] }, 'a bizId with a space'], [{ dutyDtos: [duty(), duty()] }, 'a duty listed twice'],
        [{ dutyDtos: [duty({ status: '0' })] }, 'a status that is text'], [{ dutyDtos: [duty({ status: undefined })] }, 'no status'], [{ dutyDtos: [duty({ tagReason: 5 })] }, 'tagReason a number'],
        [{ dutyDtos: [duty({ punishActions: {} })] }, 'punishActions an object'], [{ dutyDtos: [duty({ skuIds: 'x' })] }, 'skuIds text'], [{ dutyDtos: [duty({ appealDeadline: {} })] }, 'a deadline that is an object'],
    ]) assert.throws(() => dutiesOf(bad), mismatch, why);
});

test('guidanceOf: the reasons (texts), the platform\'s words, the tag and the earlier appeals; absent parts are null / empty, changed ones are refused', () => {
    const g = guidanceOf({ ...GUIDANCE_DATA, appealDetails: [{ appealStatus: 1, summaryReason: '商家无责', appealReason: '说明', appealTime: 1 }, 'x'] });
    assert.deepEqual([g.reasons, g.guidance, g.statusName, g.tips, g.tagId], [['商家无责', '证据不足'], '请如实说明情况', '可申诉', '申诉后平台将复核', 'TAG-1']);
    assert.deepEqual(g.details, [{ appealStatus: 1, summaryReason: '商家无责', appealReason: '说明' }], 'a detail that is not an object is dropped');
    const none = guidanceOf({});
    assert.deepEqual([none.reasons, none.guidance, none.tagId, none.details], [null, null, null, []]);
    assert.deepEqual(guidanceOf({ pre_appeal_guidance_d_t_o: { reason_list: ['a'] } }).reasons, ['a'], 'snake_case');
    assert.deepEqual(guidanceOf({ preAppealGuidanceDTO: { reasonList: [] } }).reasons, []);
    // a status of 0 is a status
    assert.deepEqual(guidanceOf({ appealDetails: [{ appealStatus: 0, summaryReason: 'a', appealReason: 'b' }] }).details, [{ appealStatus: 0, summaryReason: 'a', appealReason: 'b' }]);
    for (const [bad, why] of [
        [undefined, 'no data'], [[], 'a list'], [{ preAppealGuidanceDTO: [] }, 'the DTO a list'], [{ preAppealGuidanceDTO: '' }, 'the DTO an empty text'], [{ preAppealGuidanceDTO: 0 }, 'the DTO a zero'], [{ preAppealGuidanceDTO: { reasonList: 'x' } }, 'reasons text'], [{ preAppealGuidanceDTO: { reasonList: [1] } }, 'a reason that is a number'],
        [{ preAppealGuidanceDTO: { reasonList: [''] } }, 'an empty reason'], [{ appealCompensate: 'x' }, 'compensate text'], [{ appealDetails: {} }, 'details an object'],
    ]) assert.throws(() => guidanceOf(bad), mismatch, why);
});

test('greyOf: the gray is a boolean; a missing one is a changed answer, never "off"', () => {
    assert.equal(greyOf({ greyStatus: { arbitrationGreyStatus: true } }), true);
    assert.equal(greyOf({ greyStatus: { arbitrationGreyStatus: false } }), false);
    for (const bad of [undefined, null, {}, { greyStatus: null }, { greyStatus: {} }, { greyStatus: { arbitrationGreyStatus: 'true' } }, { greyStatus: { arbitrationGreyStatus: 1 } }]) {
        assert.throws(() => greyOf(bad), mismatch, JSON.stringify(bad));
    }
});

test('judgeAppeal: the arbitration route, a missing duty, a duty that is not 可申诉, no reasons, the reason chosen or taken (exactly one) or refused — and the request when all hold', () => {
    const inputs = appealOptions({ duty: BIZ, text: WORDS, reason: '商家无责' });
    const duties = dutiesOf({ dutyDtos: [duty()] }).rows;
    const guidance = guidanceOf(GUIDANCE_DATA);
    const j = judgeAppeal({ inputs, arbitration: false, duties, guidance, packageId: PKG });
    assert.equal(j.conflict, undefined);
    assert.deepEqual(j.page, appealBody({ reason: '商家无责', packageId: PKG, bizId: BIZ, text: WORDS }));
    assert.deepEqual(j.requested, { dutyStatus: 1, summaryReason: '商家无责', appealReason: WORDS });
    assert.deepEqual(j.unverifiable, []);
    assert.deepEqual(j.info, { bizId: BIZ, tagReason: '商家发货超时', statusBefore: 0, statusBeforeName: '可申诉', reason: '商家无责', guidance: true, words: { characters: [...WORDS].length } });
    // the gray first
    assert.match(judgeAppeal({ inputs, arbitration: true, duties, guidance, packageId: PKG }).conflict, /arbitrationGreyStatus is true.*「查看仲裁」/);
    // the duty
    assert.match(judgeAppeal({ inputs, arbitration: false, duties: [], guidance: null, packageId: PKG }).conflict, /has no duty D900000000001 \(it has none\)/);
    const others = dutiesOf({ dutyDtos: [duty({ bizId: 'D2', status: 1 }), duty({ bizId: 'D3', status: 99 })] }).rows;
    assert.match(judgeAppeal({ inputs, arbitration: false, duties: others, guidance: null, packageId: PKG }).conflict, /its duties: D2 申诉中, D3 status 99/);
    for (const [status, name] of [[1, '申诉中'], [2, '申诉成功'], [3, '申诉失败'], [4, '补充申诉超时'], [5, '可补充申诉'], [6, '超时未申诉'], [100, '不可申诉']]) {
        const c = judgeAppeal({ inputs, arbitration: false, duties: dutiesOf({ dutyDtos: [duty({ status })] }).rows, guidance, packageId: PKG }).conflict;
        assert.match(c, new RegExp(`is 「${name}」 \\(status ${status}\\); the page offers 「发起申诉」 only for 「可申诉」 \\(status 0\\)`), name);
    }
    assert.equal(Object.keys(APPEAL_STATUS).length, 8);
    // the guidance was not read: a bug, not a state
    assert.throws(() => judgeAppeal({ inputs, arbitration: false, duties, guidance: null, packageId: PKG }), (e) => mismatch(e) && /was not read/.test(e.message));
    // the reasons
    assert.match(judgeAppeal({ inputs, arbitration: false, duties, guidance: guidanceOf({}), packageId: PKG }).conflict, /lists no appeal reason for duty D900000000001 \(preAppealGuidanceDTO.reasonList is absent\)/);
    assert.match(judgeAppeal({ inputs, arbitration: false, duties, guidance: guidanceOf({ preAppealGuidanceDTO: { reasonList: [] } }), packageId: PKG }).conflict, /reasonList is empty/);
    const free = appealOptions({ duty: BIZ, text: WORDS });
    assert.match(judgeAppeal({ inputs: free, arbitration: false, duties, guidance, packageId: PKG }).conflict, /--reason is required: one of the platform's reasons for this duty: 商家无责 \/ 证据不足/);
    assert.match(judgeAppeal({ inputs: appealOptions({ duty: BIZ, text: WORDS, reason: '别的原因' }), arbitration: false, duties, guidance, packageId: PKG }).conflict, /--reason "别的原因" is not one of the platform's reasons/);
    const single = judgeAppeal({ inputs: free, arbitration: false, duties, guidance: guidanceOf({ preAppealGuidanceDTO: { reasonList: ['唯一原因'] } }), packageId: PKG });
    assert.equal(single.page.summaryReason, '唯一原因', 'the page selects the one reason by itself');
    assert.equal(single.info.guidance, false, 'no guidance text');
});

test('observedAfter: the duty\'s status and the appeal\'s reason and words; a field the platform does not state is left out (never read as a match)', () => {
    const duties = dutiesOf({ dutyDtos: [duty({ status: 1 })] }).rows;
    const g = guidanceOf({ ...GUIDANCE_DATA, appealDetails: [{ appealStatus: 1, summaryReason: '商家无责', appealReason: WORDS }] });
    assert.deepEqual(observedAfter({ duties, guidance: g, bizId: BIZ }), { dutyStatus: 1, summaryReason: '商家无责', appealReason: WORDS });
    assert.deepEqual(observedAfter({ duties, guidance: guidanceOf(GUIDANCE_DATA), bizId: BIZ }), { dutyStatus: 1 });
    assert.deepEqual(observedAfter({ duties: [], guidance: null, bizId: BIZ }), {});
    assert.deepEqual(observedAfter({ duties, guidance: guidanceOf({ appealDetails: [{ appealStatus: 1 }] }), bizId: BIZ }), { dutyStatus: 1 });
});

// ════════ the registry ════════

test('the registry: the body is the page\'s camelCase — one duty, channel 2, "pc-aftersale", "1", no attachment, the words — and nothing else; the continue flags and the other pages\' constants are refused', () => {
    const good = appealBody({ reason: '商家无责', packageId: PKG, bizId: BIZ, text: WORDS });
    assert.equal(assertWriteRequest(post(WRITE_PATH, good), 'aftersale.appeal.submit').id, 'aftersale.appeal.submit');
    assert.equal(assertWriteRequest(post(WRITE_PATH, JSON.stringify(good)), 'aftersale.appeal.submit').id, 'aftersale.appeal.submit');
    assert.equal(assertWriteRequest(post(WRITE_PATH, { ...good, compensateIds: [123] }), 'aftersale.appeal.submit').id, 'aftersale.appeal.submit', 'a whole-number id');
    const cases = [
        [{ ...good, channel: 1 }, /channel must be 2/, 'another channel'], [{ ...good, channel: '2' }, /channel must be 2/, 'a text channel'], [{ ...good, sourceType: 'pc-kf' }, /sourceType must be "pc-aftersale"/, 'the customer-service page'],
        [{ ...good, appealType: '2' }, /appealType must be "1"/, 'the other appeal type'], [{ ...good, appealType: 1 }, /appealType must be "1"/, 'a number'], [{ ...good, attchs: [{ url: 'x' }] }, /attchs must be \[\]/, 'an attachment'],
        [{ ...good, compensateIds: [] }, /exactly one duty id/, 'no duty'], [{ ...good, compensateIds: [BIZ, 'D2'] }, /exactly one duty id/, 'a batch'], [{ ...good, compensateIds: [BIZ.slice(0, 3) + ' x'] }, /exactly one duty id/, 'a bad id'],
        [{ ...good, compensateIds: BIZ }, /exactly one duty id/, 'not a list'], [{ ...good, compensateIds: [0] }, /exactly one duty id/, 'zero'],
        [{ ...good, summaryReason: '' }, /summaryReason must be one of the reasons/, 'no reason'], [{ ...good, summaryReason: null }, /summaryReason must be/, 'a null reason (the preview\'s)'],
        [{ ...good, orderId: null }, /orderId must be the order's package id/, 'a null order (the preview\'s)'], [{ ...good, orderId: 'a b' }, /orderId must be/, 'a bad order id'],
        [{ ...good, appealReason: ' ' }, /appealReason must be the words/, 'blank words'], [{ ...good, appealReason: 'x'.repeat(201) }, /at most 200 characters/, 'over 200'],
        [{ ...good, ignoreWarning: true }, /continue \/ bypass flag/, 'a flag'], [{ ...good, force: false }, /continue \/ bypass flag/, 'force, even false'],
        [{ ...good, extra: 1 }, /the body carries extra, which the page's appeal form never sends/, 'an extra key'], [{ ...good, summary_reason: 'x' }, /the body carries summary_reason/, 'snake_case beside camelCase'],
        [Object.fromEntries(Object.entries(good).filter(([k]) => k !== 'attchs')), /attchs is missing/, 'no attachment list'],
        [{ summary_reason: '商家无责', order_id: PKG, compensate_ids: [BIZ], appeal_reason: WORDS, channel: 2, source_type: 'pc-aftersale', appeal_type: '1', attchs: [] }, /the body carries summary_reason/, 'all snake_case (the wire is camelCase)'],
    ];
    for (const [body, re, why] of cases) assert.throws(() => assertWriteRequest(post(WRITE_PATH, body), 'aftersale.appeal.submit'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${WRITE_PATH}` }, 'aftersale.appeal.submit'), refused);
    assert.throws(() => assertWriteRequest(post(WRITE_PATH, '[1]'), 'aftersale.appeal.submit'), refused);
    assert.throws(() => assertWriteRequest(post(DUTIES, good), 'aftersale.appeal.submit'), refused, 'another path under this id');
    assert.equal(appealProblem(good), null);
});

test('the registry entry: money, no undo, read by aftersale-appeal; the three reads are registered reads and the appeal is not; the evidence names the page code', () => {
    const e = writeEntry('aftersale.appeal.submit');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], ['money', null, 'aftersale-appeal', null, 'POST', WRITE_PATH]);
    assert.deepEqual(e.keys, ['summaryReason', 'orderId', 'compensateIds', 'appealReason', 'channel', 'sourceType', 'appealType', 'attchs']);
    assert.equal(typeof e.check, 'function');
    assert.match(e.note, /没有撤销/);
    assert.match(e.evidence, /74240/);
    assert.equal(isReadRequest('POST', WRITE_PATH, JSON.stringify(appealBody({ reason: 'r', packageId: PKG, bizId: BIZ, text: 't' }))), false);
    assert.equal(isReadRequest('POST', DUTIES, JSON.stringify(dutiesBody(ID, PKG))), true);
    assert.equal(isReadRequest('POST', GUIDANCE, JSON.stringify(guidanceBody(BIZ, PKG))), true);
    assert.equal(isReadRequest('POST', GREY, JSON.stringify(greyBody())), true);
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.appeal.submit']);
});

// ════════ the command ════════

test('preview: the exact request (the package id and the reason are read at --execute), nothing read, nothing sent', async () => {
    const x = await run({}, {});
    assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', 'aftersale.appeal.submit', 'money', null, 0]);
    assert.deepEqual(x.it.request.body, { summaryReason: '商家无责', orderId: null, compensateIds: [BIZ], appealReason: WORDS, channel: 2, sourceType: 'pc-aftersale', appealType: '1', attchs: [] }, 'the words are the seller\'s own');
    assert.match(x.r.reaches, /about a ruling that costs the seller money or standing/);
    assert.match(x.r.note, /nothing was read or sent.*cannot be withdrawn/s);
});

test('execute: list, detail, gray, duties, guidance, ONE POST with the page\'s bytes, detail, duties and guidance again → VERIFIED_SUCCESS with the duty 申诉中 and the appeal\'s words read back', async () => {
    const { r, it, h, st, out } = await run({ execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, 'POST ark/violation/check_grey_status', 'POST governance/traction/query_dutys', 'POST governance/traction/query_guidance', 'POST governance/traction/batch_appeal',
        DETAIL, 'POST governance/traction/query_dutys', 'POST governance/traction/query_guidance']);
    assert.deepEqual(st.reads.map((x) => x.body), [{ scene: ['arbitrationGreyStatus'] }, { entityId: ID, orderId: PKG }, { compensateId: BIZ, channel: 2, orderId: PKG }, { entityId: ID, orderId: PKG }, { compensateId: BIZ, channel: 2, orderId: PKG }]);
    assert.equal(h.seen[0].search, `?page=1&number=20&keywords=${ID}&goods_source[]=1&goods_source[]=2&sort=deadline_for_sort_v1&order=asc`, 'the list request is the page\'s, one page of 20');
    const sent = h.seen.find((s) => s.pathname === WRITE_PATH);
    assert.equal(sent.rawBody, JSON.stringify({ summaryReason: '商家无责', orderId: PKG, compensateIds: [BIZ], appealReason: WORDS, channel: 2, sourceType: 'pc-aftersale', appealType: '1', attchs: [] }));
    assert.equal('bill-type' in sent.headers, false);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, ID, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['dutyStatus', 'summaryReason', 'appealReason']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified, it.readBack.cannotVerify ?? []], [[], [], []]);
    assert.deepEqual(it.state.duty, { before: { status: 0, statusName: '可申诉' }, after: { bizId: BIZ, status: 1, statusName: '申诉中' } });
    assert.deepEqual(it.state.appeal, { appealStatus: 1 });
    assert.equal('undo' in it, false);
    assert.equal(it.recheck, undefined);
    assert.equal(h.notes.some((n) => /\[CONFIRM\] R9000000000000001: appeal duty D900000000001 \(商家发货超时\) — reason "商家无责" — to the platform; it cannot be withdrawn/.test(n)), true);
});

test('the single reason is taken as the page does; with several and no --reason nothing is sent', async () => {
    const one = await run({ reason: undefined, execute: true }, { guidance: { ...GUIDANCE_DATA, preAppealGuidanceDTO: { reasonList: ['唯一原因'] } } });
    assert.equal(one.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(one.st.writes[0].body.summaryReason, '唯一原因');
    const many = await run({ reason: undefined, execute: true }, {});
    assert.deepEqual([many.it.outcome, many.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(many.it.detail, /--reason is required: one of the platform's reasons for this duty: 商家无责 \/ 证据不足/);
});

test('nothing is sent unless the arbitration route is off, the duty is the order\'s and 可申诉, and the reason is the platform\'s: STATE_CONFLICT, no POST, and nothing else is read once the answer is known', async () => {
    const cases = [
        [{}, { grey: true }, /arbitrationGreyStatus is true/, ['GET returns/v3', DETAIL, 'POST ark/violation/check_grey_status'], 'the arbitration route'],
        [{}, { duties: [] }, /has no duty D900000000001 \(it has none\)/, ['GET returns/v3', DETAIL, 'POST ark/violation/check_grey_status', 'POST governance/traction/query_dutys'], 'no duties'],
        [{}, { duties: [duty({ bizId: 'D2' })] }, /its duties: D2 可申诉/, null, 'another duty'],
        [{}, { duties: [duty({ status: 1 })] }, /is 「申诉中」 \(status 1\)/, ['GET returns/v3', DETAIL, 'POST ark/violation/check_grey_status', 'POST governance/traction/query_dutys'], 'already being appealed'],
        [{}, { duties: [duty({ status: 100 })] }, /is 「不可申诉」/, null, 'not appealable'],
        [{ reason: '没有这个原因' }, {}, /--reason "没有这个原因" is not one of the platform's reasons/, null, 'a reason that is not listed'],
        [{}, { guidance: { ...GUIDANCE_DATA, preAppealGuidanceDTO: { reasonList: [] } } }, /lists no appeal reason/, null, 'no reasons'],
        [{}, { listRows: [] }, /the after-sales list has no order R9000000000000001/, ['GET returns/v3'], 'unknown id'],
        [{}, { listRows: [{ ...rowOf(finished()), status: 2 }] }, /list row and the detail disagree on status/, ['GET returns/v3', DETAIL], 'row and detail disagree'],
    ];
    for (const [opts, cfg, re, wantSeq, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        if (wantSeq) assert.deepEqual(seq(h), wantSeq, why);
        assert.equal(h.seen.some((s) => s.method === 'POST' && s.pathname === WRITE_PATH), false, why);
    }
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a gray that is not a boolean, a duty list that is not a list, a duty with no id, guidance reasons that are not texts', async () => {
    const cases = [
        [{ greyAnswer: ok({ greyStatus: {} }) }, /arbitrationGreyStatus is not a boolean/],
        [{ greyAnswer: ok({}) }, /has no greyStatus/],
        [{ dutiesAnswer: ok({ dutyDtos: 'x' }) }, /dutyDtos is not a list/],
        [{ dutiesAnswer: ok({ dutyDtos: [{ status: 0 }] }) }, /has no bizId/],
        [{ guidanceAnswer: ok({ preAppealGuidanceDTO: { reasonList: [1] } }) }, /reason_list is not a list of texts/],
        [{ ord: order({ status: 4, actions: undefined, update_at: 'x' }) }, /update_at/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], JSON.stringify(cfg).slice(0, 70));
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with what was seen, the reads repeated without re-sending; a duty that moved without the appeal\'s details is partly verified; a lagging read is read again', async () => {
    const none = await run({ execute: true }, { effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode, none.h.sleeps, none.r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, [2000, 2000, 2000], 'UNCERTAIN']);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'dutyStatus', requested: 1, observed: 0 }]);
    assert.match(none.it.detail, /read back differently: dutyStatus/);
    assert.match(none.it.recheck, /^xhs aftersale-appeal --id R9000000000000001 --list .* read before sending anything again/);
    assert.equal('undo' in none.it, false);
    const partial = await run({ execute: true }, { effect: 'status-only' });
    assert.equal(partial.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(partial.it.readBack.matched, ['dutyStatus']);
    assert.deepEqual(partial.it.readBack.unverified.map((u) => u.field ?? u), ['summaryReason', 'appealReason']);
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, [2000, 2000]]);
});

test('the platform\'s no — at the top (FAILED, one request, no undo), inside an ok answer read back all the same, as a second confirmation (its words shown, nothing pressed)', async () => {
    const top = await run({ execute: true }, { answer: { code: -1, success: false, msg: '已超过申诉时效' } });
    assert.deepEqual([top.it.outcome, top.out.exitCode, top.st.writes.length], ['FAILED', 1, 1]);
    assert.match(top.it.detail, /the platform said no: 已超过申诉时效/);
    assert.equal('undo' in top.it, false);
    const inner = await run({ execute: true }, { effect: 'none', data: { success: false, message: '不可重复申诉' } });
    assert.equal(inner.it.outcome, 'FAILED');
    assert.match(inner.it.detail, /refused the object: 不可重复申诉; the read-back shows the requested state was not reached/);
    const dialog = await run({ execute: true }, { answer: { code: 0, success: false, msg: 'ok', data: { reject_dialog: { title: '提示', content: '请确认申诉', operations: [{ code: 'GO', text: '继续' }] } } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation — reject_dialog: 提示 — 请确认申诉; this tool does not press 继续/);
    assert.equal(dialog.st.writes.length, 1);
});

test('--list reads the order\'s duties and which can be appealed; it writes nothing and takes no --execute; an unknown order is said; the arbitration route is said', async () => {
    const p = platform({ duties: [duty(), duty({ bizId: 'D2', status: 1 }), duty({ bizId: 'D3', status: 100 })] });
    const h = harness(p.handler);
    const out = await cmd.run({ id: ID, list: true }, h.ctx);
    assert.equal(out.exitCode, 0);
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, 'POST ark/violation/check_grey_status', 'POST governance/traction/query_dutys']);
    assert.deepEqual([out.result.listed, out.result.arbitrationRoute, out.result.duties.count, out.result.duties.listForm], [true, false, 3, 'dutyDtos']);
    assert.deepEqual(out.result.duties.rows.map((d) => [d.bizId, d.statusName, d.appealable]), [[BIZ, '可申诉', true], ['D2', '申诉中', false], ['D3', '不可申诉', false]]);
    assert.match(out.result.note, /appealable = status 0/);
    assert.equal(p.st.writes.length, 0);
    // the arbitration route: nothing is appealable in the page
    const g = platform({ grey: true });
    const gh = harness(g.handler);
    const gout = await cmd.run({ id: ID, list: true, execute: true }, gh.ctx);
    assert.equal(gout.result.duties.rows[0].appealable, false);
    assert.match(gout.result.note, /arbitration page: the page shows 「查看仲裁」 and no in-page appeal exists/);
    assert.equal(g.st.writes.length, 0);
    // an unknown order
    const u = platform({ listRows: [] });
    const uh = harness(u.handler);
    const uout = await cmd.run({ id: ID, list: true }, uh.ctx);
    assert.deepEqual([uout.exitCode, uout.result.listed], [1, false]);
    assert.match(uout.result.problem, /has no order R9000000000000001/);
    assert.deepEqual(seq(uh), ['GET returns/v3']);
});

test('a login that ended stops the run (exit 77) and no second request goes out', async () => {
    const p = platform({});
    const seen = [];
    const { HttpTransport } = await import('../src/http.mjs');
    const { session, NOW } = await import('./support/http-harness.mjs');
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (r.method === 'POST' && u.pathname === WRITE_PATH) return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, duty: BIZ, reason: '商家无责', text: WORDS, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(seen.filter((s) => s === `POST ${WRITE_PATH}`).length, 1);
});

test('no personal data in any result (the buyer\'s fields of the list row and the detail); every request is made as fulfillmentaftersaleark', async () => {
    const runs = [await run({}, {}), await run({ execute: true }, {}), await run({ execute: true }, { grey: true }), await run({ execute: true }, { effect: 'none' })];
    const p = platform({});
    const lh = harness(p.handler);
    runs.push({ r: (await cmd.run({ id: ID, list: true }, lh.ctx)).result });
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...PERSONAL_VALUES, 'Item 1 Alpha', 'ORD0001']) assert.equal(text.includes(v), false, v);
    }
    const p2 = platform({});
    const h = harness(p2.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    await cmd.run({ id: ID, duty: BIZ, reason: '商家无责', text: WORDS, execute: true }, h.ctx);
    assert.ok(apps.length >= 8);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { duty: undefined }, { duty: 'a b' }, { text: undefined }, { text: '字'.repeat(201) }, { reason: '' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, duty: BIZ, reason: 'x', text: 'x', ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        h.ctx.env = via.env;
        await assert.rejects(() => cmd.run({ id: ID, duty: BIZ, reason: 'x', text: 'x', execute: true, ...via.opts }, h.ctx), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-appeal'], ['aftersale-appeal', '--id', ID], ['aftersale-appeal', '--id', ID, '--duty', BIZ], ['aftersale-appeal', '--id', ID, '--list', '--text', 'x'],
            ['aftersale-appeal', '--id', ID, '--duty', BIZ, '--text', 'x', '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-appeal', '--id', ID, '--duty', BIZ, '--reason', '商家无责', '--text', '说明'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body.compensateIds, [BIZ]);
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-appeal', '--id', ID, '--duty', BIZ, '--text', 'x', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-appeal /);
        assert.match((await cli(['aftersale-appeal', '--help'], {})).stdout, /--duty <bizId>/);
    } finally { await chrome.close(); }
});

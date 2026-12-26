// aftersale-negotiation against a simulated platform that copies what the real one answered on 2026-10-13 (docs/VALIDATION.md §三十五), on returns that are all FINISHED or CANCELLED:
// the reject reasons and the guidance are answered for them as for an open one, the scene template is `{success: true, error_code: 0}` with no list, the recommendation is an answer
// with no `data`, the negotiation reasons depend on the return type, the express dictionary is a plain list — and NONE of them names the return it was asked about. Values are made up.
// What is asserted is what the command sends (method, path, query, body, signing), what it returns or refuses, and what it leaves out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { READ_POSTS, isReadRequest } from '../src/read-guard.mjs';
import {
    CARGO_STATUS, DEFAULT_VIEWS, NEGOTIATION_PATHS, REJECT_REASON_TYPE, SCENE_TYPES, VIEWS, companiesOf, guidanceBody, guidanceOf, isPerReturn, negotiateOptions, negotiateReasonsBody,
    GUIDANCE_REFUSAL, NO_GUIDANCE_TYPE, negotiateReasonsFilters, negotiateReasonsOf, noGuidance, reasonsVsGuidance, recommendBody, recommendOf, rejectReasonTypeOf, rejectReasonsOf, rejectReasonsPath, rejectReasonsQuery, scenesOf, scenesQuery, viewsOf,
} from '../src/ark/aftersale-negotiation.mjs';
import { GATE_KEYS, RETURN_IDS_MAX, gatesOf, lookupPath, pickReturns, returnIdsOf } from '../src/ark/aftersale-lookup.mjs';
import * as cmd from '../src/commands/aftersale-negotiation.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── fixtures ──

const ok = (data) => (data === undefined ? { code: 0, success: true, msg: 'ok' } : { code: 0, success: true, msg: 'ok', data });
const T0 = Date.parse('2026-09-10T10:00:00+08:00');
const ret = (n, over = {}) => ({
    returns_id: `R9000000000000${String(n).padStart(2, '0')}`, package_id: `P9000000000000${String(n).padStart(2, '0')}`, order_id: `ORD${n}`, status: 4, return_type: 1, time: T0 + n * 60000, deadline_for_sort: 0,
    skus: [], user_id: `BUYER-ID-${n}-SECRET`, nick_name: 'BUYER-NICK', dispute_status: 0, arbitrable: false, ...over,
});
const RETURNS = [ret(1), ret(2, { status: 3, return_type: 1, deadline_for_sort: T0 + 86400000 }), ret(3, { status: 4, return_type: 5 }), ret(4, { status: 5 })];
const ID = Object.fromEntries(RETURNS.map((r, i) => [`r${i + 1}`, r.returns_id]));

const REASONS = [
    { reject_reason_id: 10080, reject_reason_name: '原因甲', photo_needed: true, guidance: '请上传凭证', version: 1, reject_reason_recommend_desc: '推荐说明',
        proof_examples: [{ title: '示例一', desc: '示例说明', image_url: 'https://img.example/EXAMPLE-IMAGE-1.png' }, { title: '示例二', desc: '', image_url: 'https://img.example/EXAMPLE-IMAGE-2.png' }],
        linked_operation_list: [{ blocked: false, code: 'TRACING_OPERATION_CONTACT_USER', text: '联系买家' }] },
    { reject_reason_id: 10060, reject_reason_name: '原因乙', photo_needed: false, guidance: '', version: 1 },
];
const GUIDANCE = [
    { prompt_type: 'WARNING', prompt_text: '提示', text: '引导正文', suggestion: '建议', instruction: '说明', recommended_negotiate_scene_types: ['26', '24'], reject_reason_id: 10060, reject_reason_name: '原因乙' },
    { prompt_type: 'INFO', reject_reason_id: 10120, reject_reason_name: '原因丙', recommended_negotiate_scene_types: [] },
];
const NEGO_REASONS = [
    { value: 700001, name: '多拍/拍错/不想要', upper: '多拍', return_types: [1, 4, 5], received_needed_v2: 0, receive_needed: false, returnable: false, seven_days_no_reason: true, sort_id: 100, ename: '', version: 2, reason_desc: '描述', reason_duty_owner_desc: '买家' },
    { value: 700002, name: '商品破损', upper: '破损', return_types: [1], received_needed_v2: 1 },
];
const COMPANIES = [{ code: 'shunfeng', name: '顺丰速运' }, { code: 'zhongtong', name: '中通快递' }];
const SCENES = { success: true, error_code: 0, negotiate_scene_list: [
    { negotiate_scene_type: 3, negotiate_scene_type_name: '部分退款', negotiate_scene_description: '说明', origin_returns_type: 1, origin_refund_amount: 399, can_apply_total_amount: 399, govern_recommend_amount: 100, merchant_comment: '给买家的话' },
    { negotiate_scene_type: 26, negotiate_scene_type_name: '邀请买家补充凭证', max_negotiate_delay_days: 7, min_negotiate_delay_days: 3 },
], government_promotion_info: { promo_title: 'x' } };

// ── the simulated platform ──

/** cfg: returns, reasons, guidance, scenes (data), recommend (data or undefined), negoReasons, companies, break: path → fn(answer) */
function platform(cfg = {}) {
    const returns = cfg.returns ?? RETURNS;
    return (r) => {
        const key = `${r.method} ${r.path}`;
        let a;
        if (key === 'GET after-sales/returns/v3') {
            const q = new URLSearchParams(r.search);
            const kw = (q.get('keywords') ?? '').split(',').filter(Boolean);
            const rows = returns.filter((x) => kw.length === 0 || kw.includes(x.returns_id) || kw.includes(x.package_id));
            const page = Number(q.get('page'));
            const size = Number(q.get('number'));
            a = ok({ total_count: rows.length, after_sales: rows.slice((page - 1) * size, page * size) });
        } else if (r.method === 'GET' && /^after-sales\/reject-reasons\/[^/]+\/v2$/.test(r.path)) a = ok({ rems_reject_reason_list: cfg.reasons ?? REASONS });
        else if (key === 'POST after-sales/return_seller_reject_guidance/list') {
            const none = (cfg.guidanceNone ?? [5]).includes(r.body.after_sale_type);                   // the platform answers type 5 with success false and no data
            a = none ? { code: 0, success: false, msg: 'ok' } : ok(cfg.guidance ?? GUIDANCE);
        }
        else if (key === 'POST after-sales/seller/reject/recommend/solution') a = ok('recommend' in cfg ? cfg.recommend : undefined);
        else if (key === 'GET after-sales/query_negotiate_scene_template') a = ok(cfg.scenes ?? { success: true, error_code: 0 });
        else if (key === 'POST after-sales/ark_return_reasons') {
            // the platform applies the asked return type (every row of both real reads listed it); cfg.negoRaw is an answer that ignored it
            const asked = r.body.return_types[0];
            const rows = cfg.negoRaw ?? (cfg.negoReasons ?? NEGO_REASONS).filter((x) => !x.return_types || x.return_types.includes(asked));
            a = ok({ reasons: rows, success: true, message: '' });
        }
        else if (key === 'GET after-sales/returns/companies/v1') a = ok(cfg.companies ?? COMPANIES);
        else if (key === 'POST after-sales/gray/config/get_by_scene_keys') a = ok({ success: true, code: 0, configs: { ...Object.fromEntries(r.body.scene_keys.map((k) => [k, 1])), arbitration: 1 } });
        else throw new Error(`unexpected request ${key}`);
        return cfg.break?.[r.path] ? cfg.break[r.path](a) : a;
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, body: r.body ? JSON.parse(r.body) : null, headers: r.headers, url: r.url };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = async (opts, cfg) => { const h = harness(platform(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h }; };
const failsWith = async (opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => cmd.run(opts, h.ctx), check); return h; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const reqs = (h) => h.seen.map((r) => `${r.method} ${r.path}${r.search}`);

// ════════ options and requests ════════

test('the reject kind is the page\'s own rule: 2 (refuse the receipt) for status 3, 1 for every other status; the queries and bodies are the page\'s', () => {
    assert.deepEqual(REJECT_REASON_TYPE, { AUDIT_REJECT: 1, RECEIVE_REJECT: 2 });
    for (const [status, want] of [[1, 1], [2, 1], [3, 2], [4, 1], [5, 1], [9, 1], [9001, 1], [12, 1], [13, 1], [14, 1]]) assert.equal(rejectReasonTypeOf(status), want, `status ${status}`);
    assert.equal(rejectReasonsPath('R1'), 'edith:/after-sales/reject-reasons/R1/v2');
    assert.deepEqual(rejectReasonsQuery('R1', 3), { returns_id: 'R1', reject_reason_type: 2 });
    assert.deepEqual(Object.keys(rejectReasonsQuery('R1', 1)), ['returns_id', 'reject_reason_type'], 'the page\'s key order');
    assert.deepEqual(scenesQuery('R1'), { returns_id: 'R1' });
    const row = { returns_id: 'R1', package_id: 'P1', return_type: 4, status: 4 };
    assert.deepEqual(guidanceBody(row), { after_sale_id: 'R1', after_sale_type: 4 });
    assert.deepEqual(recommendBody(row), { after_sale_id: 'R1' });
    assert.deepEqual(negotiateReasonsBody(row, { returnType: null, cargoStatus: null }), { returns_id: 'R1', package_id: 'P1', return_types: [4] }, 'the return\'s own type, no cargo_status key');
    assert.deepEqual(negotiateReasonsBody(row, { returnType: 1, cargoStatus: 0 }), { returns_id: 'R1', package_id: 'P1', return_types: [1], cargo_status: 0 }, 'a zero cargo status is sent');
    assert.equal(NEGOTIATION_PATHS.negotiateReasons, 'edith:/after-sales/ark_return_reasons');
});

test('views, --negotiate-type and --cargo-status take the page\'s values; the scene numbers are the page\'s table', () => {
    assert.deepEqual(viewsOf({}), [...DEFAULT_VIEWS]);
    assert.deepEqual(viewsOf({ view: ['all'] }), [...VIEWS]);
    assert.deepEqual(viewsOf({ view: ['scenes,reasons'] }), ['reasons', 'scenes']);
    assert.throws(() => viewsOf({ view: ['reasons,foo'] }), usage);
    assert.deepEqual(VIEWS.filter(isPerReturn), ['reasons', 'guidance', 'recommend', 'scenes', 'negotiate-reasons']);
    assert.deepEqual(negotiateOptions({}), { returnType: null, cargoStatus: null });
    assert.deepEqual(negotiateOptions({ 'negotiate-type': '5', 'cargo-status': '0' }), { returnType: 5, cargoStatus: 0 });
    for (const bad of ['0', '6', 'x', '1.5', '-1', '']) assert.throws(() => negotiateOptions({ 'negotiate-type': bad }), usage, bad);
    for (const bad of ['3', 'x', '-1', '']) assert.throws(() => negotiateOptions({ 'cargo-status': bad }), usage, bad);
    assert.deepEqual(Object.keys(CARGO_STATUS), ['0', '1', '2']);
    assert.equal(SCENE_TYPES[26], 'INVITE_BUYERS_PROVIDE_PROOF_PHOTOS');
    assert.equal(SCENE_TYPES[3], 'PARTIAL_REFUND');
});

test('which returns: --id lists (comma, repeated, deduplicated, at most twenty), or --all; one of the two; the lookup is one request with the ids as keywords', () => {
    assert.deepEqual(returnIdsOf({ id: ['R000001,R000002', 'R000001 R000003'] }), ['R000001', 'R000002', 'R000003']);
    assert.equal(returnIdsOf({ all: true }), null);
    assert.throws(() => returnIdsOf({}), usage);
    assert.throws(() => returnIdsOf({ id: ['R000001'], all: true }), usage);
    assert.throws(() => returnIdsOf({ id: ['a/b'] }), usage);
    assert.throws(() => returnIdsOf({ id: [Array.from({ length: RETURN_IDS_MAX + 1 }, (_, i) => `R${String(100000 + i)}`).join(',')] }), usage);
    const p = lookupPath(['R000001', 'R000002']);
    assert.match(p, /^edith:\/after-sales\/returns\/v3\?page=1&number=100&keywords=R000001,R000002&goods_source\[\]=1&goods_source\[\]=2/);
});

// ════════ parsers: strict ════════

test('scenesOf: inner success true and error_code 0; NO list is the finished-return answer (scenes null, not []); a list is typed; a scene needs its numeric type', () => {
    const none = scenesOf({ success: true, error_code: 0 });
    assert.deepEqual([none.listPresent, none.scenes, none.governmentPromotion], [false, null, null]);
    const some = scenesOf(SCENES);
    assert.equal(some.scenes.length, 2);
    assert.deepEqual([some.scenes[0].negotiateSceneType, some.scenes[0].negotiateSceneTypeName, some.scenes[0].canApplyTotalAmount, some.scenes[0].sceneConstant], [3, '部分退款', 399, 'PARTIAL_REFUND']);
    assert.deepEqual([some.scenes[1].maxNegotiateDelayDays, some.scenes[1].minNegotiateDelayDays], [7, 3]);
    assert.deepEqual(some.governmentPromotion, { keys: ['promo_title'] });
    assert.equal(scenesOf({ success: true, error_code: 0, negotiate_scene_list: [] }).scenes.length, 0, 'a present empty list is an empty list');
    for (const bad of [undefined, null, [], { error_code: 0 }, { success: false, error_code: 0 }, { success: true, error_code: 3 }, { success: true, error_code: 0, negotiate_scene_list: {} },
        { success: true, error_code: 0, negotiate_scene_list: [{}] }, { success: true, error_code: 0, negotiate_scene_list: [{ negotiate_scene_type: '3' }] }, { success: true, error_code: 0, negotiate_scene_list: [null] },
        { success: true, error_code: 0, negotiate_scene_list: [{ negotiate_scene_type: 3 }, { negotiate_scene_type: 3 }] }, { success: true, error_code: 0, negotiate_scene_list: [{ negotiate_scene_type: 3, can_apply_total_amount: '399' }] },
        { success: true, error_code: 0, government_promotion_info: [] }]) {
        assert.throws(() => scenesOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 100));
    }
});

test('rejectReasonsOf: the list under rems_reject_reason_list is required, ids unique, optional keys typed; the example IMAGES are not returned, only whether there is one', () => {
    const r = rejectReasonsOf({ rems_reject_reason_list: REASONS });
    assert.equal(r.reasons.length, 2);
    const a = r.reasons[0];
    assert.deepEqual([a.rejectReasonId, a.rejectReasonName, a.photoNeeded, a.guidance, a.recommendDesc, a.version], [10080, '原因甲', true, '请上传凭证', '推荐说明', 1]);
    assert.deepEqual(a.proofExamples, [{ title: '示例一', desc: '示例说明', hasImage: true }, { title: '示例二', desc: '', hasImage: true }]);
    assert.deepEqual(a.linkedOperations, [{ code: 'TRACING_OPERATION_CONTACT_USER', text: '联系买家', blocked: false }]);
    assert.equal(JSON.stringify(r).includes('EXAMPLE-IMAGE'), false, 'no image link');
    assert.deepEqual(r.reasons[1].proofExamples, undefined);
    assert.deepEqual(rejectReasonsOf({ rems_reject_reason_list: [] }).reasons, [], 'a present empty list is "no reasons"');
    for (const bad of [undefined, null, [], {}, { rems_reject_reason_list: null }, { rems_reject_reason_list: {} }, { rems_reject_reasons: REASONS }, { rems_reject_reason_list: [null] },
        { rems_reject_reason_list: [{ reject_reason_id: '10080', reject_reason_name: 'x' }] }, { rems_reject_reason_list: [{ reject_reason_id: 1 }] }, { rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: '' }] },
        { rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a' }, { reject_reason_id: 1, reject_reason_name: 'b' }] },
        { rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', photo_needed: 'yes' }] }, { rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', proof_examples: {} }] },
        { rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', linked_operation_list: [{ text: 'x' }] }] }, { rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', guidance: 5 }] }]) {
        assert.throws(() => rejectReasonsOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 100));
    }
});

test('guidanceOf: data is the list itself; the recommended scenes are text in the answer and are read as the page\'s numbers; one that is not a number is a changed answer', () => {
    const g = guidanceOf(GUIDANCE);
    assert.equal(g.length, 2);
    assert.deepEqual([g[0].rejectReasonId, g[0].promptType, g[0].promptText, g[0].text, g[0].suggestion, g[0].instruction], [10060, 'WARNING', '提示', '引导正文', '建议', '说明']);
    assert.deepEqual(g[0].recommendedNegotiateSceneTypes, ['26', '24']);
    assert.deepEqual(g[0].recommendedScenes, [{ type: 26, constant: 'INVITE_BUYERS_PROVIDE_PROOF_PHOTOS' }, { type: 24, constant: 'NEGOTIATE_CANCEL_RETURNS' }]);
    assert.deepEqual(g[1].recommendedScenes, []);
    assert.deepEqual([g[0].pageTable, g[1].pageTable], [{ scenes: [26], agrees: false }, { scenes: [24], agrees: false }], 'the page\'s own table says 26 for reason 10060 (this answer names 26 and 24) and 24 for 10120 (this answer names none)');
    assert.equal(guidanceOf([{ reject_reason_id: 99999, reject_reason_name: 'x' }])[0].pageTable, null, 'a reason the page has no table for');
    assert.deepEqual(guidanceOf([{ reject_reason_id: 10170, reject_reason_name: 'x', recommended_negotiate_scenes_unused: 1, recommended_negotiate_scene_types: ['24', '25', '3'] }])[0].pageTable, { scenes: [25, 24, 3], agrees: true });
    assert.deepEqual(guidanceOf([{ reject_reason_id: 1, reject_reason_name: 'a', recommended_negotiate_scene_types: [3] }])[0].recommendedScenes, [{ type: 3, constant: 'PARTIAL_REFUND' }]);
    assert.deepEqual(guidanceOf([]), [], 'a present empty list is "no guidance"');
    for (const bad of [undefined, null, {}, { data: [] }, 'x', [null], [{ reject_reason_name: 'a' }], [{ reject_reason_id: 1 }], [{ reject_reason_id: 1, reject_reason_name: 'a', text: 5 }],
        [{ reject_reason_id: 1, reject_reason_name: 'a', recommended_negotiate_scene_types: ['x'] }], [{ reject_reason_id: 1, reject_reason_name: 'a', recommended_negotiate_scene_types: 'a' }],
        [{ reject_reason_id: 1, reject_reason_name: 'a' }, { reject_reason_id: 1, reject_reason_name: 'b' }]]) {
        assert.throws(() => guidanceOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 100));
    }
});

test('recommendOf: no data at all is "no recommendation" (the finished-return answer); null is read the same and said; an object is named and counted, its words are not returned', () => {
    assert.deepEqual(recommendOf(undefined), { recommended: false, dataForm: 'absent', solution: null });
    assert.deepEqual(recommendOf(null), { recommended: false, dataForm: 'null', solution: null });
    const r = recommendOf({ title: 'SECRET-TITLE', recommend_solution_list: [{}, {}], ddl_time: 1790000000000, seller_operation: { btn_text: 'x', ext_info: '{}' } });
    assert.deepEqual([r.recommended, r.dataForm, r.solution.hasTitle, r.solution.solutions, r.solution.ddlTime, r.solution.sellerOperationKeys], [true, 'object', true, 2, 1790000000000, ['btn_text', 'ext_info']]);
    assert.equal(JSON.stringify(r).includes('SECRET-TITLE'), false);
    assert.equal(recommendOf({}).recommended, false);
    for (const bad of ['x', 5, [], { recommend_solution_list: {} }, { seller_operation: [] }, { title: 5 }, { ddl_time: '1' }]) assert.throws(() => recommendOf(bad), mismatch, JSON.stringify(bad));
});

test('negotiateReasonsOf: inner success true, reasons required, value unique, return_types a list of numbers; companiesOf: a list of unique {code, name}', () => {
    const r = negotiateReasonsOf({ reasons: NEGO_REASONS, success: true, message: '' });
    assert.deepEqual([r.length, r[0].value, r[0].name, r[0].upper, r[0].returnTypes, r[0].receivedNeededV2, r[0].sevenDaysNoReason, r[0].reasonDutyOwnerDesc], [2, 700001, '多拍/拍错/不想要', '多拍', [1, 4, 5], 0, true, '买家']);
    assert.deepEqual(r[1].otherKeys, []);
    for (const bad of [undefined, null, [], { reasons: [] }, { success: false, reasons: [] }, { success: true }, { success: true, reasons: {} }, { success: true, reasons: [{ name: 'x' }] },
        { success: true, reasons: [{ value: '1', name: 'x' }] }, { success: true, reasons: [{ value: 1, name: '' }] }, { success: true, reasons: [{ value: 1, name: 'a', return_types: [1, '2'] }] },
        { success: true, reasons: [{ value: 1, name: 'a', returnable: 'no' }] }, { success: true, reasons: [{ value: 1, name: 'a' }, { value: 1, name: 'b' }] }]) {
        assert.throws(() => negotiateReasonsOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 100));
    }
    assert.deepEqual(companiesOf(COMPANIES), COMPANIES);
    for (const bad of [undefined, null, {}, [null], [{ code: 'a' }], [{ name: 'a' }], [{ code: '', name: 'a' }], [{ code: 'a', name: 'x' }, { code: 'a', name: 'y' }]]) assert.throws(() => companiesOf(bad), mismatch, JSON.stringify(bad));
});

test('reasonsVsGuidance reports which ids only one of the two has (no rule between them is asserted); gatesOf is strict and never turns a missing key into "off"', () => {
    const r = rejectReasonsOf({ rems_reject_reason_list: REASONS }).reasons;
    const g = guidanceOf(GUIDANCE);
    assert.deepEqual(reasonsVsGuidance(r, g), { inBoth: [10060], onlyInReasons: [10080], onlyInGuidance: [10120] });
    const keys = GATE_KEYS.negotiation;
    const ok1 = gatesOf({ success: true, code: 0, configs: { after_sale_ark_negotiate: 1, arbitration: 1 } }, keys);
    assert.deepEqual([ok1.switches, ok1.enabled, ok1.others, ok1.missing], [{ after_sale_ark_negotiate: 1 }, { after_sale_ark_negotiate: true }, { arbitration: 1 }, []]);
    const off = gatesOf({ success: true, code: 0, configs: { after_sale_ark_negotiate: 0 } }, keys);
    assert.deepEqual([off.switches.after_sale_ark_negotiate, off.enabled.after_sale_ark_negotiate], [0, false]);
    const none = gatesOf({ success: true, code: 0, configs: {} }, keys);
    assert.deepEqual([none.switches.after_sale_ark_negotiate, none.enabled.after_sale_ark_negotiate, none.missing], [null, null, ['after_sale_ark_negotiate']]);
    for (const bad of [undefined, null, {}, { success: false, code: 0, configs: {} }, { success: true, code: 1, configs: {} }, { success: true, code: 0 }, { success: true, code: 0, configs: [] },
        { success: true, code: 0, configs: { x: '1' } }]) assert.throws(() => gatesOf(bad, keys), mismatch, JSON.stringify(bad));
    assert.throws(() => pickReturns({}, null), mismatch);
});

// ════════ the command ════════

test('default (--id one return): the list lookup, then the reasons, the guidance and the scenes — as the page sends them, signed as the after-sales app; the output has no image link and no buyer data', async () => {
    const { out, h } = await runWith({ id: [ID.r1] }, {});
    assert.deepEqual(reqs(h), [
        `GET after-sales/returns/v3?page=1&number=100&keywords=${ID.r1}&goods_source[]=1&goods_source[]=2&sort=deadline_for_sort_v1&order=asc`,
        `GET after-sales/reject-reasons/${ID.r1}/v2?returns_id=${ID.r1}&reject_reason_type=1`,
        'POST after-sales/return_seller_reject_guidance/list',
        `GET after-sales/query_negotiate_scene_template?returns_id=${ID.r1}`,
    ]);
    assert.deepEqual(h.seen[2].body, { after_sale_id: ID.r1, after_sale_type: 1 });
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark', r.path);
    const r = out.result;
    assert.deepEqual(r.views, ['reasons', 'guidance', 'scenes']);
    assert.equal(r.returns.length, 1);
    const e = r.returns[0];
    assert.deepEqual([e.returnsId, e.status, e.statusName, e.returnType, e.returnTypeName, e.rejectReasonType], [ID.r1, 4, '售后已完成', 1, '退货退款', 1]);
    assert.equal(e.reasons.length, 2);
    assert.equal(e.guidance.length, 2);
    assert.deepEqual([e.scenes.listPresent, e.scenes.scenes], [false, null]);
    assert.deepEqual(e.reasonsVsGuidance.inBoth, [10060]);
    assert.deepEqual([r.complete, r.problems, r.ownerChecked, out.sensitive], [true, [], { reasons: false, guidance: false, scenes: false }, false]);
    const text = JSON.stringify(r);
    for (const secret of ['EXAMPLE-IMAGE', 'BUYER-ID', 'BUYER-NICK']) assert.equal(text.includes(secret), false, secret);
    assert.match(r.units.owner, /ownerChecked/);
});

test('a return awaiting receipt (status 3) asks reject_reason_type 2; several --id are one lookup, answered in the order asked', async () => {
    const { out, h } = await runWith({ id: [`${ID.r2},${ID.r1}`], view: ['reasons'] }, {});
    assert.equal(reqs(h)[0].includes(`keywords=${ID.r2},${ID.r1}`), true);
    assert.deepEqual(reqs(h).slice(1), [`GET after-sales/reject-reasons/${ID.r2}/v2?returns_id=${ID.r2}&reject_reason_type=2`, `GET after-sales/reject-reasons/${ID.r1}/v2?returns_id=${ID.r1}&reject_reason_type=1`]);
    assert.deepEqual(out.result.returns.map((x) => [x.returnsId, x.rejectReasonType]), [[ID.r2, 2], [ID.r1, 1]]);
    assert.equal(h.seen.filter((r) => r.path === 'after-sales/returns/v3').length, 1, 'one lookup');
});

test('--view all for one return: the recommendation (no data), the scene template with rows, the negotiation reasons for the return\'s own type; the account-level reads once', async () => {
    const { out, h } = await runWith({ id: [ID.r3], view: ['all'] }, { scenes: SCENES });
    assert.deepEqual(reqs(h).map((x) => x.split('?')[0]), [
        'GET after-sales/returns/v3', `GET after-sales/reject-reasons/${ID.r3}/v2`, 'POST after-sales/return_seller_reject_guidance/list', 'POST after-sales/seller/reject/recommend/solution',
        'GET after-sales/query_negotiate_scene_template', 'POST after-sales/ark_return_reasons', 'GET after-sales/returns/companies/v1', 'POST after-sales/gray/config/get_by_scene_keys',
    ]);
    const bodies = Object.fromEntries(h.seen.filter((r) => r.method === 'POST').map((r) => [r.path, r.body]));
    assert.deepEqual(bodies['after-sales/seller/reject/recommend/solution'], { after_sale_id: ID.r3 });
    assert.deepEqual(bodies['after-sales/ark_return_reasons'], { returns_id: ID.r3, package_id: RETURNS[2].package_id, return_types: [5] });
    assert.deepEqual(bodies['after-sales/gray/config/get_by_scene_keys'], { scene_keys: ['after_sale_ark_negotiate'] });
    const e = out.result.returns[0];
    assert.deepEqual(e.recommend, { recommended: false, dataForm: 'absent', solution: null });
    assert.deepEqual(e.scenes.scenes.map((s) => s.negotiateSceneType), [3, 26]);
    assert.deepEqual([e.negotiateReasons.returnTypes, e.negotiateReasons.cargoStatus, e.negotiateReasons.reasons.length], [[5], null, 1], 'the platform answers the reasons of type 5 only');
    assert.deepEqual([out.result.companies.count, out.result.companies.rows[0]], [2, { code: 'shunfeng', name: '顺丰速运' }]);
    assert.deepEqual(out.result.gates.enabled, { after_sale_ark_negotiate: true });
    for (const r of h.seen) assert.equal(isReadRequest(r.method, new URL(r.url).pathname, r.body), true, `${r.method} ${r.path} is a registered read`);
});

test('--negotiate-type and --cargo-status are sent as the drawer sends them, only with negotiate-reasons', async () => {
    const { h } = await runWith({ id: [ID.r1], view: ['negotiate-reasons'], 'negotiate-type': '4', 'cargo-status': '2' }, {});
    assert.deepEqual(h.seen.at(-1).body, { returns_id: ID.r1, package_id: RETURNS[0].package_id, return_types: [4], cargo_status: 2 });
    await failsWith({ id: [ID.r1], view: ['reasons'], 'negotiate-type': '4' }, {}, usage);
    await failsWith({ id: [ID.r1], view: ['reasons'], 'cargo-status': '1' }, {}, usage);
});

test('an id the list does not know is NOT_FOUND after ONE request; a bad id or no id is refused before anything is sent', async () => {
    const h = await failsWith({ id: ['R999999999999999'] }, {}, (e) => e.code === 'NOT_FOUND' && /R999999999999999/.test(e.message));
    assert.equal(h.seen.length, 1);
    const g = await failsWith({ id: [`${ID.r1},R999999999999999`] }, {}, (e) => e.code === 'NOT_FOUND');
    assert.equal(g.seen.length, 1, 'nothing is read for the known id either');
    for (const opts of [{}, { id: ['a/b'] }, { id: ['x'] }]) assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
});

test('--all reads the account\'s return list (100 per request) and then each view once per return', async () => {
    const many = Array.from({ length: 105 }, (_, i) => ret(i + 1));
    const { out, h } = await runWith({ all: true, view: ['scenes'] }, { returns: many });
    assert.deepEqual(reqs(h).filter((x) => /returns\/v3/.test(x)).map((x) => /page=(\d+)&number=(\d+)/.exec(x).slice(1).join('/')), ['1/100', '2/100']);
    assert.equal(out.result.returns.length, 105);
    assert.equal(h.seen.filter((r) => /query_negotiate_scene_template/.test(r.path)).length, 105);
    assert.equal(out.result.complete, true);
});

test('account-level views take no return: companies and gates alone send two requests and refuse --id', async () => {
    const { out, h } = await runWith({ view: ['companies,gates'] }, {});
    assert.deepEqual(reqs(h), ['GET after-sales/returns/companies/v1', 'POST after-sales/gray/config/get_by_scene_keys']);
    assert.equal('returns' in out.result, false);
    await failsWith({ view: ['companies'], id: [ID.r1] }, {}, usage);
});

test('a changed answer is refused, view by view; a platform "no" is the platform\'s words; nothing is retried', async () => {
    await failsWith({ id: [ID.r1], view: ['reasons'] }, { break: { [`after-sales/reject-reasons/${ID.r1}/v2`]: () => ok({}) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['guidance'] }, { break: { 'after-sales/return_seller_reject_guidance/list': () => ok({ list: [] }) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['scenes'] }, { break: { 'after-sales/query_negotiate_scene_template': () => ok({ success: false, error_code: 5 }) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['negotiate-reasons'] }, { break: { 'after-sales/ark_return_reasons': () => ok({ success: true }) } }, mismatch);
    await failsWith({ view: ['companies'] }, { break: { 'after-sales/returns/companies/v1': () => ok({ rows: [] }) } }, mismatch);
    const h = await failsWith({ id: [ID.r1], view: ['reasons', 'guidance'] }, { break: { [`after-sales/reject-reasons/${ID.r1}/v2`]: () => ({ code: -1, success: false, msg: '无权限', data: null }) } }, (e) => e.code === 'PLATFORM_ERROR' && /无权限/.test(e.message));
    assert.equal(h.seen.length, 2, 'the lookup and the failing read, nothing more');
});

test('--raw returns the answers whole and is marked sensitive; the shaped part still has none of the example links', async () => {
    const { out, h } = await runWith({ id: [ID.r1], view: ['reasons'], raw: true }, {});
    assert.equal(out.sensitive, true);
    assert.equal(JSON.stringify(out.result.raw).includes('EXAMPLE-IMAGE-1'), true);
    assert.equal(JSON.stringify({ ...out.result, raw: undefined }).includes('EXAMPLE-IMAGE'), false);
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('the command only reads: no refuse, agree, negotiate-create or warning-check path is ever sent', async () => {
    const { h } = await runWith({ id: [ID.r1], view: ['all'] }, {});
    for (const r of h.seen) assert.equal(/audit|reject_with_dialog|agree_auto|create_negotiate|update_negotiate|reject-warning-check|reception|logistic_intercept/.test(r.path), false, r.path);
    assert.deepEqual([...new Set(h.seen.map((r) => r.method))].sort(), ['GET', 'POST']);
});

test('the guidance of a return of type 5 is "success false" with no data: reported as guidance null with guidanceNone — only in that form and only for type 5; elsewhere it is an error', async () => {
    assert.equal(NO_GUIDANCE_TYPE, 5);
    assert.deepEqual(GUIDANCE_REFUSAL, { message: 'ok', code: 0, httpStatus: 200 });
    assert.deepEqual(noGuidance(undefined, { return_type: 5 }), { answered: false, platformSaid: 'ok', form: 'HTTP 200, code 0, success false, no data (seen for return type 5)' });
    assert.throws(() => noGuidance([], { return_type: 5 }), mismatch);
    assert.throws(() => noGuidance(undefined, { return_type: 1 }), mismatch);
    const { out, h } = await runWith({ id: [`${ID.r3},${ID.r1}`], view: ['reasons', 'guidance'] }, { guidanceNone: [5] });
    const [t5, t1] = out.result.returns;
    assert.deepEqual([t5.returnType, t5.guidance, t5.guidanceNone.answered, t5.guidanceNone.platformSaid, t5.reasonsVsGuidance], [5, null, false, 'ok', undefined]);
    assert.equal(t5.reasons.length, 2, 'the reasons of the same return are still read');
    assert.equal(t1.guidance.length, 2);
    assert.equal(out.result.complete, true);
    assert.deepEqual(h.seen.filter((r) => r.path === 'after-sales/return_seller_reject_guidance/list').map((r) => r.body.after_sale_type), [5, 1]);
    // the same answer for a return of another type is NOT waved through
    const g = await failsWith({ id: [ID.r1], view: ['guidance'] }, { guidanceNone: [1] }, (e) => e.code === 'PLATFORM_ERROR' && /code 0: ok/.test(e.message));
    assert.equal(g.seen.length, 2);
    // a type-5 answer that carries data, or another HTTP status, is not the form seen
    await failsWith({ id: [ID.r3], view: ['guidance'] }, { guidanceNone: [5], break: { 'after-sales/return_seller_reject_guidance/list': () => ({ code: 0, success: false, msg: 'ok', data: [] }) } }, mismatch);
    await failsWith({ id: [ID.r3], view: ['guidance'] }, { guidanceNone: [5], break: { 'after-sales/return_seller_reject_guidance/list': () => ({ __status: 500, code: 0, success: false, msg: 'ok' }) } }, (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === 500);
    await failsWith({ id: [ID.r3], view: ['guidance'] }, { guidanceNone: [5], break: { 'after-sales/return_seller_reject_guidance/list': () => ({ code: 0, success: false, msg: '系统繁忙' }) } }, (e) => e.code === 'PLATFORM_ERROR' && /系统繁忙/.test(e.message));
});

// ════════ counter-examples for what a mutation check found unguarded ════════

test('the scene table is the page\'s, whole; --negotiate-type given twice takes the last; an id list of exactly twenty is taken, twenty-one is not', () => {
    const page = { 1: 'TYPE_MISTAKE', 2: 'FREIGHT_COST', 3: 'PARTIAL_REFUND', 4: 'SLOW_LOGISTICS', 5: 'CONSUMER_KNOWN', 6: 'REFUND_CHANGE', 7: 'RETURN_AND_REFUND', 8: 'OTHERS', 9: 'EXCHANGE_TRANSFER_REFUND_ONLY',
        10: 'EXCHANGE_TRANSFER_RETURN', 11: 'EXCHANGE_WAIT_USER_SEND_TRANSFER_RETURN', 12: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_TRANSFER_RETURN', 14: 'EXCHANGE_WAIT_MERCHANT_SHIP_TRANSFER_RETURN',
        15: 'EXCHANGE_WAIT_AUDIT_DELAY_DAYS', 16: 'EXCHANGE_WAIT_USER_SEND_DELAY_DAYS', 17: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_DELAY_DAYS', 19: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_DELAY_DAYS',
        20: 'EXCHANGE_WAIT_AUDIT_DELAY_DAYS_OR_TRANSFER_RETURNS', 21: 'EXCHANGE_WAIT_USER_SEND_DELAY_DAYS_OR_TRANSFER_RETURNS', 22: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_SHIP_DELAY_DAYS_OR_TRANSFER_RETURNS',
        23: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_DELAY_DAYS_OR_TRANSFER_RETURNS', 24: 'NEGOTIATE_CANCEL_RETURNS', 25: 'NEGOTIATE_REISSUE', 26: 'INVITE_BUYERS_PROVIDE_PROOF_PHOTOS',
        27: 'RETURN_FAST_CHANGE_AMOUNT_AFTER_RECEIVED', 28: 'EXCHANGE_WAIT_MERCHANT_RECEIVE_TRANSFER_RETURN' };
    assert.deepEqual({ ...SCENE_TYPES }, page);
    assert.deepEqual(negotiateOptions({ 'negotiate-type': ['1', '5'], 'cargo-status': ['2', '0'] }), { returnType: 5, cargoStatus: 0 });
    const ids = (n) => Array.from({ length: n }, (_, i) => `R${String(100000 + i)}`);
    assert.equal(returnIdsOf({ id: [ids(RETURN_IDS_MAX).join(',')] }).length, RETURN_IDS_MAX);
    assert.throws(() => returnIdsOf({ id: [ids(RETURN_IDS_MAX + 1).join(',')] }), usage);
});

test('proof examples and linked operations are typed on their own fields; the guidance names the keys it does not know', () => {
    const one = (extra) => ({ rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', ...extra }] });
    assert.deepEqual(rejectReasonsOf(one({ proof_examples: [{ title: 'only a title' }] })).reasons[0].proofExamples, [{ title: 'only a title', desc: null, hasImage: false }]);
    assert.deepEqual(rejectReasonsOf(one({ linked_operation_list: [{ code: 'X' }] })).reasons[0].linkedOperations, [{ code: 'X', text: null, blocked: null }]);
    for (const bad of [{ proof_examples: [{ title: 'x', desc: 5 }] }, { proof_examples: [{ title: 5 }] }, { proof_examples: [null] }, { linked_operation_list: [{ code: 'X', blocked: 'no' }] },
        { linked_operation_list: [{ code: 'X', text: 5 }] }, { linked_operation_list: [{ text: 'x' }] }, { linked_operation_list: [null] }]) {
        assert.throws(() => rejectReasonsOf(one(bad)), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(rejectReasonsOf(one({ future: 1, aKey: 2 })).reasons[0].otherKeys, ['aKey', 'future']);
    assert.deepEqual(guidanceOf([{ reject_reason_id: 1, reject_reason_name: 'a', mystery_key: 1, text: 't' }])[0].otherKeys, ['mysteryKey']);
    assert.deepEqual(guidanceOf([{ reject_reason_id: 1, reject_reason_name: 'a', text: 't' }])[0].otherKeys, []);
    assert.equal(recommendOf({ recommend_solution_list: [] }).recommended, false, 'an empty solution list recommends nothing');
    assert.equal(recommendOf({ recommend_solution_list: [{}] }).recommended, true);
});

test('negotiate-reasons: the asked type is held to every row (13 of 13 seen); a row that does not list it is a changed answer; a goods state is sent and said to be unverified; zero is a state', async () => {
    const { out, h } = await runWith({ id: [ID.r1], view: ['negotiate-reasons'], 'negotiate-type': '1', 'cargo-status': '0' }, {});
    const nr = out.result.returns[0].negotiateReasons;
    assert.equal(nr.cargoStatus, 0, 'a cargo status of 0 is not "none"');
    assert.deepEqual(h.seen.at(-1).body.cargo_status, 0);
    const [type, cargo] = nr.filtersChecked;
    assert.deepEqual([type.filter, type.asked, type.verdict, type.rows_checked, type.rows_unverifiable], ['return type', 1, 'verified', 2, 0]);
    assert.deepEqual([cargo.filter, cargo.asked, cargo.verdict, cargo.rows_checked], ['cargo status', 0, 'unverified', 0]);
    assert.match(cargo.unverifiable[0].detail, /received_needed_v2/);
    // without a goods state there is no such entry
    const plain = await runWith({ id: [ID.r1], view: ['negotiate-reasons'] }, {});
    assert.deepEqual(plain.out.result.returns[0].negotiateReasons.filtersChecked.map((f) => f.filter), ['return type']);
    assert.equal(plain.out.result.returns[0].negotiateReasons.cargoStatus, null);
    // the unit: rows without return_types are unchecked, a row of another type is refused, an empty answer checks nothing and says so
    const rows = negotiateReasonsOf({ success: true, reasons: [{ value: 1, name: 'a', return_types: [1, 4] }, { value: 2, name: 'b' }] });
    const f = negotiateReasonsFilters(rows, { returnType: 1, cargoStatus: null })[0];
    assert.deepEqual([f.verdict, f.rows_checked, f.rows_unverifiable, f.unverifiable[0].reason], ['partial', 1, 1, 'field_missing']);
    assert.throws(() => negotiateReasonsFilters(rows, { returnType: 5, cargoStatus: null }), (e) => mismatch(e) && /does not list return type 5/.test(e.message));
    const none = negotiateReasonsFilters([], { returnType: 1, cargoStatus: null })[0];
    assert.deepEqual([none.verdict, none.unverifiable[0].reason], ['unverified', 'no_rows']);
    // the platform ignoring the parameter shows as a row of another type
    await failsWith({ id: [ID.r1], view: ['negotiate-reasons'] }, { negoRaw: [{ value: 1, name: 'x', return_types: [2] }] }, (e) => mismatch(e) && /did not apply/.test(e.message));
});

test('--raw carries the companies and the gray answer too; a gray key the platform does not name is a problem and a note; a clean run has no note', async () => {
    const { out } = await runWith({ view: ['companies,gates'], raw: true }, {});
    assert.deepEqual(Object.keys(out.result.raw).sort(), ['companies', 'gates']);
    assert.equal(out.result.raw.companies.length, 2);
    assert.equal(out.result.raw.gates.configs.after_sale_ark_negotiate, 1);
    const miss = await runWith({ view: ['gates'] }, { break: { 'after-sales/gray/config/get_by_scene_keys': () => ok({ success: true, code: 0, configs: { other: 1 } }) } });
    assert.deepEqual(miss.out.result.gates.enabled, { after_sale_ark_negotiate: null });
    assert.ok(miss.out.result.problems.some((p) => /does not name after_sale_ark_negotiate/.test(p)));
    assert.ok(miss.h.notes.some((n) => /\[INCOMPLETE\] aftersale-negotiation/.test(n)));
    assert.equal(miss.out.result.complete, false);
    const clean = await runWith({ view: ['gates'] }, {});
    assert.deepEqual([clean.out.result.complete, clean.out.result.problems, clean.h.notes], [true, [], []]);
});

test('the page\'s recommended-scene table agrees only when the same scenes are named; the id lists of reasons against guidance are sorted', () => {
    const one = (id, types) => guidanceOf([{ reject_reason_id: id, reject_reason_name: 'x', recommended_negotiate_scene_types: types }])[0].pageTable;
    assert.deepEqual(one(10060, ['26']), { scenes: [26], agrees: true });
    assert.deepEqual(one(10060, ['24']), { scenes: [26], agrees: false });
    assert.deepEqual(one(10060, []), { scenes: [26], agrees: false });
    assert.deepEqual(one(10170, ['3', '24', '25']), { scenes: [25, 24, 3], agrees: true }, 'the order does not matter');
    assert.deepEqual(one(10170, ['24', '25']), { scenes: [25, 24, 3], agrees: false });
    const reasons = [30, 10, 20, 50, 5, 15].map((n) => ({ rejectReasonId: n }));
    const guidance = [20, 40, 30, 10, 45, 41].map((n) => ({ rejectReasonId: n }));
    assert.deepEqual(reasonsVsGuidance(reasons, guidance), { inBoth: [10, 20, 30], onlyInReasons: [5, 15, 50], onlyInGuidance: [40, 41, 45] });
});

test('the module\'s registered reads are exactly the five POSTs it sends; every write that sits beside them in the page is NOT a read', () => {
    const regs = READ_POSTS.map(([p]) => p).filter((p) => /after-sales\/(gray|return_seller_reject_guidance|seller\/reject\/recommend|ark_return_reasons)|promiss\/express\/detail/.test(p)).sort();
    assert.deepEqual(regs, [
        '/api/edith/after-sales/ark_return_reasons', '/api/edith/after-sales/gray/config/get_by_scene_keys', '/api/edith/after-sales/return_seller_reject_guidance/list',
        '/api/edith/after-sales/seller/reject/recommend/solution', '/api/edith/promiss/express/detail',
    ]);
    for (const [method, p] of [
        ['POST', '/api/edith/after-sale/arbitrate/supply_proof'], ['POST', '/api/edith/after-sales/create_negotiate'], ['POST', '/api/edith/after-sales/update_negotiate'],
        ['POST', '/api/edith/after-sales/audit_with_dialog/R900000000000001'], ['POST', '/api/edith/after-sales/returns/R900000000000001/reception/reject_with_dialog'],
        ['POST', '/api/edith/after-sales/agree_auto_reject_audit'], ['POST', '/api/edith/after-sales/reject-warning-check'], ['POST', '/api/edith/promiss/express/agree'],
        ['POST', '/api/edith/promiss/express/modify'], ['POST', '/api/edith/promiss/express/reject'], ['POST', '/api/edith/after-sales/assistant/create'], ['POST', '/api/edith/after-sales/assistant/update'],
        ['POST', '/api/edith/after-sales/assistant/change'], ['POST', '/api/edith/after-sales/logistic_intercept/validate'], ['POST', '/api/edith/after-sales/logistic_intercept/create'],
        ['POST', '/api/edith/after-sales/decrypt_user_info'], ['POST', '/api/edith/compensation'], ['POST', '/api/edith/compensations'], ['POST', '/api/edith/fast_refund/set_fast_refund'],
        ['PUT', '/api/edith/after-sales/exchange/express'], ['POST', '/api/edith/after-sales/batch/audit'], ['POST', '/api/edith/after-sales/one/click/reception'],
    ]) assert.equal(isReadRequest(method, p, '{}'), false, `${method} ${p}`);
});

test('a linked-operation list that is not a list is refused too', () => {
    assert.throws(() => rejectReasonsOf({ rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', linked_operation_list: {} }] }), mismatch);
    assert.throws(() => rejectReasonsOf({ rems_reject_reason_list: [{ reject_reason_id: 1, reject_reason_name: 'a', linked_operation_list: 'x' }] }), mismatch);
});

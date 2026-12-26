// aftersale-arbitration against a simulated platform that copies what the real one answered on 2026-10-13 (docs/VALIDATION.md §三十五), on 19 returns that are all FINISHED or
// CANCELLED and none disputed: the arbitration list of such a return is an answer with NO `data` key, the photos are [{icon, image}] and equal the list row's own count, the
// reimbursement is `data: null`, the reimbursement dialog's detail is HTTP 200 / code -1 / success false / "报销单不存在", the insurance of a shop that has not enabled it is
// `{seller_carriage_insurance_enabled: false}`, and the interception log of a return never intercepted is HTTP 200 / code 0 / success FALSE / "成功" with an inner message. Values are
// made up. What is asserted is what the command sends, what it returns or refuses — and that no photo link, buyer id or buyer word is in the output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    ARBITRATION_PATHS, DEFAULT_VIEWS, INSURANCE_STATUS, INTERCEPT_REFUSAL, NO_INTERCEPT_LOG, NO_REIMBURSEMENT, REIMBURSEMENT_REFUSAL, VIEWS, configQuery, disputeOfRow, insuranceOf, insuranceQuery,
    interceptLogOf, interceptLogQuery, noInterceptLog, noReimbursementOrder, photosOf, photosPath, photosQuery, recordsOf, recordsPath, recordsQuery, reimbursementDetailBody,
    reimbursementAgreement, reimbursementDetailOf, reimbursementOf, reimbursementQuery, supplyConfigOf, ticketOf, viewsOf,
} from '../src/ark/aftersale-arbitration.mjs';
import * as cmd from '../src/commands/aftersale-arbitration.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── fixtures ──

const SECRET = { buyer: 'BUYER-ID-SECRET-777', link: 'https://img.example/SECRET-PHOTO-LINK-1.jpg', words: 'BUYER-WORDS-SECRET', msg: 'MESSAGE-SECRET', ruling: 'RULING-TEXT-SECRET' };
const ok = (data) => (data === undefined ? { code: 0, success: true, msg: 'ok' } : { code: 0, success: true, msg: 'ok', data });
const T0 = Date.parse('2026-09-10T10:00:00+08:00');
const ret = (n, over = {}) => ({
    returns_id: `R9000000000000${String(n).padStart(2, '0')}`, package_id: `P9000000000000${String(n).padStart(2, '0')}`, status: 4, return_type: 1, time: T0 + n * 60000, deadline_for_sort: 0, skus: [],
    user_id: SECRET.buyer, dispute_status: 0, arbitrable: false, proof_photos: [], ...over,
});
const photoRow = { bizName: 'sale', cloudType: 4, fileId: 'refund_proof_photos/AAA', isSecret: false, scene: 'refund_proof' };
const RETURNS = [ret(1), ret(2, { proof_photos: [photoRow] }), ret(3, { status: 5, return_type: 5 }), ret(4, { package_id: 'P900000000000001' }), ret(5, { dispute_status: 4, arbitrable: true })];
const ID = Object.fromEntries(RETURNS.map((r, i) => [`r${i + 1}`, r.returns_id]));

const RECORD = {
    ticketNo: 'TK202609100001', ticketStatusName: '平台处理中', createTime: '2026-09-11 10:00:00', guideTip: '提示文字', arbitrateDesc: SECRET.words,
    arbitrateProofPhotos: [{ url: SECRET.link, fileId: 'f1' }, { url: SECRET.link, fileId: 'f2' }], merchantSupplyProof: { histDataTicketUrlPc: 'https://x.example/ticket' },
    merchantMessages: [{ text: SECRET.msg }], userMessages: [{ text: SECRET.msg }, { text: SECRET.msg }], platformActionDesc: SECRET.ruling, platformActionReasonDesc: SECRET.ruling,
};
// the reimbursement as the platform sent it for the one return that had one (values made up): the DTO under the wire's spelling d_t_o, the time in epoch ms, the amount in 分
const DTO = { reimbursement_status: 401, apply_express_amount: 0, reimbursement_amount: 1234, reimbursement_time: 1790000000000, reimbursement_text: '平台识别到本次售后存在商家责任，用户已申请运费报销', reimbursement_status_text: '审核通过, 打款成功' };
const DTO_ANSWER = { seller_express_fee_reimbursement_d_t_o: DTO };
// …and its detail: the amounts are TEXT in 元, min_change_amount_fen and new_post_fee are 分
const DETAIL = {
    success: true, code: 0, message: 'ok',
    detail_info: {
        support_negotiation: false, negotiation_tip: '运费处理前请与买家达成一致', top_notice: '平台将提供便捷处理链路', negotiation_config: { negotiation_type: 1, new_post_fee: 0 },
        fee_detail_info: { total_refund_amount: '270.34', is_combine_post: false, compensation_amount_supplement: '本单无退货补运费', compensate_buyer_return_express_fee: '12.34', promise_reimburse_express_fee: '0.00', min_change_amount_fen: 0, order_refund_amount: '258.00', original_compensation_amount: '12.34' },
    },
};

// ── the simulated platform ──

/** cfg: returns, records ({id → data}), photos ({id → rows}), reimbursement ({id → data}), detail ({id → 'none' | data}), insurance ({pkg → data}), log ({id → 'none' | data | function}), break */
function platform(cfg = {}) {
    const returns = cfg.returns ?? RETURNS;
    return (r) => {
        const key = `${r.method} ${r.path}`;
        const q = new URLSearchParams(r.search);
        let a;
        if (key === 'GET after-sales/returns/v3') {
            const kw = (q.get('keywords') ?? '').split(',').filter(Boolean);
            const rows = returns.filter((x) => kw.length === 0 || kw.includes(x.returns_id));
            a = ok({ total_count: rows.length, after_sales: rows });
        } else if (r.method === 'GET' && /^after-sale\/arbitrate\/[^/]+\/list$/.test(r.path)) {
            const id = r.path.split('/')[2];
            a = ok((cfg.records ?? {})[id]);
        } else if (r.method === 'GET' && /^after-sales\/returns\/[^/]+\/proof-photos\/v1$/.test(r.path)) {
            const id = r.path.split('/')[2];
            a = ok((cfg.photos ?? {})[id] ?? (returns.find((x) => x.returns_id === id)?.proof_photos ?? []).map(() => ({ icon: SECRET.link, image: SECRET.link })));
        } else if (key === 'GET after-sales/reimbursement') a = { code: 0, success: true, msg: '成功', data: (cfg.reimbursement ?? {})[q.get('returns_id')] ?? null };
        else if (key === 'POST promiss/express/detail') {
            const d = (cfg.detail ?? {})[r.body.returns_id] ?? 'none';
            a = d === 'none' ? { code: -1, success: false, msg: '报销单不存在', data: { success: false, code: -1, message: '报销单不存在' } } : ok(d);
        } else if (key === 'GET fulfillment-data/carraige_insurance') a = { code: 0, success: true, msg: '成功', data: (cfg.insurance ?? {})[q.get('package_id')] ?? { seller_carriage_insurance_enabled: false } };
        else if (key === 'GET after-sales/logistic-status-logs') {
            const id = q.get('returns_id');
            const l = (cfg.log ?? {})[id] ?? 'none';
            const pkg = returns.find((x) => x.returns_id === id)?.package_id;
            a = l === 'none' ? { code: 0, success: false, msg: '成功', data: { success: false, message: '组装物流拦截异常日志失败', express_no: 'SF-SECRET-NO', package_id: pkg, skus: [{ sku_id: 'S1' }] } } : typeof l === 'function' ? l(pkg) : ok(l);
        } else if (key === 'GET after-sale/arbitrate/supply_proof/config') a = ok(cfg.config ?? { proof_examples: [{ title: 'x' }], arbitrate_supply_proof_reject_reasons: [{}, {}], arbitrate_concat_user_types: [], require_proof_desc: true });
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
const leaks = (v) => Object.entries(SECRET).filter(([, s]) => JSON.stringify(v).includes(s)).map(([k]) => k);

// ════════ requests ════════

test('the paths, queries and bodies are the page\'s; the buyer id comes from the list row and a row without one cannot be asked', () => {
    assert.equal(recordsPath('R1'), 'edith:/after-sale/arbitrate/R1/list');
    assert.equal(photosPath('R1'), 'edith:/after-sales/returns/R1/proof-photos/v1');
    assert.deepEqual([recordsQuery('R1'), photosQuery('R1')], [{ returns_id: 'R1' }, { returns_id: 'R1' }]);
    assert.deepEqual(configQuery('TK1', 'R1'), { ticket_no: 'TK1', after_sale_id: 'R1', supply_proof_type: 1 });
    assert.deepEqual(Object.keys(configQuery('TK1', 'R1')), ['ticket_no', 'after_sale_id', 'supply_proof_type']);
    const row = RETURNS[0];
    assert.deepEqual(reimbursementQuery(row), { returns_id: row.returns_id, user_id: SECRET.buyer });
    for (const bad of [{ ...row, user_id: undefined }, { ...row, user_id: '' }, { ...row, user_id: 5 }]) assert.throws(() => reimbursementQuery(bad), mismatch);
    assert.deepEqual(reimbursementDetailBody(row), { include_operation_logs: false, include_proof_photos: true, returns_id: row.returns_id });
    assert.deepEqual(insuranceQuery(row), { package_id: row.package_id, need_seller_carriage_insurance_enabled: true });
    assert.deepEqual(interceptLogQuery('R1'), { returns_id: 'R1', return_log: true });
    assert.equal(ARBITRATION_PATHS.reimbursementDetail, 'edith:/promiss/express/detail');
});

test('views and --ticket', () => {
    assert.deepEqual(viewsOf({}), [...DEFAULT_VIEWS]);
    assert.deepEqual(viewsOf({ view: ['all'] }), [...VIEWS]);
    assert.deepEqual(viewsOf({ view: ['photos,records'] }), ['records', 'photos']);
    assert.throws(() => viewsOf({ view: ['nope'] }), usage);
    assert.equal(ticketOf({}), null);
    assert.equal(ticketOf({ ticket: ' TK-1_a2 ' }), 'TK-1_a2');
    for (const bad of ['a', 'a/b', 'x y', '', '../x']) assert.throws(() => ticketOf({ ticket: bad }), usage, bad);
});

// ════════ parsers: strict ════════

test('recordsOf: no data key is "no record" (the form seen), null is read the same and said; an object lists the current then the history, the buyer\'s words as counts and lengths', () => {
    assert.deepEqual(recordsOf(undefined), { dataForm: 'absent', records: 0, current: null, history: [] });
    assert.deepEqual(recordsOf(null), { dataForm: 'null', records: 0, current: null, history: [] });
    const r = recordsOf({ currentArbitrateOrder: RECORD, historyArbitrateOrderList: [{ ...RECORD, ticketNo: 'TK0' }] });
    assert.deepEqual([r.dataForm, r.records, r.current.ticketNo, r.history[0].ticketNo], ['object', 2, 'TK202609100001', 'TK0']);
    assert.deepEqual([r.current.ticketStatusName, r.current.createTime, r.current.buyerProofPhotos, r.current.merchantSupplyProof, r.current.merchantMessages, r.current.userMessages],
        ['平台处理中', '2026-09-11 10:00:00', 2, true, 1, 2]);
    assert.deepEqual([r.current.arbitrateDescChars, r.current.platformActionDescChars, r.current.guideTipChars], [SECRET.words.length, SECRET.ruling.length, 4]);
    assert.deepEqual(leaks(r), [], 'no words, links or messages');
    // the wire may be snake_case
    const s = recordsOf({ current_arbitrate_order: { ticket_no: 'TK9', ticket_status_name: 'x', arbitrate_proof_photos: [] }, history_arbitrate_order_list: [] });
    assert.deepEqual([s.records, s.current.ticketNo], [1, 'TK9']);
    assert.deepEqual(recordsOf({}).dataForm, 'object-without-record');
    for (const bad of ['x', 5, [], { currentArbitrateOrder: [] }, { currentArbitrateOrder: {} }, { currentArbitrateOrder: { ticketNo: '' } }, { currentArbitrateOrder: { ticketNo: 5 } },
        { currentArbitrateOrder: RECORD, historyArbitrateOrderList: {} }, { currentArbitrateOrder: RECORD, historyArbitrateOrderList: [null] }, { historyArbitrateOrderList: [RECORD] },
        { currentArbitrateOrder: { ...RECORD, arbitrateProofPhotos: {} } }, { currentArbitrateOrder: { ...RECORD, arbitrateDesc: 5 } }, { currentArbitrateOrder: { ...RECORD, merchantSupplyProof: 'x' } },
        { currentArbitrateOrder: { ...RECORD, createTime: {} } }]) {
        assert.throws(() => recordsOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 100));
    }
});

test('photosOf: a list of {icon, image} rows; the links are never returned; a missing list is not "no photos"', () => {
    const p = photosOf([{ icon: SECRET.link, image: SECRET.link }, { image: SECRET.link }]);
    assert.deepEqual([p.count, p.items, p.keys], [2, [{ hasImage: true, hasIcon: true }, { hasImage: true, hasIcon: false }], ['icon', 'image']]);
    assert.deepEqual(leaks(p), []);
    assert.deepEqual(photosOf([]), { count: 0, items: [], keys: [] });
    for (const bad of [undefined, null, {}, 'x', [null], [{}], [{ image: '' }], [{ image: 5 }], [{ icon: 5, image: 'x' }]]) assert.throws(() => photosOf(bad), mismatch, JSON.stringify(bad));
});

test('reimbursementOf: data null is "none" (seen); the DTO under the wire\'s spelling d_t_o is read — the amount in 分 with 元, the time in epoch ms and Beijing time, the platform\'s words; undefined is a changed answer', () => {
    assert.deepEqual(reimbursementOf(null), { present: false, dataForm: 'null', reimbursement: null });
    const r = reimbursementOf(DTO_ANSWER);
    assert.deepEqual([r.present, r.reimbursement.status, r.reimbursement.statusText, r.reimbursement.amount, r.reimbursement.time, r.reimbursement.applyExpressAmount, r.reimbursement.proofPhotos],
        [true, 401, '审核通过, 打款成功', { fen: 1234, yuan: 12.34 }, { ms: 1790000000000, beijing: '2026-09-21 22:13:20' }, 0, 0]);
    assert.match(r.reimbursement.text, /用户已申请运费报销/);
    assert.deepEqual(r.reimbursement.otherKeys, []);
    assert.deepEqual(leaks(r), []);
    for (const key of ['sellerExpressFeeReimbursementDTO', 'seller_express_fee_reimbursement_dto']) assert.equal(reimbursementOf({ [key]: DTO }).present, true, key);
    assert.equal(reimbursementOf({ seller_express_fee_reimbursement_d_t_o: null }).present, false);
    assert.deepEqual(reimbursementOf({}).dataForm, 'object-without-dto');
    assert.deepEqual(reimbursementOf({ seller_express_fee_reimbursement_d_t_o: { ...DTO, future_field: 1 } }).reimbursement.otherKeys, ['futureField']);
    const bare = (over) => ({ seller_express_fee_reimbursement_d_t_o: { ...DTO, ...over } });
    for (const bad of [undefined, 'x', 5, [], { seller_express_fee_reimbursement_d_t_o: [] }, bare({ reimbursement_amount: '12' }), bare({ reimbursement_status_text: 5 }), bare({ reimbursement_time: '2026-09-21' }),
        bare({ reimbursement_status: 'ok' }), bare({ apply_express_amount: '0' }), bare({ proof_photos: {} })]) {
        assert.throws(() => reimbursementOf(bad), mismatch, JSON.stringify(bad));
    }
});

test('the reimbursement dialog\'s "no order" needs the INNER answer to say the same words; with an order its notices, negotiation config and fee detail (元 TEXT) are read; anything else is not a shape the page reads', () => {
    assert.deepEqual(noReimbursementOrder({ success: false, code: -1, message: '报销单不存在' }), { exists: false, platformSaid: '报销单不存在' });
    for (const bad of [undefined, null, {}, { success: true, code: -1, message: '报销单不存在' }, { success: false, code: 0, message: '报销单不存在' }, { success: false, code: -1, message: '系统繁忙' }]) {
        assert.throws(() => noReimbursementOrder(bad), mismatch, JSON.stringify(bad));
    }
    const d = reimbursementDetailOf(DETAIL);
    assert.deepEqual([d.exists, d.supportNegotiation, d.negotiationTip, d.topNotice, d.otherKeys], [true, false, '运费处理前请与买家达成一致', '平台将提供便捷处理链路', []]);
    assert.deepEqual(d.negotiationConfig, { negotiationType: 1, newPostFee: { fen: 0, yuan: 0 } });
    assert.deepEqual(d.feeDetail.yuan, { totalRefundAmount: 270.34, orderRefundAmount: 258, compensateBuyerReturnExpressFee: 12.34, promiseReimburseExpressFee: 0, originalCompensationAmount: 12.34 });
    assert.deepEqual([d.feeDetail.minChangeAmountFen, d.feeDetail.isCombinePost, d.feeDetail.compensationAmountSupplement, d.feeDetail.otherKeys], [0, false, '本单无退货补运费', []]);
    const fee = (over) => ({ ...DETAIL, detail_info: { ...DETAIL.detail_info, fee_detail_info: { ...DETAIL.detail_info.fee_detail_info, ...over } } });
    for (const bad of [undefined, null, {}, { success: false, detail_info: {} }, { success: true }, { success: true, detail_info: [] }, { ...DETAIL, code: 1 },
        { ...DETAIL, detail_info: { ...DETAIL.detail_info, negotiation_config: [] } }, { ...DETAIL, detail_info: { ...DETAIL.detail_info, support_negotiation: 'no' } },
        { ...DETAIL, detail_info: { ...DETAIL.detail_info, top_notice: 5 } }, { ...DETAIL, detail_info: { ...DETAIL.detail_info, negotiation_config: { new_post_fee: '0' } } },
        fee({ total_refund_amount: 270.34 }), fee({ order_refund_amount: 'about 258' }), fee({ min_change_amount_fen: '0' }), fee({ is_combine_post: 'no' }), fee({ compensation_amount_supplement: 5 }),
        { ...DETAIL, detail_info: { ...DETAIL.detail_info, fee_detail_info: [] } }]) {
        assert.throws(() => reimbursementDetailOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 110));
    }
    assert.deepEqual(REIMBURSEMENT_REFUSAL, { message: '报销单不存在', code: -1, httpStatus: 200 });
    assert.equal(NO_REIMBURSEMENT.message, '报销单不存在', 'the words as observed');
});

test('reimbursementAgreement: the amount in 分 against the detail\'s 元 text, the total against the order refund plus the freight, the order refund against the list row — reported, each only when both sides are there', () => {
    const r = reimbursementOf(DTO_ANSWER).reimbursement;
    const d = reimbursementDetailOf(DETAIL);
    assert.deepEqual(reimbursementAgreement(r, d, { refund_fee: 258 }), { amountFenVsFeeDetailYuan: true, totalVsOrderRefundPlusFreight: true, orderRefundVsListRowRefundFee: true });
    assert.deepEqual(reimbursementAgreement({ ...r, amount: { fen: 1100, yuan: 11 } }, d, { refund_fee: 258 }).amountFenVsFeeDetailYuan, false);
    assert.equal(reimbursementAgreement(r, d, { refund_fee: 257 }).orderRefundVsListRowRefundFee, false);
    assert.deepEqual(reimbursementAgreement(null, null, {}), {});
    assert.deepEqual(reimbursementAgreement(r, null, { refund_fee: 258 }), {});
    assert.equal(reimbursementAgreement(r, { feeDetail: { yuan: { totalRefundAmount: 500, orderRefundAmount: 258, compensateBuyerReturnExpressFee: 12.34 } } }, {}).totalVsOrderRefundPlusFreight, false);
});

test('insuranceOf: {seller_carriage_insurance_enabled: false} is the shop without it (no insurance key); an absent flag is null — unknown, not off; an insurance is read in 分 with 元 and the page\'s status words', () => {
    assert.deepEqual(insuranceOf({ seller_carriage_insurance_enabled: false }), { sellerEnabled: false, insurance: null, otherKeys: [] });
    assert.equal(insuranceOf({}).sellerEnabled, null);
    const i = insuranceOf({ seller_carriage_insurance_enabled: true, insurance: { policy_no: 'POL-1', status: 2, insurance_type: 1, red_premium: 150, user_indemnity: 800, effective_date: 1790000000000, extra: 1 } });
    assert.deepEqual([i.sellerEnabled, i.insurance.policyNo, i.insurance.status, i.insurance.statusName, i.insurance.redPremium, i.insurance.userIndemnity, i.insurance.otherKeys], [true, 'POL-1', 2, '生效中', { fen: 150, yuan: 1.5 }, { fen: 800, yuan: 8 }, ['extra']]);
    assert.equal(INSURANCE_STATUS[7], '生效异常');
    for (const bad of [undefined, null, [], { seller_carriage_insurance_enabled: 'false' }, { insurance: [] }, { insurance: { policy_no: 5 } }, { insurance: { red_premium: '1' } }]) assert.throws(() => insuranceOf(bad), mismatch, JSON.stringify(bad));
});

test('the interception log: "no log" needs the inner success false, the words seen and THIS return\'s package; a log needs its list; another package is refused', () => {
    assert.deepEqual(noInterceptLog({ success: false, message: NO_INTERCEPT_LOG.innerMessage, package_id: 'P1', express_no: 'X' }, 'P1'), { logged: false, platformSaid: NO_INTERCEPT_LOG.innerMessage, ownerChecked: true });
    for (const bad of [undefined, null, {}, { success: true, message: NO_INTERCEPT_LOG.innerMessage, package_id: 'P1' }, { success: false, message: '别的原因', package_id: 'P1' }, { success: false, message: NO_INTERCEPT_LOG.innerMessage },
        { success: false, message: NO_INTERCEPT_LOG.innerMessage, package_id: 'P2' }]) assert.throws(() => noInterceptLog(bad, 'P1'), mismatch, JSON.stringify(bad));
    const l = interceptLogOf({ logisticInterceptStatusLogs: [{}, {}], packageId: 'P1', expressNo: 'X' }, 'P1');
    assert.deepEqual([l.logged, l.entries, l.ownerChecked], [true, 2, true]);
    assert.equal(interceptLogOf({ logisticInterceptStatusLogs: [] }, 'P1').ownerChecked, false);
    for (const bad of [undefined, null, {}, { logisticInterceptStatusLogs: {} }, { success: false, logisticInterceptStatusLogs: [] }, { logisticInterceptStatusLogs: [], packageId: 'P2' }]) assert.throws(() => interceptLogOf(bad, 'P1'), mismatch, JSON.stringify(bad));
    assert.deepEqual(INTERCEPT_REFUSAL, { message: '成功', code: 0, httpStatus: 200 });
});

test('supplyConfigOf counts and names; disputeOfRow reports the return\'s own dispute fields and its photo count, without asserting a rule', () => {
    const c = supplyConfigOf({ proof_examples: [{}], arbitrate_supply_proof_reject_reasons: [{}, {}], require_proof_desc: false });
    assert.deepEqual([c.proofExamples, c.rejectReasons, c.concatUserTypes, c.requireProofDesc], [1, 2, null, false]);
    for (const bad of [undefined, null, [], { proof_examples: {} }, { require_proof_desc: 'yes' }]) assert.throws(() => supplyConfigOf(bad), mismatch);
    assert.deepEqual(disputeOfRow(RETURNS[0]), { disputeStatus: 0, disputeStatusName: '无纠纷', arbitrable: false, listRowProofPhotos: 0 });
    assert.deepEqual(disputeOfRow(RETURNS[4]), { disputeStatus: 4, disputeStatusName: '待商家举证', arbitrable: true, listRowProofPhotos: 0 });
    assert.equal(disputeOfRow({ dispute_status: 99 }).disputeStatusName, null);
});

// ════════ the command ════════

test('default: the lookup, then the arbitration records and the photos of each return — signed as the after-sales app; no data key is "no record"; no link, buyer id or word in the output', async () => {
    const { out, h } = await runWith({ id: [`${ID.r1},${ID.r2}`] }, {});
    assert.deepEqual(reqs(h).map((x) => x.split('?')[0]), [
        'GET after-sales/returns/v3', `GET after-sale/arbitrate/${ID.r1}/list`, `GET after-sales/returns/${ID.r1}/proof-photos/v1`, `GET after-sale/arbitrate/${ID.r2}/list`, `GET after-sales/returns/${ID.r2}/proof-photos/v1`,
    ]);
    assert.equal(h.seen[1].search, `?returns_id=${ID.r1}`);
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark', r.path);
    const [a, b] = out.result.returns;
    assert.deepEqual([a.records.dataForm, a.records.records, a.photos.count, a.photos.listRowProofPhotos, a.photos.agreesWithListRow], ['absent', 0, 0, 0, true]);
    assert.deepEqual([b.photos.count, b.photos.listRowProofPhotos, b.photos.agreesWithListRow], [1, 1, true]);
    assert.deepEqual([a.status, a.statusName, a.disputeStatus, a.disputeStatusName, a.arbitrable], [4, '售后已完成', 0, '无纠纷', false]);
    assert.deepEqual([out.result.complete, out.result.problems, out.sensitive, out.result.ownerChecked], [true, [], false, { records: false, photos: false }]);
    assert.deepEqual(leaks(out.result), []);
});

test('a photo read that disagrees with the list row\'s own count is a named problem; a return that says it is disputed while the platform lists no record is a note, not an error', async () => {
    const { out, h } = await runWith({ id: [`${ID.r1},${ID.r5}`] }, { photos: { [ID.r1]: [{ icon: 'a', image: 'b' }] } });
    const a = out.result.returns.find((x) => x.returnsId === ID.r1);
    assert.equal(a.photos.agreesWithListRow, false);
    assert.ok(out.result.problems.some((p) => new RegExp(`${ID.r1}: the photo read has 1 photos, the list row's proof_photos 0`).test(p)));
    assert.equal(out.result.complete, false);
    assert.ok(h.notes.some((n) => /\[INCOMPLETE\] aftersale-arbitration/.test(n)));
    const d = out.result.returns.find((x) => x.returnsId === ID.r5);
    assert.match(d.notes[0], /dispute_status 4 but the platform lists no arbitration record/);
});

test('records with data: the current and the history listed, counts only; the supply-proof config is asked only with a ticket — the record\'s own, or --ticket — and never without one', async () => {
    const data = { currentArbitrateOrder: RECORD, historyArbitrateOrderList: [] };
    const none = await runWith({ id: [ID.r1], view: ['config'] }, {});
    assert.deepEqual(reqs(none.h).map((x) => x.split('?')[0]), ['GET after-sales/returns/v3', `GET after-sale/arbitrate/${ID.r1}/list`], 'records are read to find the ticket; the config is not asked without one');
    assert.deepEqual([none.out.result.returns[0].config.asked, /no current arbitration record/.test(none.out.result.returns[0].config.reason)], [false, true]);
    const withRecord = await runWith({ id: [ID.r1], view: ['records', 'config'] }, { records: { [ID.r1]: data } });
    const cfg = withRecord.h.seen.at(-1);
    assert.deepEqual([cfg.path, cfg.search], ['after-sale/arbitrate/supply_proof/config', `?ticket_no=TK202609100001&after_sale_id=${ID.r1}&supply_proof_type=1`]);
    assert.deepEqual(withRecord.out.result.returns[0].config, { asked: true, proofExamples: 1, rejectReasons: 2, concatUserTypes: 0, requireProofDesc: true, keys: ['arbitrate_concat_user_types', 'arbitrate_supply_proof_reject_reasons', 'proof_examples', 'require_proof_desc'] });
    assert.equal(withRecord.out.result.returns[0].records.current.ticketNo, 'TK202609100001');
    assert.deepEqual(leaks(withRecord.out.result), []);
    const ticket = await runWith({ id: [ID.r1], view: ['config'], ticket: 'TK-OWN-1' }, {});
    assert.equal(ticket.h.seen.at(-1).search, `?ticket_no=TK-OWN-1&after_sale_id=${ID.r1}&supply_proof_type=1`);
    await failsWith({ id: [`${ID.r1},${ID.r2}`], view: ['config'], ticket: 'TK-OWN-1' }, {}, usage);
    await failsWith({ id: [ID.r1], view: ['records'], ticket: 'TK-OWN-1' }, {}, usage);
});

test('reimbursement: the buyer id goes in the query as the page sends it and is never returned; data null is "none"; with a DTO the amount is 分 and 元 and the platform\'s words are shown', async () => {
    const { out, h } = await runWith({ id: [`${ID.r1},${ID.r2}`], view: ['reimbursement'] }, { reimbursement: { [ID.r2]: DTO_ANSWER } });
    const asked = h.seen.filter((r) => r.path === 'after-sales/reimbursement');
    assert.deepEqual(asked.map((r) => r.search), [`?returns_id=${ID.r1}&user_id=${SECRET.buyer}`, `?returns_id=${ID.r2}&user_id=${SECRET.buyer}`]);
    const [a, b] = out.result.returns;
    assert.deepEqual([a.reimbursement.present, a.reimbursement.dataForm], [false, 'null']);
    assert.deepEqual([b.reimbursement.present, b.reimbursement.reimbursement.amount, b.reimbursement.reimbursement.statusText], [true, { fen: 1234, yuan: 12.34 }, '审核通过, 打款成功']);
    assert.deepEqual(leaks(out.result), [], 'neither the buyer id nor any word of the buyer');
});

test('reimbursement-detail: "报销单不存在" is "no order" only as HTTP 200 / code -1 / success false with the inner words; the same words on an HTTP failure or with another inner answer are errors', async () => {
    const { out } = await runWith({ id: [ID.r1], view: ['reimbursement-detail'] }, {});
    assert.deepEqual(out.result.returns[0].reimbursementDetail, { exists: false, platformSaid: '报销单不存在' });
    const withOrder = await runWith({ id: [ID.r1], view: ['reimbursement-detail'] }, { detail: { [ID.r1]: DETAIL } });
    assert.equal(withOrder.out.result.returns[0].reimbursementDetail.exists, true);
    assert.equal(withOrder.out.result.returns[0].reimbursementAgreement, undefined, 'the agreement needs both reads');
    // both reads together: the agreement is reported, and a disagreement is a named problem
    const both = await runWith({ id: [ID.r1], view: ['reimbursement', 'reimbursement-detail'] }, { reimbursement: { [ID.r1]: DTO_ANSWER }, detail: { [ID.r1]: DETAIL }, returns: [ret(1, { refund_fee: 258 })] });
    assert.deepEqual(both.out.result.returns[0].reimbursementAgreement, { amountFenVsFeeDetailYuan: true, totalVsOrderRefundPlusFreight: true, orderRefundVsListRowRefundFee: true });
    assert.deepEqual(both.out.result.problems, []);
    const off = await runWith({ id: [ID.r1], view: ['reimbursement', 'reimbursement-detail'] }, { reimbursement: { [ID.r1]: { seller_express_fee_reimbursement_d_t_o: { ...DTO, reimbursement_amount: 1000 } } }, detail: { [ID.r1]: DETAIL }, returns: [ret(1, { refund_fee: 258 })] });
    assert.equal(off.out.result.complete, false);
    assert.ok(off.out.result.problems.some((p) => /two reimbursement reads disagree \(amountFenVsFeeDetailYuan\)/.test(p)));
    await failsWith({ id: [ID.r1], view: ['reimbursement-detail'] }, { break: { 'promiss/express/detail': () => ({ __status: 500, code: -1, success: false, msg: '报销单不存在', data: null }) } }, (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === 500);
    await failsWith({ id: [ID.r1], view: ['reimbursement-detail'] }, { break: { 'promiss/express/detail': () => ({ code: -1, success: false, msg: '报销单不存在', data: { success: true } }) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['reimbursement-detail'] }, { break: { 'promiss/express/detail': () => ({ code: -2, success: false, msg: '报销单不存在', data: null }) } }, (e) => e.code === 'PLATFORM_ERROR');
    await failsWith({ id: [ID.r1], view: ['reimbursement-detail'] }, { break: { 'promiss/express/detail': () => ({ code: -1, success: false, msg: '系统繁忙', data: null }) } }, (e) => e.code === 'PLATFORM_ERROR' && /系统繁忙/.test(e.message));
});

test('insurance is read once per package (returns that share one are not asked twice) and says only what the platform says', async () => {
    const { out, h } = await runWith({ id: [`${ID.r1},${ID.r4}`], view: ['insurance'] }, {});
    assert.equal(h.seen.filter((r) => r.path === 'fulfillment-data/carraige_insurance').length, 1, 'r1 and r4 share P900000000000001');
    assert.equal(h.seen.at(-1).search, `?package_id=${RETURNS[0].package_id}&need_seller_carriage_insurance_enabled=true`);
    assert.deepEqual(out.result.returns.map((x) => x.insurance.sellerEnabled), [false, false]);
});

test('intercept-log: code 0 / success false / "成功" with the inner words and THIS package is "no log"; another package, other words or a changed shape are refused', async () => {
    const { out } = await runWith({ id: [ID.r1], view: ['intercept-log'] }, {});
    assert.deepEqual(out.result.returns[0].interceptLog, { logged: false, platformSaid: '组装物流拦截异常日志失败', ownerChecked: true });
    assert.deepEqual(out.result.ownerChecked, { 'intercept-log': true });
    assert.deepEqual(leaks({ ...out.result }), []);
    await failsWith({ id: [ID.r1], view: ['intercept-log'] }, { log: { [ID.r1]: () => ({ code: 0, success: false, msg: '成功', data: { success: false, message: '组装物流拦截异常日志失败', package_id: 'P000000000000000' } }) } }, (e) => mismatch(e) && /another package/.test(e.message));
    await failsWith({ id: [ID.r1], view: ['intercept-log'] }, { log: { [ID.r1]: () => ({ code: 0, success: false, msg: '成功', data: { success: false, message: '别的原因', package_id: RETURNS[0].package_id } }) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['intercept-log'] }, { log: { [ID.r1]: () => ({ code: 0, success: false, msg: '系统繁忙', data: null }) } }, (e) => e.code === 'PLATFORM_ERROR');
    await failsWith({ id: [ID.r1], view: ['intercept-log'] }, { log: { [ID.r1]: () => ({ __status: 500, code: 0, success: false, msg: '成功', data: { success: false, message: '组装物流拦截异常日志失败', package_id: RETURNS[0].package_id } }) } }, (e) => e.code === 'PLATFORM_ERROR');
    const withLog = await runWith({ id: [ID.r1], view: ['intercept-log'] }, { log: { [ID.r1]: { logisticInterceptStatusLogs: [{ a: 1 }], packageId: RETURNS[0].package_id } } });
    assert.deepEqual([withLog.out.result.returns[0].interceptLog.logged, withLog.out.result.returns[0].interceptLog.entries], [true, 1]);
});

test('an unknown id is NOT_FOUND after one request; the account-level gates take no return; every request is a registered read', async () => {
    const h = await failsWith({ id: ['R999999999999999'] }, {}, (e) => e.code === 'NOT_FOUND');
    assert.equal(h.seen.length, 1);
    const g = await runWith({ view: ['gates'] }, {});
    assert.deepEqual(reqs(g.h), ['POST after-sales/gray/config/get_by_scene_keys']);
    assert.deepEqual(g.h.seen[0].body, { scene_keys: ['after_sale_arbitrate_module', 'after_sale_ark_negotiate'] });
    assert.deepEqual(g.out.result.gates.enabled, { after_sale_arbitrate_module: true, after_sale_ark_negotiate: true });
    await failsWith({ view: ['gates'], id: [ID.r1] }, {}, usage);
    const { h: all } = await runWith({ id: [ID.r1], view: ['all'], ticket: undefined }, {});
    for (const r of all.seen) assert.equal(isReadRequest(r.method, new URL(r.url).pathname, r.body), true, `${r.method} ${r.path}`);
    for (const r of all.seen) assert.equal(/supply_proof$|agree|modify|reject|logistic_intercept|decrypt/.test(r.path), false, r.path);
});

test('a changed answer is refused view by view; --raw returns the answers whole (with the photo links and the buyer\'s words), marked sensitive', async () => {
    await failsWith({ id: [ID.r1], view: ['photos'] }, { photos: { [ID.r1]: undefined }, break: { [`after-sales/returns/${ID.r1}/proof-photos/v1`]: () => ok({ photos: [] }) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['records'] }, { records: { [ID.r1]: { currentArbitrateOrder: { ticketNo: 5 } } } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['reimbursement'] }, { break: { 'after-sales/reimbursement': () => ({ code: 0, success: true, msg: '成功' }) } }, mismatch);
    await failsWith({ id: [ID.r1], view: ['insurance'] }, { break: { 'fulfillment-data/carraige_insurance': () => ok('x') } }, mismatch);
    const { out, h } = await runWith({ id: [ID.r2], view: ['records', 'photos'], raw: true }, { records: { [ID.r2]: { currentArbitrateOrder: RECORD } } });
    assert.equal(out.sensitive, true);
    assert.deepEqual(leaks(out.result.raw).sort(), ['link', 'msg', 'ruling', 'words']);
    assert.deepEqual(leaks({ ...out.result, raw: undefined }), []);
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
});

// ════════ counter-examples for what a mutation check found unguarded ════════

test('--ticket given twice takes the last; empty words and zero values are kept as they are, not turned into null', () => {
    assert.equal(ticketOf({ ticket: ['TICKET-1', 'TICKET-2'] }), 'TICKET-2');
    const r = reimbursementOf({ seller_express_fee_reimbursement_d_t_o: { ...DTO, reimbursement_text: '' } });
    assert.equal(r.reimbursement.text, '', 'an empty text is an empty text');
    const d = reimbursementDetailOf({ ...DETAIL, detail_info: { ...DETAIL.detail_info, negotiation_config: { negotiation_type: 0, new_post_fee: 1999 } } });
    assert.deepEqual(d.negotiationConfig, { negotiationType: 0, newPostFee: { fen: 1999, yuan: 19.99 } });
    assert.deepEqual(reimbursementDetailOf({ ...DETAIL, detail_info: { ...DETAIL.detail_info, negotiation_config: {} } }).negotiationConfig, { negotiationType: null, newPostFee: null });
    const i = insuranceOf({ seller_carriage_insurance_enabled: true, insurance: { policy_no: 'P', effective_date: 0, give_money_at: 0, user_indemnity_text: '' } });
    assert.deepEqual([i.insurance.effectiveDate, i.insurance.giveMoneyAt, i.insurance.userIndemnityText], [0, 0, '']);
    assert.deepEqual(insuranceOf({ insurance: { policy_no: 'P' } }).insurance, { policyNo: 'P', status: null, statusName: null, insuranceType: null, effectiveDate: null, giveMoneyAt: null, redPremium: null, userIndemnity: null, userPlatformIndemnity: null, userIndemnityText: null, otherKeys: [] });
});

test('the dispute note: an undisputed return with no record has none; a disputed one with no record has it; a record that exists needs none', async () => {
    const { out } = await runWith({ id: [`${ID.r1},${ID.r5}`] }, {});
    const [a, d] = out.result.returns;
    assert.equal(a.notes, undefined, 'dispute_status 0 and no record is the ordinary case');
    assert.equal(d.notes.length, 1);
    const withRecord = await runWith({ id: [ID.r5] }, { records: { [ID.r5]: { currentArbitrateOrder: RECORD } } });
    assert.equal(withRecord.out.result.returns[0].notes, undefined);
});

test('--all reads the list 100 at a time; a list that stops short of its own total is a named problem, not a smaller account', async () => {
    const many = Array.from({ length: 105 }, (_, i) => ret(i + 1));
    const handler = platform({ returns: many });
    const h = harness((r) => {
        if (r.path === 'after-sales/returns/v3') {
            const q = new URLSearchParams(r.search);
            const page = Number(q.get('page'));
            return ok({ total_count: many.length, after_sales: many.slice((page - 1) * 100, page * 100) });
        }
        return handler(r);
    });
    const out = await cmd.run({ all: true, view: ['records'] }, h.ctx);
    assert.deepEqual(h.seen.filter((r) => r.path === 'after-sales/returns/v3').map((r) => new URLSearchParams(r.search).get('number')), ['100', '100']);
    assert.equal(out.result.returns.length, 105);
    assert.equal(out.result.complete, true);
    // the platform reports 120 but answers 100 and then nothing: not "the account has 100 returns"
    const short = harness((r) => {
        if (r.path === 'after-sales/returns/v3') {
            const page = Number(new URLSearchParams(r.search).get('page'));
            return ok({ total_count: 120, after_sales: page === 1 ? many.slice(0, 100) : [] });
        }
        return handler(r);
    });
    const s = await cmd.run({ all: true, view: ['records'] }, short.ctx);
    assert.equal(s.result.complete, false);
    assert.ok(s.result.problems.some((p) => /the return list: read 100 of 120/.test(p)), s.result.problems.join('|'));
    assert.ok(short.notes.some((n) => /\[INCOMPLETE\] aftersale-arbitration/.test(n)));
});

test('--raw carries the gray answer; a gray key the platform does not name is a problem and a note, not "off"; a clean run has no note', async () => {
    const { out } = await runWith({ view: ['gates'], raw: true }, {});
    assert.deepEqual(Object.keys(out.result.raw), ['gates']);
    assert.equal(out.result.raw.gates.configs.after_sale_arbitrate_module, 1);
    const miss = await runWith({ view: ['gates'] }, { break: { 'after-sales/gray/config/get_by_scene_keys': () => ok({ success: true, code: 0, configs: { arbitration: 1 } }) } });
    assert.deepEqual(miss.out.result.gates.enabled, { after_sale_arbitrate_module: null, after_sale_ark_negotiate: null });
    assert.equal(miss.out.result.complete, false);
    assert.ok(miss.out.result.problems.some((p) => /does not name after_sale_arbitrate_module, after_sale_ark_negotiate/.test(p)));
    assert.ok(miss.h.notes.some((n) => /\[INCOMPLETE\] aftersale-arbitration/.test(n)));
    const clean = await runWith({ view: ['gates'] }, {});
    assert.deepEqual([clean.out.result.complete, clean.h.notes], [true, []]);
});

test('--raw of a run with every per-return view carries each answer under its own key', async () => {
    const { out } = await runWith({ id: [ID.r2], view: ['records', 'photos', 'reimbursement', 'reimbursement-detail', 'insurance', 'intercept-log'], raw: true },
        { reimbursement: { [ID.r2]: DTO_ANSWER }, detail: { [ID.r2]: DETAIL } });
    const raw = out.result.raw[ID.r2];
    assert.deepEqual(Object.keys(raw).sort(), ['insurance', 'interceptLog', 'photos', 'records', 'reimbursement', 'reimbursementDetail']);
    assert.equal(raw.records, null, 'no data key is recorded as null');
    assert.equal(raw.photos.length, 1);
    assert.equal(raw.reimbursement.seller_express_fee_reimbursement_d_t_o.reimbursement_amount, 1234);
    assert.equal(raw.reimbursementDetail.detail_info.fee_detail_info.order_refund_amount, '258.00');
    assert.equal(raw.insurance.seller_carriage_insurance_enabled, false);
    assert.equal(raw.interceptLog.success, false);
    assert.equal(out.result.returns[0].reimbursementAgreement.amountFenVsFeeDetailYuan, true);
});

test('the insurance status words are the page\'s table, whole; an empty --view is refused; an empty policy number stays empty', () => {
    assert.deepEqual({ ...INSURANCE_STATUS }, { 1: '待生效', 2: '生效中', 3: '已赔付', 4: '赔付异常', 5: '已取消', 6: '已终止', 7: '生效异常' });
    assert.throws(() => viewsOf({ view: [' '] }), usage);
    assert.throws(() => viewsOf({ view: [','] }), usage);
    assert.equal(insuranceOf({ insurance: { policy_no: '' } }).insurance.policyNo, '');
    assert.equal(insuranceOf({ insurance: { status: 3 } }).insurance.statusName, '已赔付');
    assert.equal(insuranceOf({ insurance: { status: 3, status_name: '平台的话' } }).insurance.statusName, '平台的话', 'the platform\'s own words win over the page\'s table');
});

test('a record\'s state words are text, its unknown keys are named, a detail may have no fee detail (or a null one) and an empty supplement stays empty', () => {
    assert.throws(() => recordsOf({ currentArbitrateOrder: { ticketNo: 'TK1', ticketStatusName: 5 } }), mismatch);
    assert.deepEqual(recordsOf({ currentArbitrateOrder: { ticketNo: 'TK1', brandNewKey: 1, ticketStatusName: 'x' } }).current.otherKeys, ['brandNewKey']);
    assert.deepEqual(recordsOf({ currentArbitrateOrder: RECORD }).current.otherKeys, []);
    const bare = { success: true, code: 0, detail_info: { support_negotiation: true } };
    assert.equal(reimbursementDetailOf(bare).feeDetail, null);
    assert.equal(reimbursementDetailOf({ ...bare, detail_info: { ...bare.detail_info, fee_detail_info: null } }).feeDetail, null);
    const empty = reimbursementDetailOf({ ...DETAIL, detail_info: { ...DETAIL.detail_info, fee_detail_info: { ...DETAIL.detail_info.fee_detail_info, compensation_amount_supplement: '' } } });
    assert.equal(empty.feeDetail.compensationAmountSupplement, '');
});

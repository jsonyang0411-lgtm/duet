import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { requestOf, shellWord } from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { createdIds } from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import {
    AAVID, CREATE, DELIVERY, GFVERSION, OTHER_SHOP, P3, PA, PB, PC, PICK, PLAN_ID, ORDER_ID, PAIR, P, READ_BACK, ROI, SHOP, SIX_LISTINGS, U1, U2, U3, closedAll, fresh, flags, item, makeGo, pairFlags,
    pairRow, pickerRow, createsOf, writesOf, EXISTING_OVERALL, EXISTING_OVERALL_2, EXISTING_UNI, LIST, SUMMARY,
} from './qianchuan-create-overall-helpers.mjs';
import { GATE_READS } from './qianchuan-create-helpers.mjs';

// The write `qianchuan plan-create-overall-product`: ONE 商品乘方 · 商品自选 · 控成本 plan, for one (product, 抖音号) pair or several, with the body of the multi-抖音号 form
// (create-body-overall.mjs), against a fake 千川 platform behind the REAL page transport and the real dispatcher (test/qianchuan-create-overall-helpers.mjs). The platform's answers use only
// shapes the page's code reads or a live read showed. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const REAL = ['--execute'];
const PLAN_NAME = '测试商品乘方A';

/** The reads of a preview, in the order the command makes them: the page's reads, the pair-level guards, the ROI suggestion, the gates and the name checks. */
const readsFor = (pairs, products = pairs) => [
    `GET ${P.userInfo}`, `GET ${P.whitelist}`, `POST ${P.productDetail}`, ...Array(pairs).fill(PAIR), ...Array(products).fill(DELIVERY), ...Array(pairs).fill(PICK), ROI, ROI, ...GATE_READS,
    `POST ${P.nameExists}`, `GET ${P.checkText}`,
];
/** What a run reads again just before the send: the gates, the ROI suggestion, then the picker, then — the last read — the six plan listings. */
const preSendFor = (pairs) => [...GATE_READS, ROI, ROI, ...Array(pairs).fill(PICK), ...SIX_LISTINGS];
const ONE = readsFor(1);
const RUN_ONE = [...ONE, ...preSendFor(1), CREATE, ...READ_BACK];
const blockedOf = (r) => r.json().blocked;

// What the multi form's transformers merge for the default fixture (one pair, the account's flags, 智能优惠券 off, a long-running plan, AIGC after an official 抖音号): the wire text. The text comes from an
// independent sketch that merges the outputs of the page's transformers in the page's order and imports nothing of the builder (qianchuan-create-overall-body.test.mjs).
const RUN_ONE_PAIR = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":true,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["1000000000000000011"],"productTagList":{"1000000000000000011":[101,102]},"iesCoreUserId":"1","autoAwemeMaterial":false,"blockAwemeUidList":[]},"createMultiProductsCreative":[{"productId":"1000000000000000011","awemeUID":"9200000000000011","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30050000","budgetMode":0,"scheduleType":1,"QCPXMode":1}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"9300000000000001\"}"}},"orderName":"测试商品乘方A","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["9200000000000011"]}}`;
const RUN_TWO_PAIRS = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":true,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["1000000000000000011","1000000000000000012"],"productTagList":{"1000000000000000011":[101,102]},"iesCoreUserId":"1","autoAwemeMaterial":false,"blockAwemeUidList":[]},"createMultiProductsCreative":[{"productId":"1000000000000000011","awemeUID":"9200000000000011","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"1000000000000000012","awemeUID":"9200000000000012","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000012","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30050000","budgetMode":0,"scheduleType":1,"QCPXMode":1}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"9300000000000001\"}"}},"orderName":"测试商品乘方A","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["9200000000000011","9200000000000012"]}}`;

test('the fixture tells its fields apart: every id, name and code the tests feed the command has its own value', () => {
    const values = [AAVID, SHOP, U1, U2, U3, PA, PB, PC, PLAN_ID, ORDER_ID, PLAN_NAME, OTHER_SHOP];
    assert.equal(new Set(values).size, values.length);
});

// ---- the preview ---------------------------------------------------------------------------------------------------------------------------------------------------

test('a preview READS in the page\'s order (the account, the product, the pair\'s 抖音号 row, the delivery type, the picker, the ROI suggestion, the gates, the name checks) and writes nothing: no create POST, exit 0, the request in the result', async () => {
    const r = await go(flags(), fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ONE);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.equal(res.command, 'plan-create-overall-product');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['adId', 'new-1', '(not created yet)', PLAN_NAME, 'PREVIEW']);
    assert.deepEqual(res.blocked, []);
    // the request that a run would send, with the account hidden; the same body as bodyPreview
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, P.create);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.deepEqual(JSON.parse(JSON.stringify(res.bodyPreview).replaceAll('<aavid>', AAVID)), JSON.parse(RUN_ONE_PAIR));
    assert.ok(!JSON.stringify(res.bodyPreview).includes(AAVID), 'the account is hidden in the body shown');
    assert.deepEqual(res.plan.pairs, [{ productId: PA, awemeUid: U1 }]);
    assert.equal(res.plan.bid, 'custom');
    assert.equal(res.plan.aigc.requested, 'auto');
    assert.equal(res.plan.aigc.sent, true);
    assert.match(res.note, /add --execute to write/);
    closedAll(r);
});

test('the preview says what the form is, what it does to other plans, what it rests on and what is NOT known — in the result and (for what matters before a send) on stderr only when a send is coming', async () => {
    const r = await go(flags(), fresh());
    const res = r.json();
    assert.equal(res.account.form, '/uni-creation/overall-product-multi');
    assert.equal(res.account.flags.inMultiAwemeWhiteList, true);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    // grade B stays (no native capture of the page's own request); the platform accepted this tool's body TWICE, 2026-10-10 (docs/VALIDATION.md sections 49 and 51): what the result says on every run must be true now
    assert.match(res.evidence.basis, /no native request of the page was captured \(seenOnTheWire is false for that\), and the platform ACCEPTED this tool's body twice, 2026-10-10 \(docs\/VALIDATION\.md sections 49 and 51, plans 1878617689090128 and 1878647548477636: one pair, 控成本, a start ten days ahead, --aigc off, both times\), so what it accepts beyond those runs is not known/);
    assert.doesNotMatch(res.evidence.basis, /has ever been captured or sent|none has been sent|body once|beyond that run is not known/, 'a create was sent: twice, for real');
    const effects = res.platformEffects.join(' ');
    assert.match(effects, /can DELETE mutually exclusive 全域 plans of the same product and 抖音号 and ends 小店随心推 orders: irreversible/);
    assert.match(effects, /this command refuses a pair another plan holds, which is why/);
    assert.match(effects, /created ON/);
    assert.match(effects, /--pause-after-create/);
    const notKnown = res.notKnown.join(' | ');
    for (const word of [/beyond the two real creates of 2026-10-10/, /enableAigcCreative/, /ON or paused|created ON/, /deletes or pauses/, /channelInfo/, /plan limit/]) assert.match(notKnown, word);
    // what the two real runs (2026-10-10, docs/VALIDATION.md sections 49 and 51) settled is no longer listed as unknown, and what they left open stays listed
    assert.doesNotMatch(notKnown, /never been seen on the wire|ever captured or sent|the first real run is the proof|The first real create settles it|none has been seen|none was ever made/);
    assert.doesNotMatch(notKnown, /beyond the one real create|ran once for real|The one real create|the one real create|was read once \(|WAS sent on the real run/, 'the sentences of the first real run alone are gone');
    assert.equal(res.notKnown[0], 'What the platform accepts beyond the two real creates of 2026-10-10 is not known: it accepted the body of one pair both times (控成本, a start ten days ahead, 智能优惠券 off, --aigc off, --pause-after-create; docs/VALIDATION.md sections 49 and 51) and the body of TWO pairs once (2026-10-12, section 60, through plan-create-batch --scene overall: both test products and one 抖音号 in one plan, VERIFIED_SUCCESS); more than two pairs, --aigc on / auto / omit, --agreement and a start of today were never sent.');
    assert.match(notKnown, /--aigc off ran twice for real \(2026-10-10, accepted both times\) and --aigc on, auto and omit never, so which value a prefilled form sends is not known/);
    assert.match(notKnown, /Whether a new 乘方 plan is created ON or paused: the form has no status key \(inferred: ON\); the two real creates \(2026-10-10\) were paused 4 ms and 3 ms after their answers, before any read, so a new plan was never seen ON\. A create without --pause-after-create settles it/);
    assert.match(notKnown, /The two real creates, each on a pair no plan held, took and changed no other plan \(every plan listed before the send was listed after it, unchanged\)\./);
    assert.match(notKnown, /The detail of a plan made by this create was read twice \(2026-10-10, one pair each time: the read-back matched in every field, docs\/VALIDATION\.md sections 49 and 51\); the detail of a plan with two pairs was read in one run \(2026-10-12, section 60: the create's read-back matched in every field and plan-edit-detail showed both pairs\), of one with more never/);
    // the patient read of the listings after a create ran for real once (the second real create): what it did and what it did not meet
    assert.match(notKnown, /The patient read of the listings after a create ran for real once \(docs\/VALIDATION\.md section 51, the second real create: 7 reads, 57\.5 seconds of waiting, then the closing read of the other five listings, VERIFIED_SUCCESS\); what it did not meet on the real platform: the waits used up with a listing still not complete \(ACCEPTED_UNVERIFIED after 87\.5 seconds\), a listing read that fails after a real create, a closing read that finds a change, a plan listed in two tables of one snapshot\./);
    assert.doesNotMatch(notKnown, /cannot read the variable|this command cannot read/, 'the A/B variable of the redirect is read from user/info: nothing to confess');
    assert.match(notKnown, /What the comparison of the six plan listings can not see: the 小店随心推 orders and the 标准推广 plans are in no listing/);
    // the graph flow's second POST WAS sent on the first real run of 2026-10-10 (section 49; the account's graph flag was true): what is not known is what was not captured — the sentence says nothing of the second run's ROI reads
    assert.match(notKnown, /The second ROI-suggestion POST with the typed goal \(the graph flow, the inputs graphGoalOverrides builds from the baseline's answer\) WAS sent on the first real run of 2026-10-10 \(docs\/VALIDATION\.md section 49; the account's graph flag was true: the two previews and the execution each sent it, the execution once more right before the create; every answer passed this command's check and carried a cap\), where the live read of 2026-10-09 \(R5\) had sent the baseline input twice\./);
    assert.match(notKnown, /What is not known: the bytes of those requests were not captured and the page's own request was never compared with them on the wire, so that the page sends the same inputs rests on its code alone\./);
    assert.match(notKnown, /If the platform refuses the read, the run goes on as the page does, without a cap \(said in the caveats\), and the platform's own check at the create decides\./);
    assert.doesNotMatch(notKnown, /was never sent to the platform|never sent to the platform/, 'the graph flow\'s second POST is no longer called unsent');
    assert.match(notKnown, /Whether the platform looks at the trace at all/, 'what stays unknown about the trace');
    // the preview prints the way back too (the task: the pause and the delete with its name guard), with the id a run will have only after the create's answer as a placeholder
    assert.deepEqual(res.wayBack, {
        pause: 'qianchuan plan-switch --id <adId> --to off',
        delete: `qianchuan plan-delete --id <adId> --from ${JSON.stringify(PLAN_NAME)} (a delete: it cannot be undone)`,
    });
    // a blocked target creates nothing: there is no way back to print
    const blockedPreview = await go(flags(), fresh({ takenNames: new Set([PLAN_NAME]) }));
    assert.deepEqual(blockedPreview.json().blocked.length, 1);
    assert.equal(blockedPreview.json().wayBack, null, 'nothing would be created');
    assert.doesNotMatch(r.err, /evidence grade/, 'a preview says nothing on stderr about a send that is not coming');
});

test('a real create, with the identity check first: identity, the reads, the pre-send checks, ONE create POST, the read-back by the adId in the answer — VERIFIED_SUCCESS, the way back with its name guard, no restore', async () => {
    const r = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`, ...RUN_ONE]);
    assert.equal(createsOf(r).length, 1);
    assert.equal(r.factory.ledger.filter((l) => l.purpose === 'write').length, 1, 'the ledger counts exactly one write');
    assert.equal(r.factory.ledger[0].purpose, 'identity-precheck');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, PLAN_NAME);
    assert.match(item(r).detail, /acknowledged this target with no reported error, and a re-read shows the requested value/);
    assert.deepEqual(res.created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(res.wayBack, {
        pause: `qianchuan plan-switch --id ${PLAN_ID} --to off`,
        delete: `qianchuan plan-delete --id ${PLAN_ID} --from ${JSON.stringify(PLAN_NAME)} (a delete: it cannot be undone)`,
    });
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    // the read-back
    assert.equal(res.readBack.scene, 'overall');
    assert.equal(res.readBack.adlabScene, 1);
    assert.deepEqual(res.readBack.pairs, [`${PA}:${U1}`]);
    assert.deepEqual(res.readBack.costItems, [3, 4]);
    assert.equal(res.readBack.multiAweme, true);
    assert.deepEqual([res.readBack.placement.inOverall, res.readBack.placement.inUni], [true, []]);
    assert.equal(res.readBack.switch, 'on', 'a new plan is ON and this run did not pause it');
    assert.deepEqual(res.readBack.advice, []);
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.autoManageCmd.adlabScene, 1, 'the fake platform holds a 乘方 plan');
    assert.ok(!(r.out + r.err).includes(AAVID) && !(r.out + r.err).includes(SHOP), 'no secret of the fake session was printed');
    closedAll(r);
});

test('the way back quotes the name for a shell: the double quotes of JSON when nothing in the name is special inside them, single quotes when it holds $, a backtick, a backslash, a double quote, ! or a control character - the command copied from the result never expands the name (the name guard of plan-delete would only have refused it)', async () => {
    assert.equal(shellWord('测试商品乘方A'), '"测试商品乘方A"');
    assert.equal(shellWord('DY测试乘方-2026-10-20 改'), '"DY测试乘方-2026-10-20 改"');
    assert.equal(shellWord('a$b'), "'a$b'");
    assert.equal(shellWord('a`b`'), "'a`b`'");
    assert.equal(shellWord('a\\b'), "'a\\b'");
    assert.equal(shellWord('a"b'), "'a\"b'");
    assert.equal(shellWord('a!b'), "'a!b'");
    assert.equal(shellWord('a\tb'), "'a\tb'");
    assert.equal(shellWord("it's$"), "'it'\\''s$'");
    // the preview and the run print it in the delete command
    const state = () => fresh();
    const preview = await go(flags({ '--name': '计划$HOME' }), state());
    assert.equal(preview.json().wayBack.delete, "qianchuan plan-delete --id <adId> --from '计划$HOME' (a delete: it cannot be undone)");
    const run = await go([...flags({ '--name': '计划$HOME' }), ...REAL], state());
    assert.equal(run.json().wayBack.delete, `qianchuan plan-delete --id ${PLAN_ID} --from '计划$HOME' (a delete: it cannot be undone)`);
});

test('FIDELITY: the create request is exactly what the multi form\'s transformers merge — method, path, query, the JSON text (key order included), Content-Type, and a valid qc-auth over that text', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    const [s] = createsOf(r);
    assert.equal(s.method, 'POST');
    assert.equal(s.path, P.create);
    assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(s.body, RUN_ONE_PAIR, 'the literal wire text of the form\'s merged body');
    const headers = Object.fromEntries(s.headers);
    assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(headers['Content-Type'], 'application/json');
    assert.match(headers['qc-date'], /^\d{13}$/);
    assert.match(headers['qc-key'], /^[0-9a-z]{8}$/);
    const signed = [headers['qc-key'], [s.body, 'POST', P.create, headers['qc-date']].join('M#N'), headers['qc-key']].join('X&Y').toUpperCase();
    assert.equal(headers['qc-auth'], crypto.createHash('md5').update(signed).digest('hex'), 'the signature covers the bytes that were sent');
    // the account is in the query and in the trace text, never as a key of the body
    assert.equal(JSON.parse(JSON.parse(s.body).orderSourceTag.Extension.SelfCreateAdTrace).aavid, s.query.aavid);
    assert.ok(!Object.hasOwn(JSON.parse(s.body), 'aavid'));
    // the multi page reads the product detail without a userId (the 抖音号 are chosen per pair)
    const detail = r.factory.sent.find((x) => x.path === P.productDetail);
    assert.equal(Object.hasOwn(JSON.parse(detail.body), 'userId'), false);
    assert.deepEqual(JSON.parse(detail.body).productIds, [PA]);
    // the reads carried no signature header; the POST reads of the page's own requests did (the plan tables' lists are read as `uni-campaigns` reads them: no signature)
    const readsSent = r.factory.sent.filter((x) => x.path !== P.create);
    assert.deepEqual(readsSent.filter((x) => x.headers.some(([k]) => k === 'qc-auth')).map((x) => x.path), [P.productDetail, P.roiSuggestion, P.roiSuggestion, P.nameExists, P.roiSuggestion, P.roiSuggestion]);
    closedAll(r);
});

test('TWO PAIRS: one entry per pair, the products and the 抖音号 of both, one lookup per pair at every step, the text the transformers merge', async () => {
    const r = await go([...pairFlags([`${PA}:${U1}`, `${PB}:${U2}`]), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...readsFor(2), ...preSendFor(2), CREATE, ...READ_BACK]);
    assert.equal(createsOf(r)[0].body, RUN_TWO_PAIRS);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().readBack.pairs, [`${PA}:${U1}`, `${PB}:${U2}`].sort());
    assert.deepEqual(r.json().plan.products, [PA, PB]);
    // the ROI suggestion carries both products with their 抖音号
    assert.deepEqual(r.state.suggestionBodies[0].getSuggestedRoiGoalInputs[0].productID2AwemeUIDList, { [PA]: [U1], [PB]: [U2] });
    // one pair read per pair, each with its own product and 抖音号
    assert.deepEqual(r.state.pairReads.map((q) => [q.productId, q.awemeUids, q.action]), [[PA, U1, '11'], [PB, U2, '11']]);
    closedAll(r);
});

test('the same product under two 抖音号: one delivery-type read for the product, a picker read and a pair read for each pair, entries grouped by product', async () => {
    const r = await go([...pairFlags([`${PA}:${U1}`, `${PA}:${U2}`]), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...readsFor(2, 1), ...preSendFor(2), CREATE, ...READ_BACK]);
    const body = JSON.parse(createsOf(r)[0].body);
    assert.deepEqual(body.deliveryCmds[0].createMultiProductsCreative.map((e) => [e.productId, e.awemeUID]), [[PA, U1], [PA, U2]]);
    assert.deepEqual(body.extra.boundUserID, [U1, U2]);
    assert.deepEqual(r.state.listCounts, { overall: 4, summary: 4, uni: 8 }, 'the six listings are read twice: the last read before the send, and the read-back\'s');
    closedAll(r);
});

test('another login than the expected shop: exit 79 and NOTHING else is sent — not a read, not the write', async () => {
    const r = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh({ shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`]);
    assert.deepEqual(r.state.bodies, []);
    closedAll(r);
});

test('without --expect-* a real write says so once on stderr and still goes out (the tool adds no gate)', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err.match(/no identity check was requested/g).length, 1);
    assert.equal(createsOf(r).length, 1);
});

test('--aavid names the account everywhere the request carries one: the query, the trace text, every read', async () => {
    const OTHER = '9300000000000777';
    const r = await go([...flags(), ...REAL, '--aavid', OTHER], fresh());
    assert.equal(r.code, 0, r.err);
    const [s] = createsOf(r);
    assert.equal(s.query.aavid, OTHER);
    assert.equal(JSON.parse(JSON.parse(s.body).orderSourceTag.Extension.SelfCreateAdTrace).aavid, OTHER);
    assert.ok(r.factory.sent.every((x) => x.query.aavid === OTHER), 'every request asks as that account');
});

// ---- the arguments ---------------------------------------------------------------------------------------------------------------------------------------------------

const USAGE = [
    ['no name', flags({ '--name': null }), /missing: --name/],
    ['no pair at all', flags({ '--product': null, '--aweme': null }), /missing: --pair \(or --product with --aweme\)/],
    ['a product without an aweme', flags({ '--aweme': null }), /--product needs --aweme and --aweme needs --product/],
    ['an aweme without a product', flags({ '--product': null }), /--product needs --aweme and --aweme needs --product/],
    ['no budget', flags({ '--budget': null }), /missing: --budget/],
    ['no qcpx', flags({ '--qcpx': null }), /missing: --qcpx/],
    ['no roi', flags({ '--roi': null }), /--roi is required/],
    ['a blank name', flags({ '--name': '   ' }), /missing: --name|name is required/],
    ['an emoji in the name', flags({ '--name': '计划😀' }), /emoji/],
    ['a name that is too long', flags({ '--name': '测'.repeat(51) }), /too long/],
    ['an aweme that is not an id', flags({ '--aweme': 'abc' }), /--aweme: "abc" is not an id/],
    ['two awemes with --product', flags({ '--aweme': `${U1},${U2}` }), /at most 1/],
    ['two products with --product', flags({ '--product': `${PA},${PB}` }), /--product takes one product id/],
    ['a product that is not an id', flags({ '--product': 'x' }), /--product: "x" is not an id/],
    ['--pair together with --product', flags({ '--pair': [`${PA}:${U1}`] }), /give --pair or --product with --aweme, not both/],
    ['--pair together with --aweme', pairFlags([`${PA}:${U1}`], { '--aweme': U1 }), /give --pair or --product with --aweme, not both/],
    ['a pair without a colon', pairFlags([PA]), /--pair must look like <productId>:<awemeUserId>/],
    ['a pair with a third part', pairFlags([`${PA}:${U1}:${U2}`]), /--pair must look like <productId>:<awemeUserId>/],
    ['a pair with a non-id', pairFlags([`${PA}:abc`]), /--pair must look like <productId>:<awemeUserId>/],
    ['a pair with a leading zero', pairFlags([`${PA}:0${U1}`]), /--pair must look like <productId>:<awemeUserId>/],
    ['an empty pair', pairFlags(['']), /--pair must look like <productId>:<awemeUserId>/],
    ['the same pair twice', pairFlags([`${PA}:${U1}`, `${PA}:${U1}`]), /--pair names the same pair twice/],
    ['31 products', pairFlags(Array.from({ length: 31 }, (_, i) => `${String(1000000000000000100n + BigInt(i))}:${U1}`)), /at most 30 products in a plan/],
    ['31 抖音号 under one product', pairFlags(Array.from({ length: 31 }, (_, i) => `${PA}:${String(9200000000000100n + BigInt(i))}`)), /at most 30 抖音号 under one product/],
    ['a budget below the minimum', flags({ '--budget': '299.99' }), /budget must be between 300/],
    ['a budget with three decimals', flags({ '--budget': '300.123' }), /at most two decimals/],
    ['a budget in exponent form', flags({ '--budget': '1e3' }), /plain decimal number/],
    ['a roi of zero', flags({ '--roi': '0' }), /ROI goal must be between/],
    ['a roi above the range', flags({ '--roi': '10000.01' }), /ROI goal must be between/],
    ['a bid type of 放量', flags({ '--bid': 'nobid' }), /--bid must be custom.*there is no 放量 商品乘方 plan/],
    ['another bid type', flags({ '--bid': 'sideways' }), /--bid must be custom/],
    ['a bid type that is an Object.prototype name', flags({ '--bid': 'constructor' }), /--bid must be custom/],
    ['a qcpx that is neither', flags({ '--qcpx': 'maybe' }), /--qcpx must be on or off/],
    ['an aigc that is none of the four', flags({ '--aigc': 'maybe' }), /--aigc must be auto, on, off or omit/],
    ['an alliance-cost that is none of the three', flags({ '--alliance-cost': 'maybe' }), /--alliance-cost must be auto, on or off/],
    ['a start without an end', flags({ '--start': '2026-10-19' }), /both a start and an end/],
    ['an end before the start', flags({ '--start': '2026-10-20', '--end': '2026-10-19' }), /after the start/],
    ['a date that does not exist', flags({ '--start': '2026-02-30', '--end': '2026-03-05' }), /not a real date/],
    ['an account that is not digits', [...flags(), '--aavid', 'abc'], /--aavid must be digits/],
    ['--pause-after-create given a value', [...flags(), '--pause-after-create=maybe'], /takes no value or true\/false/],
];

test('usage errors come before a transport exists: exit 2, nothing made, nothing sent', async () => {
    for (const [why, argv, words] of USAGE) {
        const r = await go(argv, fresh());
        assert.equal(r.code, 2, `${why}: ${r.err}`);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, `${why}: no transport was made`);
        assert.deepEqual(r.seen, [], why);
        assert.deepEqual(r.state.bodies, [], why);
    }
});

test('--transport http is refused before any request: HTTP writes have never been verified', async () => {
    const r = await go([...flags(), '--transport', 'http', ...REAL], fresh());
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(r.factory.made, 0);
    assert.deepEqual(r.seen, []);
});

test('--bid custom is the one bid type and the default; --product with --aweme is the one-pair spelling of --pair', async () => {
    const plain = await go(flags(), fresh());
    const custom = await go([...flags(), '--bid', 'custom'], fresh());
    const viaPair = await go(pairFlags([`${PA}:${U1}`]), fresh());
    assert.deepEqual([plain.code, custom.code, viaPair.code], [0, 0, 0]);
    assert.deepEqual(JSON.stringify(custom.json().bodyPreview), JSON.stringify(plain.json().bodyPreview));
    assert.deepEqual(JSON.stringify(viaPair.json().bodyPreview), JSON.stringify(plain.json().bodyPreview));
});

test('requestOf: the validated request — the pairs in the order given, the products once, the budget as text, the ROI as a number', () => {
    const req = requestOf({ name: PLAN_NAME, pair: [`${PA}:${U1}`, `${PB}:${U2}`, `${PA}:${U2}`], budget: '300.5', roi: '2.50', qcpx: 'off' });
    assert.deepEqual(req.pairs, [{ productId: PA, awemeUid: U1 }, { productId: PB, awemeUid: U2 }, { productId: PA, awemeUid: U2 }]);
    assert.deepEqual(req.productIds, [PA, PB]);
    assert.deepEqual(req.budget, { yuan: '300.5', units: '30050000' });
    assert.equal(req.roi, 2.5);
    assert.deepEqual([req.qcpx, req.aigc, req.bid, req.note], ['off', 'auto', 'custom', null]);
    assert.deepEqual(req.schedule, { scheduleType: 1, startDate: null, endDate: null });
    const dated = requestOf({ name: PLAN_NAME, product: PA, aweme: U1, budget: '300', roi: '2', qcpx: 'on', aigc: 'omit', start: '2026-10-19', end: '2026-10-20' });
    assert.equal(dated.schedule.scheduleType, 2);
    assert.equal(dated.schedule.endDate - dated.schedule.startDate, 2 * 86400 - 1, 'an end date alone is the end of that day');
    assert.equal(dated.aigc, 'omit');
});

// ---- the plan file ---------------------------------------------------------------------------------------------------------------------------------------------------

const fileOf = (content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-create-')), 'plan.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};
const target = (over = {}) => ({ name: PLAN_NAME, pairs: [`${PA}:${U1}`], budget: '300.5', roi: '2.5', qcpx: 'off', ...over });

test('a plan file is the plan: the same request as the flags (pairs or product with aweme), the note is kept, numbers may be numbers', async () => {
    const viaFile = await go(['--agreement', fileOf({ targets: [target({ note: '第一次测试', budget: 300.5, roi: 2.5 })] }), ...REAL], fresh());
    assert.equal(viaFile.code, 0, viaFile.err);
    const viaFlags = await go([...flags(), ...REAL], fresh());
    assert.equal(createsOf(viaFile)[0].body, createsOf(viaFlags)[0].body, 'the request bodies are the same text');
    assert.equal(viaFile.json().plan.note, '第一次测试');
    const viaProduct = await go(['--agreement', fileOf({ targets: [{ name: PLAN_NAME, product: PA, aweme: U1, bid: 'custom', budget: '300.5', roi: '2.5', qcpx: 'off', aigc: 'auto' }] }), ...REAL], fresh());
    assert.equal(createsOf(viaProduct)[0].body, createsOf(viaFlags)[0].body);
    const bare = await go(['--agreement', fileOf([target()])], fresh());
    assert.equal(bare.code, 0, bare.err);
    const two = await go(['--agreement', fileOf({ targets: [target({ pairs: [`${PA}:${U1}`, `${PB}:${U2}`] })] }), ...REAL], fresh());
    assert.equal(createsOf(two)[0].body, RUN_TWO_PAIRS);
});

test('a plan file is checked strictly, before anything is opened: not exactly one target, unknown keys, a key twice, pairs that are not text, flags beside it', async () => {
    const bad = [
        ['two targets', { targets: [target(), target({ name: '另一个' })] }, /exactly one target/],
        ['no targets', { targets: [] }, /exactly one target/],
        ['an unknown key', { targets: [target({ speed: 'fast' })] }, /unknown key\(s\): speed/],
        ['an unknown top-level key', { targets: [target()], mode: 'x' }, /unknown top-level key/],
        ['a pair as a number', { targets: [target({ pairs: [1000000000000000011] })] }, /list of ids as text/],
        ['pairs that are not a list', { targets: [target({ pairs: `${PA}:${U1}` })] }, /list of ids as text/],
        ['an aweme as a number', { targets: [target({ pairs: undefined, product: PA, aweme: 9200000000000011 })] }, /"aweme" must be text/],
        ['a budget that is not a number', { targets: [target({ budget: true })] }, /"budget" must be a number or text/],
        ['a bid type of 放量', { targets: [target({ bid: 'nobid' })] }, /--bid must be custom/],
        ['a pair that is not a pair', { targets: [target({ pairs: [PA] })] }, /--pair must look like/],
        ['pairs and a product together', { targets: [target({ product: PA, aweme: U1 })] }, /give --pair or --product with --aweme, not both/],
    ];
    for (const [why, content, words] of bad) {
        const r = await go(['--agreement', fileOf(content)], fresh());
        assert.equal(r.code, 2, why);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, why);
    }
    const twice = await go(['--agreement', fileOf(`{"targets":[{"name":"a","name":"b","pairs":["${PA}:${U1}"],"budget":"300","roi":"2","qcpx":"off"}]}`)], fresh());
    assert.equal(twice.code, 2);
    assert.match(twice.err, /names the key "name" twice/);
    const clash = await go(['--agreement', fileOf({ targets: [target()] }), '--name', 'x'], fresh());
    assert.equal(clash.code, 2);
    assert.match(clash.err, /give --agreement or the plan flags, not both \(also given: --name\)/);
    const clashPair = await go(['--agreement', fileOf({ targets: [target()] }), '--pair', `${PA}:${U1}`], fresh());
    assert.match(clashPair.err, /also given: --pair/);
    const clashAlliance = await go(['--agreement', fileOf({ targets: [target()] }), '--alliance-cost', 'off'], fresh());
    assert.equal(clashAlliance.code, 2);
    assert.match(clashAlliance.err, /also given: --alliance-cost/);
    const missing = await go(['--agreement', fileOf({ targets: [target({ qcpx: undefined })] })], fresh());
    assert.equal(missing.code, 2);
    assert.match(missing.err, /missing: --qcpx/);
});

test('every kind of run closes every transport it made: a result, a read that fails, a platform error in a read, a login in a read, a wall in a read', async () => {
    const answers = [
        ['a platform error', { status_code: 40001, message: '服务繁忙' }],
        ['the login words', { status_code: 40101, message: '登录信息已失效，请重新登录' }],
    ];
    for (const [why, answer] of answers) {
        const r = await go([...flags(), ...REAL], fresh(), { override: (req) => (req.url.pathname === P.productDetail ? answer : undefined) });
        assert.notEqual(r.code, 0, why);
        assert.equal(r.factory.closed, r.factory.made, why);
        assert.deepEqual(createsOf(r), [], why);
    }
});

// ---- what blocks: each guard is a reason in the preview and nothing sent in a run ---------------------------------------------------------------------------------------

/** A preview and a run of the same fault: the preview shows the reasons (exit 0, no write), the run is FAILED with the same reasons and sends NOTHING. */
async function blocks(why, argv, state, words, { count = 1 } = {}) {
    const preview = await go(argv, state());
    assert.equal(preview.code, 0, `${why}: ${preview.err}`);
    assert.equal(blockedOf(preview).length, count, `${why}: ${JSON.stringify(blockedOf(preview))}`);
    assert.match(blockedOf(preview).join(' | '), words, why);
    assert.equal(item(preview).outcome, 'PREVIEW', why);
    assert.deepEqual(writesOf(preview), [], why);
    const run = await go([...argv, ...REAL], state());
    assert.equal(run.code, 1, `${why}: ${run.err}`);
    assert.equal(item(run).outcome, 'FAILED', why);
    assert.equal(item(run).notSent, true, why);
    assert.equal(run.json().platformWrites, 0, why);
    assert.deepEqual(writesOf(run), [], why);
    assert.deepEqual(run.state.bodies, [], why);
    assert.deepEqual(blockedOf(run), blockedOf(preview), why);
    assert.doesNotMatch(run.err, /\[PLAN_/, `${why}: a plan that was never made is not "on"`);
    closedAll(run);
    return { preview, run };
}

test('THE ACCOUNT\'S ROUTE: an account the page would send to an unmodelled form or switch is blocked with the reason — the single form, Hit24PurPayROI, inGoodsPaymentQcpx, the legacy app, the star-material and cofunded paths', async () => {
    await blocks('not in the multi whitelist', flags(), () => fresh({ whitelist: { inMultiAwemeWhiteList: false } }), /inMultiAwemeWhiteList is not true.*SINGLE-抖音号 form.*does not build/);
    await blocks('Hit24PurPayROI', flags(), () => fresh({ whitelist: { Hit24PurPayROI: true } }), /Hit24PurPayROI.*deepExternalAction 606/);
    await blocks('inGoodsPaymentQcpx', flags(), () => fresh({ whitelist: { inGoodsPaymentQcpx: true } }), /inGoodsPaymentQcpx.*goodsPaymentQcpxMode/);
    await blocks('the legacy creation app', flags(), () => fresh({ whitelist: { uni_live_migration: false, inFrozenStarWhiteList: false } }), /\/creation\/uni-prom-live/);
    await blocks('inStarWhiteList', flags(), () => fresh({ whitelist: { inStarWhiteList: true } }), /inStarWhiteList.*\[1, 3, 4\]/);
    await blocks('isHitCofundedAdWhiteList', flags(), () => fresh({ whitelist: { isHitCofundedAdWhiteList: true } }), /onlyCofundedAd/);
    // the flags are the run's own read: an account whose whitelist is another shape stops the run
    const odd = await go([...flags(), ...REAL], fresh({ whitelist: { inAutoAwemeMaterial: 'yes' } }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /"inAutoAwemeMaterial" is a string, not a boolean/);
    assert.deepEqual(createsOf(odd), []);
});

test('/create-ad/overall-product (create_ad_migrate_product: true): preview and offline execution pass with overallROICostItems [2,3,4], creativeSource, ROI suggestion costItems sync, AIGC visible without A/B gate, and alliance guard caveat', async () => {
    const migratedState = (over = {}) => fresh({
        whitelist: { create_ad_migrate_product: true, inStarOrAllianceWhiteList: true, hitCommissionFreeUpgrade: false, HitOverallMarketingSuggestRoiGraph: false, ...(over.whitelist ?? {}) },
        abParams: over.abParams ?? { 'qianchuan-alliance-roi-guard': { version: 2 } },
        pairRows: over.pairRows ?? {
            [`${PA}:${U1}`]: pairRow(U1, PA, {
                authTypes: [3],
                awemeUserInfo: { id: U1, name: '虚构达人账号A', uniqueId: 'u_fake', showId: 's_fake', shortId: 'sh_fake' },
                allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false },
            }),
        },
        roiOutput: over.roiOutput ?? { ecpRoi2Goal: 4.63, roi2UpperBound: 20, whiteListMap: {} },
    });
    // 1. 只读预览：--alliance-cost auto 自动开启 [2, 3, 4]，--aigc off，零阻断，零写入
    const preview = await go(flags({ '--roi': '4', '--budget': '300', '--qcpx': 'on', '--aigc': 'off' }), migratedState());
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual(writesOf(preview), []);
    const pjson = preview.json();
    assert.deepEqual(pjson.blocked, []);
    assert.equal(pjson.account.form, '/create-ad/overall-product');
    assert.equal(pjson.evidence.grade, 'B');
    assert.equal(pjson.evidence.seenOnTheWire, false);
    assert.match(pjson.evidence.basis, /\/create-ad\/overall-product.*async__747/);
    assert.deepEqual(pjson.plan.allianceCost, { requested: 'auto', enabled: true, costItems: [2, 3, 4] });
    assert.deepEqual(pjson.decisions.overallROICostItems.sent, [2, 3, 4]);
    assert.equal(pjson.decisions.goodsDirectPay.inCreateBody, false);
    assert.equal(pjson.decisions.goodsDirectPay.invokedByCli, false);
    assert.equal(pjson.bodyPreview.orderSourceTag.Content, '/create-ad/overall-product');
    assert.deepEqual(pjson.bodyPreview.deliveryCmds[0].deliveryStrategyCmd.overallROICostItems, [2, 3, 4]);
    assert.equal(pjson.bodyPreview.deliveryCmds[0].createMultiProductsCreative[0].createCreativeInfo.creativeSetting.creativeSource, '虚构达人账号A');
    assert.equal(pjson.bodyPreview.autoManageCmd.enableAigcCreative, false, 'AIGC field is always emitted on /create-ad/overall-product even without qianchuan-product-roi2-aigc-default-open');
    assert.equal(pjson.bodyPreview.deliveryCmds[0].promotionObjectCmd.autoAwemeMaterial, false);
    // ROI suggestion 必须携带与建单一致的 [2, 3, 4]，且 graph 固定为 true
    assert.deepEqual(preview.state.suggestionBodies[0].getSuggestedRoiGoalInputs[0].overallROICostItems, [2, 3, 4]);
    assert.equal(preview.state.suggestionBodies[0].getSuggestedRoiGoalInputs[0].whiteListMap.overallMarketingSuggestRoiGraph, true);
    assert.deepEqual(pjson.reads.roiCap.costItems, [2, 3, 4]);
    assert.equal(pjson.reads.roiCap.graph, true);
    // 2. 离线 --execute 全流程 + read-back 校验 [2, 3, 4]
    const exec = await go([...flags({ '--roi': '4', '--budget': '300', '--qcpx': 'on', '--aigc': 'off' }), ...REAL], migratedState());
    assert.equal(exec.code, 0, exec.err);
    assert.equal(item(exec).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(exec.json().readBack.costItems, [2, 3, 4]);
    // 3. --alliance-cost off 发送 [3, 4] 并同步到 ROI suggestion 与 read-back
    const offRun = await go([...flags({ '--roi': '4', '--budget': '300', '--qcpx': 'on', '--aigc': 'off', '--alliance-cost': 'off' }), ...REAL], migratedState());
    assert.equal(offRun.code, 0, offRun.err);
    assert.equal(item(offRun).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(offRun.state.suggestionBodies[0].getSuggestedRoiGoalInputs[0].overallROICostItems, [3, 4]);
    assert.deepEqual(JSON.parse(createsOf(offRun)[0].body).deliveryCmds[0].deliveryStrategyCmd.overallROICostItems, [3, 4]);
    assert.deepEqual(offRun.json().readBack.costItems, [3, 4]);
    // 4. --alliance-cost on 在无白名单或老页时阻断
    await blocks('alliance-cost on without whitelist', flags({ '--alliance-cost': 'on', '--aigc': 'off' }), () => migratedState({ whitelist: { inStarOrAllianceWhiteList: false } }), /inStarOrAllianceWhiteList/);
    await blocks('alliance-cost on on legacy form', flags({ '--alliance-cost': 'on' }), () => fresh(), /only supported on \/create-ad\/overall-product/);
    // 5. qianchuan-alliance-roi-guard version 2 软警戒：ROI > suggested * 1.1 只给 caveat 不阻断
    const highRoi = await go(flags({ '--roi': '5.5', '--budget': '300', '--qcpx': 'on', '--aigc': 'off' }), migratedState());
    assert.equal(highRoi.code, 0, highRoi.err);
    assert.deepEqual(blockedOf(highRoi), []);
    assert.match(highRoi.json().caveats.join(' | '), /qianchuan-alliance-roi-guard 为 version 2.*110%/);
    // 6. --aigc on 在无官方/自运营抖音号时仍阻断
    await blocks('AIGC on on create-ad without official/self', flags({ '--aigc': 'on', '--roi': '4' }), () => migratedState(), /未选择官方或自运营抖音号/);
});

test('THE PRODUCT: one the platform\'s detail does not know, and one the page says cannot be delivered, are blocked with the page\'s words — and no pair read is made for a product that is not there', async () => {
    const missing = '1000000000000000077';
    const { preview } = await blocks('a missing product', pairFlags([`${PA}:${U1}`, `${missing}:${U1}`]), () => fresh(), new RegExp(`商品详情里没有这些商品：${missing}`));
    assert.deepEqual(preview.state.pairReads.map((q) => q.productId), [PA], 'the product that is not there has no pair read');
    assert.equal(preview.seen.filter((s) => s === DELIVERY).length, 1, 'the delivery type is asked for the product that is there only');
    assert.equal(preview.seen.filter((s) => s === ROI).length, 0, 'no ROI suggestion is asked for a plan that has no body to build');
    const { preview: undeliverable } = await blocks('an undeliverable product', pairFlags([`${PA}:${U1}`, `${P3}:${U1}`]), () => fresh(), /当前存在1个商品暂不支持投放：1000000000000000013（3）/);
    assert.deepEqual(undeliverable.seen.filter((s) => s === PICK).length, 2, 'the picker is asked for both pairs');
});

test('THE PAIR\'S 抖音号 ROW (the multi form\'s list, action 11): a pair the list does not offer, a 抖音号 the 全域 rule refuses, and a pair the page\'s own mark says cannot be picked are blocked', async () => {
    await blocks('the list does not offer the pair', flags(), () => fresh({ pairRows: { [`${PA}:${U1}`]: null } }), new RegExp(`抖音号 ${U1} 不在商品 ${PA} 的多抖音号列表里（get-aweme-list-v2，action 11）`));
    await blocks('no shop permission', flags(), () => fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { hasShopPermission: false }) } }), /抖音号校验失败.*商品短视频带货权限/);
    await blocks('the pair is marked disabled', flags(), () => fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { isProductUniPromDisabled: true, productDisableReasons: [10] }) } }), /isProductUniPromDisabled true，productDisableReasons \[10\]/);
    await blocks('a disable reason alone', flags(), () => fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { productDisableReasons: [3] }) } }), /productDisableReasons \[3\]/);
    // a pair read that is not a list stops the run with SCHEMA_MISMATCH — never "not offered"
    const odd = await go([...flags(), ...REAL], fresh({ pairAnswer: () => ({ status_code: 0, message: 'success', data: { bindAwemeUserInfos: {} } }) }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /"bindAwemeUserInfos" is an object, not a list/);
    assert.deepEqual(createsOf(odd), []);
});

test('THE DELIVERY TYPE: what check-product-delivery-type lists for a product blocks the plan — the platform\'s codes in the reason — and an answer of another shape stops the run', async () => {
    await blocks('a code listed', flags(), () => fresh({ deliveryTypes: { [PA]: ['CreateRoi2Limit'] } }), /商品 1000000000000000011 的投放类型检查（check-product-delivery-type）列出了：\["CreateRoi2Limit"\]/);
    const odd = await go([...flags(), ...REAL], fresh({ deliveryTypeAnswer: () => ({ status_code: 0, message: 'success', data: { results: [] } }) }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /"results" is a list, not an object/);
    assert.deepEqual(createsOf(odd), []);
});

test('THE PICKER (a pair that ANY plan holds): refused with the plan, the page\'s dialog and — for a 控成本 全域 plan — plan-upgrade-overall; a 放量 one, a 乘方 one, a product in the 全店托管 plan and a row that cannot show a hold too', async () => {
    const held = (info) => () => fresh({ picker: { [PA]: { info: { isCreateRoi2Limit: true, ...info } } } });
    const { preview } = await blocks('a 控成本 全域 plan', flags(), held({ createRoi2LimitAdId: '1000000000000000555' }), /plan-upgrade-overall --id 1000000000000000555/);
    assert.match(blockedOf(preview)[0], /受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除/);
    assert.deepEqual(preview.json().reads.picker.products.map((p) => [p.productId, p.available]), [[PA, false]]);
    await blocks('a 放量 全域 plan', flags(), held({ createRoi2LimitAdIdByNobid: '1000000000000000556' }), /放量 1000000000000000556/);
    await blocks('a 乘方 plan', flags(), held({ createOverallMarketingLimitAdId: '1000000000000000557' }), /乘方 1000000000000000557.*plan-budget \/ plan-roi \/ plan-rename/);
    await blocks('a plan the picker does not gray', flags(), () => fresh({ picker: { [PA]: { info: { createRoi2LimitAdId: '1000000000000000555' } } } }), /控成本 1000000000000000555/);
    await blocks('the 全店托管 plan', flags(), () => fresh({ picker: { [PA]: { info: { isInUniPromShop: true } } } }), /全店托管.*isInUniPromShop/);
    await blocks('a row that cannot show a hold', flags(), () => fresh({ picker: { [PA]: { info: { isCreateRoi2Limit: undefined } } } }), /isCreateRoi2Limit/);
    await blocks('a gray-out', flags(), () => fresh({ picker: { [PA]: { row: { grayOutCheckResults: [{ type: 8, desc: '' }] } } } }), /商品选择器不可选/);
    // the picker not listing the product stops the run (the 全域 create does the same): no result, nothing sent
    const unlisted = await go([...flags(), ...REAL], fresh({ picker: { [PA]: null } }));
    assert.equal(unlisted.code, 1);
    assert.match(unlisted.err, /PRODUCT_NOT_FOUND/);
    assert.deepEqual(createsOf(unlisted), []);
    // an account whose picker is another request stops the run too
    const other = await go([...flags(), ...REAL], fresh({ accountInfo: { ecpAccountType: 2 } }));
    assert.equal(other.code, 1);
    assert.match(other.err, /NOT_MODELLED/);
    assert.deepEqual(createsOf(other), []);
});

test('just before the send the picker is read AGAIN, after the gates and the ROI cap: a plan that appeared in between stops the run — STATE_CONFLICT, nothing sent; one that did not goes on', async () => {
    const state = fresh();
    let rounds = 0;
    state.pickerRows = (keyword) => {
        rounds += 1;
        const info = rounds >= 2 ? { isCreateRoi2Limit: true, createOverallMarketingLimitAdId: '1000000000000000557' } : {};
        return Object.keys(state.products).filter((id) => id === keyword).map((id) => pickerRow(id, { info }));
    };
    const r = await go([...flags(), ...REAL], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the product picker, read again immediately before the send, refuses a pair: .*乘方 <digits>.*nothing was sent/);
    assert.deepEqual(writesOf(r), []);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.seen.slice(-(preSendFor(1).length - SIX_LISTINGS.length)), [...preSendFor(1).slice(0, -SIX_LISTINGS.length)], 'the gates, the ROI suggestion, then the picker: the listings are not read for a send that is refused, and no create');
    assert.equal(r.json().reads.picker.beforeSend.products[0].available, false);
    closedAll(r);
    // the picker not listing the product at the second round: the read throws, nothing is sent
    const gone = fresh();
    let calls = 0;
    gone.pickerRows = (keyword) => { calls += 1; return calls >= 2 ? [] : Object.keys(gone.products).filter((id) => id === keyword).map((id) => pickerRow(id)); };
    const g = await go([...flags(), ...REAL], gone);
    assert.equal(item(g).outcome, 'STATE_CONFLICT');
    assert.match(item(g).detail, /the pre-send check could not complete: \[PRODUCT_NOT_FOUND\]/);
    assert.deepEqual(writesOf(g), []);
});

test('the pre-send checks come in order — the gates, the ROI cap, the picker, and the six plan listings last — and a gate that now rejects (76) or a cap that dropped stops first, the picker is not asked again', async () => {
    const dropped = fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: {} } });
    let asks = 0;
    dropped.onSuggestion = () => { asks += 1; if (asks === 3) dropped.roiOutput = { ...dropped.roiOutput, roi2UpperBound: 2 }; };
    const r = await go([...flags(), ...REAL], dropped);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /ROI目标校验失败：当前设置过高，为保障基本跑量，最大不超过2/);
    assert.equal(r.seen.filter((s) => s === PICK).length, 1, 'the second picker round was not made');
    assert.deepEqual(writesOf(r), []);
    // a gate that rejects at the second read
    const state = fresh();
    let risk = 0;
    const gated = await go([...flags(), ...REAL], state, {
        override: (req) => (req.url.pathname === P.riskDefense && (risk += 1) === 2 ? { status_code: 0, data: { decision: { reject: true, rejectShowMsg: '风控拒绝' } } } : undefined),
    });
    assert.equal(gated.code, 76, gated.err);
    assert.equal(gated.seen.filter((s) => s === PICK).length, 1);
    assert.deepEqual(createsOf(gated), []);
    // a shop limit that refuses at the second read (the shop's score dropped in between): the gate's reason stops the send, and neither the ROI suggestion nor the picker is asked again
    let limitReads = 0;
    const limited = await go([...flags(), ...REAL], fresh(), {
        override: (req) => (req.url.pathname === P.shopLimitStatus && (limitReads += 1) === 2 ? { status_code: 0, message: 'success', data: { shopLimitStatus: 2, reason: '店铺体验分低于60分，无法发布/编辑计划' } } : undefined),
    });
    assert.equal(item(limited).outcome, 'STATE_CONFLICT');
    assert.match(item(limited).detail, /店铺体验分低于60分，无法发布\/编辑计划/);
    assert.deepEqual(createsOf(limited), []);
    assert.equal(limited.json().platformWrites, 0);
    assert.equal(limited.seen.filter((s) => s === PICK).length, 1, 'the picker is not asked again');
    assert.equal(limited.seen.filter((s) => s === ROI).length, 2, 'nor the ROI suggestion (the first round\'s two POSTs)');
});

test('THE PLAN\'S OWN RULES: a name that is taken, a name with a dangerous word, a goal above the account\'s cap, an AIGC the page cannot send — each blocks with the page\'s words, several at once are all named', async () => {
    await blocks('a taken name', flags(), () => fresh({ takenNames: new Set([PLAN_NAME]) }), /计划名称重复，请修改/);
    await blocks('a dangerous word', flags(), () => fresh({ dangerWords: ['违禁词'] }), /计划名称含敏感词“违禁词”/);
    await blocks('a goal above the cap', flags({ '--roi': '7.6' }), () => fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: {} } }), /ROI目标校验失败：当前设置过高，为保障基本跑量，最大不超过7.5/);
    await blocks('shop limit', flags(), () => fresh({ shopLimitStatus: { shopLimitStatus: 2, reason: '店铺体验分低于60分，无法发布/编辑计划' } }), /店铺体验分低于60分，无法发布\/编辑计划/);
    await blocks('AIGC on without an official or self-run 抖音号', flags({ '--aigc': 'on' }), () => fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { authTypes: [3] }) } }), /locks the AIGC switch.*未选择官方或自运营抖音号，AIGC能力无法开启/);
    await blocks('AIGC on without the switch', flags({ '--aigc': 'on' }), () => fresh({ abParams: {} }), /--aigc on cannot be honoured: this account has no AIGC switch on the page/);
    const several = await go([...flags(), ...REAL], fresh({ takenNames: new Set([PLAN_NAME]), dangerWords: ['违禁词'], deliveryTypes: { [PA]: ['x'] } }));
    assert.equal(blockedOf(several).length, 3);
    assert.equal(item(several).outcome, 'FAILED');
});

test('a goal AT the cap passes, and above the suggested goal only warns (the page\'s 偏高 does not stop a publish): the warning is a caveat', async () => {
    const r = await go(flags({ '--roi': '7.5' }), fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: {} } }));
    assert.deepEqual(blockedOf(r), []);
    assert.match(r.json().caveats.join(' '), /当前设置偏高：页面对高于建议值（2.2）的目标只给警告，不挡发布/);
    const quiet = await go(flags({ '--roi': '2.1' }), fresh());
    assert.doesNotMatch(quiet.json().caveats.join(' '), /偏高/);
});

test('the ROI cap is the SECOND answer\'s and is asked of both products and their 抖音号; where the platform refuses the read the plan goes on and the result says the cap was not checked; a changed answer stops the run', async () => {
    const refused = await go([...flags(), ...REAL], fresh({ roiRefuse: true }));
    assert.equal(refused.code, 0, refused.err);
    assert.match(refused.json().caveats.join(' '), /roi2-goal\/batch-get-suggestion gave no suggestion.*the account's ROI cap was NOT checked/);
    assert.equal(refused.json().reads.roiCap.available, false);
    const odd = await go([...flags(), ...REAL], fresh({ roiAnswer: { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [{ roi2UpperBound: 'high' }] } } }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /roi2UpperBound/);
    assert.deepEqual(createsOf(odd), []);
    // with the graph flag (this account: hitCommissionFreeUpgrade): both rounds ask the baseline, then the inputs the page builds from its answer and the goal (every input of the second POST carries it)
    const graph = await go([...flags(), ...REAL], fresh());
    assert.equal(graph.state.suggestionBodies.length, 4, 'two POSTs in the verdict round, two right before the send');
    graph.state.suggestionBodies.forEach((body, i) => {
        const inputs = body.getSuggestedRoiGoalInputs;
        for (const input of inputs) assert.equal(input.whiteListMap.overallMarketingSuggestRoiGraph, true, `POST ${i}: the account\'s graph flag`);
        if (i % 2 === 0) assert.equal(Object.hasOwn(inputs[0], 'filledRoi2Goal'), false, `POST ${i}: the baseline`);
        else assert.ok(inputs.length >= 1 && inputs.every((input) => input.filledRoi2Goal === 2.5), `POST ${i}: the graph flow\'s inputs carry the goal`);
    });
    // without the graph flag: the page asks the BASELINE twice (getSuggestedRoiGoalInputs: U ? M : N, N the baseline list): two POSTs per round, no goal in any input
    const plain = await go(flags(), fresh({ whitelist: { hitCommissionFreeUpgrade: false } }));
    assert.equal(plain.seen.filter((s) => s === ROI).length, 2);
    assert.equal(plain.state.suggestionBodies.length, 2);
    for (const body of plain.state.suggestionBodies) {
        assert.equal(body.getSuggestedRoiGoalInputs.length, 1);
        assert.equal(Object.hasOwn(body.getSuggestedRoiGoalInputs[0], 'filledRoi2Goal'), false, 'the goal typed in the field is not an input of the page\'s suggestion read');
        assert.equal(body.getSuggestedRoiGoalInputs[0].whiteListMap.overallMarketingSuggestRoiGraph, false);
    }
    assert.deepEqual(plain.state.suggestionBodies[0], plain.state.suggestionBodies[1]);
});

test('a risk rejection at order_create stops the run at exit 76 before anything is created; the shop-limit read is skipped for an internal account', async () => {
    const r = await go([...flags(), ...REAL], fresh({ riskDecision: { decision: { reject: true, rejectShowMsg: '风控拒绝' } } }));
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(createsOf(r), []);
    const internal = await go(flags(), fresh({ accountInfo: { advertiserRole: 104 } }));
    assert.equal(internal.seen.filter((s) => s === `GET ${P.shopLimitStatus}`).length, 0);
});

// ---- the other plans: the one irreversible side effect of this create -------------------------------------------------------------------------------------------------------------

const okAnswer = (data) => ({ status_code: 0, message: 'success', data });
/** Listings that stop before their end: no row, a total of five. */
const SHORT_LISTING = okAnswer({ adInfos: [], adGoodsMap: {}, adStatsMap: {}, pagination: { page: 1, pageSize: 100, totalNum: '5' }, moduleErrors: {}, sessionId: 's' });

test('THE OTHER PLANS: the six plan listings are read as the LAST thing before the send and compared with the read-back\'s — a run in which no plan goes away or changes says so (VERIFIED), with the counts', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen.slice(r.seen.lastIndexOf(CREATE) - SIX_LISTINGS.length, r.seen.lastIndexOf(CREATE)), SIX_LISTINGS, 'the six listings are the reads right before the create');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const res = r.json();
    assert.deepEqual(res.readBack.otherPlans, {
        compared: true, complete: true, missing: [], unconfirmed: [], changed: [], added: [], before: { planCount: 3, complete: true }, after: { planCount: 4, complete: true },
    });
    assert.equal(res.reads.planListings.beforeSend.complete, true);
    assert.equal(res.reads.planListings.beforeSend.planCount, 3);
    assert.deepEqual(res.reads.planListings.beforeSend.listings.map((l) => [l.total, l.rows, l.complete]), [[2, 2, true], [0, 0, true], [1, 1, true], [0, 0, true], [0, 0, true], [0, 0, true]]);
    assert.doesNotMatch(r.err, /OTHER_PLANS_CHANGED/);
    assert.doesNotMatch(JSON.stringify(res.reads.planListings), /原有/, 'no plan\'s name is in the result');
    // a preview reads no listing: it has no send to take a baseline for
    const preview = await go(flags(), fresh());
    assert.deepEqual(preview.json().reads.planListings, { beforeSend: null, productHolds: null });
    assert.equal(preview.seen.filter((x) => x === SUMMARY || x === LIST).length, 0);
});

test('THE OTHER PLANS: the plans that already list a product of the create are recorded before the send (evidence for the question the picker leaves open - does the platform hold a product for every 抖音号?) and said on stderr; the create goes on, the picker found the pair free', async () => {
    const state = fresh();
    state.overallListed[0] = { ...state.overallListed[0], goods: [{ id: PA }] };
    state.uniListed[0] = { ...state.uniListed[0], goods: [{ id: PA }, { id: PB }] };
    const r = await go([...flags(), ...REAL], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.json().reads.planListings.productHolds, {
        [PA]: [{ id: EXISTING_OVERALL, listing: '乘方 推商品 › 商品自选 › 控成本投放' }, { id: EXISTING_UNI, listing: '推商品 › 商品自选 › 控成本投放' }],
    });
    const atWrite = r.stderrAt.find(([what]) => what === `POST ${P.create}`)[1];
    assert.match(atWrite, new RegExp(`note: product ${PA} is already listed in 2 plans: ${EXISTING_OVERALL}, ${EXISTING_UNI}`));
    assert.match(atWrite, /The picker found the pair free, so these are plans the picker does not hold the pair for \(another 抖音号, or a kind it does not flag\)/);
    assert.match(atWrite, /whether the platform treats the product as held by them is not known; the comparison after the create shows what happens to them/);
    // nothing listed: an empty record, no note
    const free = await go([...flags(), ...REAL], fresh());
    assert.deepEqual(free.json().reads.planListings.productHolds, { [PA]: [] });
    assert.doesNotMatch(free.stderrAt.find(([what]) => what === `POST ${P.create}`)[1], /is already listed in/);
    // a preview reads no listing: no record
    assert.deepEqual((await go(flags(), state)).json().reads.planListings, { beforeSend: null, productHolds: null });
});

test('THE OTHER PLANS: plans that went away when the create was applied (publishing deletes the plans that exclude it) are found — ACCEPTED_UNVERIFIED naming them, exit 1, a loud line before the verdict, the advice; the pause was sent all the same', async () => {
    const state = fresh({
        afterCreate: (st) => {
            st.overallListed = st.overallListed.filter((row) => row.id !== EXISTING_OVERALL);
            st.uniListed = st.uniListed.filter((row) => row.id !== EXISTING_UNI);
        },
    });
    const r = await go([...flags(), '--execute', '--pause-after-create'], state);
    assert.equal(r.code, 1, 'a plan that went missing is never a success');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /otherPlans: requested every plan listed just before the send is still listed, unchanged, in its table, read 2 plans listed just before the send are not listed now: 1000000000000000701, 1000000000000000801/);
    assert.equal(item(r, 1).outcome, 'VERIFIED_SUCCESS', 'the pause of the new plan went out and is read back');
    const o = r.json().readBack.otherPlans;
    assert.deepEqual(o.missing, [{ id: EXISTING_OVERALL, listing: '乘方 推商品 › 商品自选 › 控成本投放' }, { id: EXISTING_UNI, listing: '推商品 › 商品自选 › 控成本投放' }]);
    assert.deepEqual([o.changed, o.compared, o.complete, o.before.planCount, o.after.planCount], [[], true, true, 3, 2]);
    assert.match(r.err, new RegExp(`\\[OTHER_PLANS_CHANGED\\] after the create, 2 plans listed just before the send are no longer listed \\(${EXISTING_OVERALL}, ${EXISTING_UNI}\\)`));
    assert.match(r.err, /Publishing a 乘方 plan can make the platform delete or pause the plans that exclude it/);
    assert.match(r.err, /this tool cannot undo it/);
    const advice = r.json().readBack.advice.join(' | ');
    assert.match(advice, new RegExp(`plans ${EXISTING_OVERALL}, ${EXISTING_UNI} were listed just before the send and are not listed now`));
    assert.match(advice, new RegExp(`qianchuan campaign-detail --id ${EXISTING_OVERALL}; qianchuan campaign-detail --id ${EXISTING_UNI}`));
    assert.match(r.json().notes.join(' '), /listed just before the send and are not listed now/, 'the advice is in the notes too');
    assert.ok(r.json().wayBack, 'the new plan exists: the way back is there');
    assert.equal(createsOf(r).length, 1);
    closedAll(r);
});

test('THE OTHER PLANS: a plan that is still listed but CHANGED when the create was applied (a platform that pauses the plans excluding the started one, or edits them) is found too — the fields are named', async () => {
    const state = fresh({
        afterCreate: (st) => {
            st.overallListed = st.overallListed.map((row) => (row.id === EXISTING_OVERALL ? { ...row, adOptType: 1 } : row.id === EXISTING_OVERALL_2 ? { ...row, budget: '1' } : row));
        },
    });
    const r = await go([...flags(), ...REAL], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /2 plans changed: 1000000000000000701 \(switch\); 1000000000000000702 \(budget\)/);
    assert.deepEqual(r.json().readBack.otherPlans.changed.map((c) => [c.id, c.fields]), [[EXISTING_OVERALL, ['switch']], [EXISTING_OVERALL_2, ['budget']]]);
    assert.deepEqual(r.json().readBack.otherPlans.missing, []);
    assert.match(r.err, /\[OTHER_PLANS_CHANGED\] after the create, 2 plans changed \(1000000000000000701: switch; 1000000000000000702: budget\)/);
    assert.match(r.json().readBack.advice.join(' '), /a start also makes the platform pause the plans that exclude the started one/);
});

test('THE OTHER PLANS: a plan that appears besides the new one is reported as added and is no deviation; the plans of the send\'s own baseline are never confused with it', async () => {
    const r = await go([...flags(), ...REAL], fresh({ afterCreate: (st) => { st.overallListed.push({ id: '1000000000000000098', name: '别人建的' }); } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().readBack.otherPlans.added, ['1000000000000000098']);
});

test('THE OTHER PLANS: listings that were not read to their end just before the send STOP the send — STATE_CONFLICT, nothing written, the listings named; one that cannot be read at all (a changed answer) stops it too', async () => {
    const state = fresh();
    state.listAnswer = (kind) => (kind === 'uni' && state.currentBody === undefined ? SHORT_LISTING : undefined);
    const r = await go([...flags(), ...REAL], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the plan listings were not all read to their end just before the send: 推商品 › 商品自选 › 控成本投放 \(0 of 5 rows\), .*推商品 › 全店托管 › 放量投放 \(0 of 5 rows\); whether the create deletes or changes another plan could not be seen afterwards, so nothing was sent/);
    assert.deepEqual(writesOf(r), []);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().reads.planListings.beforeSend.complete, false);
    closedAll(r);
    // a changed answer: the pre-send check could not complete, so nothing is sent
    const odd = fresh();
    odd.listAnswer = (kind) => (kind === 'uni' && odd.currentBody === undefined ? okAnswer({ adInfos: {}, adGoodsMap: {}, pagination: { totalNum: '0' } }) : undefined);
    const o = await go([...flags(), ...REAL], odd);
    assert.equal(item(o).outcome, 'STATE_CONFLICT');
    assert.match(item(o).detail, /the pre-send check could not complete: \[SCHEMA_MISMATCH\].*"adInfos" is an object, not a list/);
    assert.deepEqual(writesOf(o), []);
});

test('THE OTHER PLANS: listings that cannot be read to their end AFTER the create leave the check unmade — ACCEPTED_UNVERIFIED, never VERIFIED, with the advice to compare by hand', async () => {
    const state = fresh();
    state.listAnswer = (kind) => (kind === 'uni' && state.currentBody !== undefined ? SHORT_LISTING : undefined);
    const r = await go([...flags(), ...REAL], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /otherPlans: requested .*, read the listings were not all read to their end, so a plan that went missing could not be seen \(1 plan listed just before the send is not among the rows read: 1000000000000000801\)/);
    assert.equal(r.json().readBack.otherPlans.complete, false);
    assert.deepEqual(r.json().readBack.otherPlans.missing, [], 'a plan absent from rows that stopped short is not claimed deleted');
    assert.deepEqual(r.json().readBack.otherPlans.unconfirmed.map((m) => m.id), [EXISTING_UNI]);
    assert.doesNotMatch(r.err, /OTHER_PLANS_CHANGED/, 'no alarm for what was not seen');
    assert.match(r.json().readBack.advice.join(' '), /plan listings were not all read to their end \(before the send or after the create\)/);
    assert.equal(createsOf(r).length, 1);
});

test('THE OTHER PLANS: a plan the answer did not name is found by name and compared like any other — the platform\'s deletions are seen on that path too', async () => {
    const state = fresh({ write: 'lost', afterCreate: (st) => { st.overallListed = st.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } });
    const r = await go([...flags(), ...REAL], state);
    assert.notEqual(r.code, 0);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.json().readBack.otherPlans.missing.map((m) => m.id), [EXISTING_OVERALL]);
    assert.match(r.err, /\[OTHER_PLANS_CHANGED\] after the create, 1 plan listed just before the send is no longer listed \(1000000000000000701\)/);
});

// ---- what a run says about the plan it makes ---------------------------------------------------------------------------------------------------------------------------------

test('SCHEDULE: a plan with no start, or with a start that is not in the future, delivers and spends as soon as the platform makes it — a caveat says so, naming the pause (and the option) — and a start in the future says nothing', async () => {
    const now = () => Date.parse('2030-06-15T04:00:00Z'); // 12:00 in Beijing, on a day nowhere near the machine's own
    const caveats = async (extra, more = []) => (await go([...flags(extra), ...more], fresh(), { now })).json().caveats.filter((c) => /so it delivers and spends from the moment the platform makes it/.test(c));
    const long = await caveats({});
    assert.equal(long.length, 1);
    assert.match(long[0], /^no start was given, so this is a long-running plan that starts at once: a new plan is created ON, so it delivers and spends from the moment the platform makes it/);
    assert.match(long[0], /until it is paused: --pause-after-create sends the pause with the next request \(recommended\); otherwise qianchuan plan-switch --id <adId> --to off/);
    const longPaused = await caveats({}, ['--pause-after-create']);
    assert.match(longPaused[0], /^no start was given, so this is a long-running plan that starts at once/);
    assert.match(longPaused[0], /with --pause-after-create until the pause lands \(the request that follows the create's answer\) — the plan delivers in that time/);
    assert.doesNotMatch(longPaused[0], /otherwise qianchuan plan-switch/);
    const today = await caveats({ '--start': '2030-06-15', '--end': '2030-06-17' });
    assert.match(today[0], /^the start \(2030-06-15 00:00:00\) is not in the future, so the plan starts at once: a new plan is created ON/);
    const past = await caveats({ '--start': '2030-06-01', '--end': '2030-06-17' });
    assert.match(past[0], /^the start \(2030-06-01 00:00:00\) is not in the future/);
    assert.deepEqual(await caveats({ '--start': '2030-06-15 20:00', '--end': '2030-06-17' }), [], 'later today is the future');
    assert.deepEqual(await caveats({ '--start': '2030-06-24', '--end': '2030-06-25' }), [], 'a start in the future: the plan waits for it');
    // said on stderr before the send, like the other caveats
    const run = await go([...flags(), ...REAL], fresh(), { now });
    assert.match(run.stderrAt.find(([what]) => what === `POST ${P.create}`)[1], /no start was given, so this is a long-running plan that starts at once/);
    const quiet = await go([...flags({ '--start': '2030-06-24', '--end': '2030-06-25' }), ...REAL], fresh(), { now });
    assert.doesNotMatch(quiet.stderrAt.find(([what]) => what === `POST ${P.create}`)[1], /so it delivers and spends from the moment the platform makes it/);
});

test('THE ROI CAP, asked again right before the send: where the platform refuses that read the run goes on as the page does, and says so — on stderr before the send and in the result — instead of silently not checking', async () => {
    const state = fresh();
    let asks = 0;
    state.onSuggestion = () => { asks += 1; if (asks === 3) state.roiRefuse = true; };
    const r = await go([...flags(), ...REAL], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(createsOf(r).length, 1);
    assert.match(r.stderrAt.find(([what]) => what === `POST ${P.create}`)[1], /the ROI suggestion read right before the send gave no suggestion \(.*建议服务暂不可用.*\): the cap was not checked then, the goal was last checked against the cap of the read before/);
    assert.equal(r.json().reads.roiCap.beforeSend.available, false);
    assert.match(r.json().reads.roiCap.beforeSend.reason, /建议服务暂不可用/);
    assert.equal(r.json().reads.roiCap.available, true, 'the first round\'s read is as it was');
    // a read that answers: its cap is recorded, nothing is said
    const ok = await go([...flags(), ...REAL], fresh());
    assert.deepEqual(ok.json().reads.roiCap.beforeSend, { available: true, roi2UpperBound: 7.5 });
    assert.doesNotMatch(ok.err, /ROI suggestion read right before the send/);
    // a preview has no second round
    const preview = await go(flags(), fresh());
    assert.equal(Object.hasOwn(preview.json().reads.roiCap, 'beforeSend'), false);
});

// ---- the conditional keys, decided by the run's own reads --------------------------------------------------------------------------------------------------------------------

const bodyOf = (r) => JSON.parse(createsOf(r)[0].body);
const entryOf = (r, i = 0) => bodyOf(r).deliveryCmds[0].createMultiProductsCreative[i];
const strategyOf = (r) => bodyOf(r).deliveryCmds[0].deliveryStrategyCmd;

test('enableAigcCreative is decided by the account\'s A/B parameter (user/info) and the chosen 抖音号 (the multi form\'s list), and --aigc says which value the operator wants', async () => {
    const run = async (extra, state) => go([...flags(extra), ...REAL], state);
    // the switch exists, an official 抖音号: auto is the page's value after the pick (true), on is true, off is false, omit leaves the key out
    assert.equal(bodyOf(await run({}, fresh())).autoManageCmd.enableAigcCreative, true);
    assert.equal(bodyOf(await run({ '--aigc': 'auto' }, fresh())).autoManageCmd.enableAigcCreative, true);
    assert.equal(bodyOf(await run({ '--aigc': 'on' }, fresh())).autoManageCmd.enableAigcCreative, true);
    assert.equal(bodyOf(await run({ '--aigc': 'off' }, fresh())).autoManageCmd.enableAigcCreative, false);
    const omitted = await run({ '--aigc': 'omit' }, fresh());
    assert.equal(Object.hasOwn(bodyOf(omitted).autoManageCmd, 'enableAigcCreative'), false);
    assert.match(omitted.json().caveats.join(' '), /--aigc omit leaves enableAigcCreative out of the body, but the page always sends the key on this account/);
    assert.match(omitted.err, /--aigc omit leaves enableAigcCreative out/, 'said on stderr before the send');
    // a self-run 抖音号 counts as the page counts it; a 合作达人 does not
    const self = fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { authTypes: [2] }) } });
    assert.equal(bodyOf(await run({}, self)).autoManageCmd.enableAigcCreative, true);
    const cooperator = fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { authTypes: [3] }) } });
    assert.equal(bodyOf(await run({}, cooperator)).autoManageCmd.enableAigcCreative, false, 'auto: false, the switch is locked');
    assert.equal(bodyOf(await run({ '--aigc': 'off' }, cooperator)).autoManageCmd.enableAigcCreative, false);
    // ONE official 抖音号 among several is enough
    const mixed = await go([...pairFlags([`${PA}:${U1}`, `${PB}:${U2}`]), ...REAL], fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { authTypes: [3] }), [`${PB}:${U2}`]: pairRow(U2, PB, { authTypes: [1] }) } }));
    assert.equal(bodyOf(mixed).autoManageCmd.enableAigcCreative, true);
    // no switch on the page: no key; --aigc off cannot be sent and says so, auto and omit say nothing
    const noSwitch = await run({}, fresh({ abParams: {} }));
    assert.equal(Object.hasOwn(bodyOf(noSwitch).autoManageCmd, 'enableAigcCreative'), false);
    assert.deepEqual(noSwitch.json().caveats.filter((c) => /AIGC/.test(c)), []);
    const off = await run({ '--aigc': 'off' }, fresh({ abParams: {} }));
    assert.equal(Object.hasOwn(bodyOf(off).autoManageCmd, 'enableAigcCreative'), false);
    assert.match(off.json().caveats.join(' '), /--aigc off could not be sent: this account has no AIGC switch on the page/);
    assert.match(off.err, /--aigc off could not be sent/);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS', 'the platform does not hold it on: the read-back checks that');
    // the result says what was decided and from which reads
    const res = (await run({}, fresh())).json();
    assert.deepEqual([res.decisions.enableAigcCreative.requested, res.decisions.enableAigcCreative.sent, res.decisions.enableAigcCreative.feature, res.decisions.enableAigcCreative.officialOrSelf], ['auto', true, true, true]);
    assert.equal(res.decisions.enableAigcCreative.neverSeen, 'no native request of the page was captured: both true and false are requests the page can send; --aigc off ran twice for real (2026-10-10, accepted both times), true / auto / omit never, so which value a prefilled form sends is not known');
});

test('autoAwemeMaterial / blockAwemeUidList are in the body exactly when the account\'s whitelist has inAutoAwemeMaterial — explicit false, whatever isAutoPullAwemeDefaultOn says the page does by itself', async () => {
    const withField = await go([...flags(), ...REAL], fresh());
    assert.deepEqual(Object.keys(bodyOf(withField).deliveryCmds[0].promotionObjectCmd), ['productIDs', 'productTagList', 'iesCoreUserId', 'autoAwemeMaterial', 'blockAwemeUidList']);
    assert.equal(bodyOf(withField).deliveryCmds[0].promotionObjectCmd.autoAwemeMaterial, false);
    assert.match(withField.json().caveats.join(' '), /isAutoPullAwemeDefaultOn.*自动拉取抖音号.*autoAwemeMaterial false/);
    const without = await go([...flags(), ...REAL], fresh({ whitelist: { inAutoAwemeMaterial: false, isAutoPullAwemeDefaultOn: false } }));
    assert.deepEqual(Object.keys(bodyOf(without).deliveryCmds[0].promotionObjectCmd), ['productIDs', 'productTagList', 'iesCoreUserId']);
    assert.equal(without.json().decisions.autoAwemeMaterial.sent, null);
    assert.equal(withField.json().decisions.autoAwemeMaterial.sent, false);
    assert.doesNotMatch(without.json().caveats.join(' '), /自动拉取抖音号/);
    // the read-back holds the platform to it: a plan the platform opened 自动拉取 on is a deviation
    const opened = await go([...flags(), ...REAL], fresh({ tamper: (d) => { d.adDetailInfo.autoAwemeMaterial = true; } }));
    assert.equal(item(opened).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(opened).detail, /autoAwemeMaterial: requested false, read true/);
    assert.match(opened.json().readBack.advice.join(' '), /自动拉取抖音号/);
});

test('deleteProductMaterials is in each entry (false) when the page\'s tH holds over the whitelist — including this account\'s flags, where uni_material_unlimited is absent — and otherwise not', async () => {
    const thisAccount = await go([...pairFlags([`${PA}:${U1}`, `${PB}:${U2}`]), ...REAL], fresh());
    for (const i of [0, 1]) {
        assert.deepEqual(Object.keys(entryOf(thisAccount, i)), ['productId', 'awemeUID', 'isUserEdit', 'deleteProductMaterials', 'createCreativeInfo']);
        assert.equal(entryOf(thisAccount, i).deleteProductMaterials, false);
    }
    assert.equal(thisAccount.json().decisions.deleteProductMaterials.sent, false);
    const cases = [
        [{ overall_product_multi_material_pair_relaxation: false, overall_product_multi_unlimit_material: false }, false],
        [{ overall_product_multi_material_pair_relaxation: false, overall_product_multi_unlimit_material: false, uni_material_unlimited: true }, true],
        [{ overall_product_multi_unlimit_material: false }, true],
        [{ overall_product_multi_material_pair_relaxation: false }, false],
        [{ uni_material_unlimited: true }, true],
    ];
    for (const [white, want] of cases) {
        const r = await go([...flags(), ...REAL], fresh({ whitelist: white }));
        assert.equal(Object.hasOwn(entryOf(r), 'deleteProductMaterials'), want, JSON.stringify(white));
        assert.equal(r.json().decisions.deleteProductMaterials.sent, want ? false : null, JSON.stringify(white));
    }
});

test('THE ENTRY: the trace of orderSourceTag is the URL the account\'s 新建 button opens — the React table (this account: pmc_overall_list_v2) opens the form with aavid alone, the Vue table tags the visit; any of the four flags that can run here makes it React; nothing else in the request differs', async () => {
    const react = await go([...flags(), ...REAL], fresh());
    assert.equal(bodyOf(react).orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}"}`);
    assert.equal(react.json().account.flags.table, 'react');
    assert.deepEqual(react.json().decisions.entryTag.sent, null);
    assert.equal(react.json().decisions.entryTag.table, 'react');
    assert.doesNotMatch(react.json().caveats.join(' '), /qianchuan-chengfang-education-survey/);
    const vue = await go([...flags(), ...REAL], fresh({ whitelist: { pmc_overall_list_v2: false } }));
    assert.equal(bodyOf(vue).orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}","enter_from_inside":"promotion_overall_header_create"}`);
    assert.equal(vue.json().account.flags.table, 'vue');
    assert.equal(vue.json().decisions.entryTag.sent, 'promotion_overall_header_create');
    assert.match(vue.json().caveats.join(' '), /none of the seven tests.*React 乘方 table.*the six whitelist flags are false or absent.*qianchuan-chengfang-education-survey is not on version 1.*Vue table's trace/);
    assert.doesNotMatch(vue.json().caveats.join(' '), /cannot read|not readable/, 'the A/B variable IS read (user/info abInfo.parameters), so there is no blind spot to confess');
    assert.equal(vue.json().account.flags.educationSurvey, false);
    // the page\'s SEVENTH test: the A/B variable on version 1 sends an account whose six flags are all false to the React table too — read from the user/info this run has read anyway
    const survey = { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, 'qianchuan-chengfang-education-survey': { version: 1 } };
    const byVariable = await go([...flags(), ...REAL], fresh({ whitelist: { pmc_overall_list_v2: false }, abParams: survey }));
    assert.equal(byVariable.code, 0, byVariable.err);
    assert.equal(bodyOf(byVariable).orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}"}`, 'no tag: the React table\'s button opens the form with aavid alone');
    assert.equal(byVariable.json().account.flags.table, 'react');
    assert.equal(byVariable.json().account.flags.educationSurvey, true);
    assert.equal(byVariable.json().decisions.entryTag.table, 'react');
    assert.equal(byVariable.json().decisions.entryTag.sent, null);
    assert.match(byVariable.json().decisions.entryTag.because, /qianchuan-chengfang-education-survey/);
    assert.doesNotMatch(byVariable.json().caveats.join(' '), /Vue table/);
    assert.equal(byVariable.seen.filter((s) => s === `GET ${P.userInfo}`).length, 1, 'the variable costs no request: user/info is read once, as before');
    const off = await go([...flags(), ...REAL], fresh({ whitelist: { pmc_overall_list_v2: false }, abParams: { ...survey, 'qianchuan-chengfang-education-survey': { version: 0 } } }));
    assert.equal(off.json().account.flags.table, 'vue');
    assert.match(bodyOf(off).orderSourceTag.Extension.SelfCreateAdTrace, /enter_from_inside/);
    // the rest of the request is the same under both tables
    const withoutTrace = (r) => { const b = bodyOf(r); delete b.orderSourceTag.Extension; return b; };
    assert.deepEqual(withoutTrace(vue), withoutTrace(react));
    // the other flags the page's redirect tests (the two that send the page to another app are routes this command refuses: see THE ACCOUNT'S ROUTE)
    for (const flag of ['isHitPreventAccountStop', 'isHitOverallProductView', 'create_ad_migrate_live']) {
        const r = await go([...flags(), ...REAL], fresh({ whitelist: { pmc_overall_list_v2: false, [flag]: true } }));
        assert.equal(bodyOf(r).orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}"}`, flag);
        assert.equal(r.json().account.flags.table, 'react', flag);
    }
    // a flag of another shape is a changed answer, not a table
    const odd = await go([...flags(), ...REAL], fresh({ whitelist: { isHitOverallProductView: 'yes' } }));
    assert.equal(odd.code, 1);
    assert.deepEqual(createsOf(odd), []);
    assert.match(odd.err, /"isHitOverallProductView" is a string, not a boolean/);
});

test('channelInfo goes into the entry of a pair whose 抖音号 row carries one — as the row has it — and into no other', async () => {
    const channel = { channelType: 1, channelId: 5 };
    const r = await go([...pairFlags([`${PA}:${U1}`, `${PB}:${U2}`]), ...REAL], fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { productInfo: { id: PA, channel } }) } }));
    assert.deepEqual(Object.keys(entryOf(r, 0)).slice(0, 4), ['productId', 'awemeUID', 'channelInfo', 'isUserEdit']);
    assert.deepEqual(entryOf(r, 0).channelInfo, channel);
    assert.equal(Object.hasOwn(entryOf(r, 1), 'channelInfo'), false);
    assert.deepEqual(r.json().decisions.channelInfo, [{ productId: PA, awemeUid: U1, channelInfo: channel }]);
    // the product's own channel (the 全域 form's productChannels) is not sent by this form
    assert.equal(Object.hasOwn(bodyOf(r).deliveryCmds[0].promotionObjectCmd, 'productChannels'), false);
    // a row whose productInfo.channel is an explicit null: the page sends "channelInfo":null for it (JSON.stringify keeps a null), so does this run — and a row with no channel key sends no key
    const nulled = await go([...pairFlags([`${PA}:${U1}`, `${PB}:${U2}`]), ...REAL], fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { productInfo: { id: PA, channel: null } }) } }));
    assert.equal(nulled.code, 0, nulled.err);
    assert.deepEqual(Object.keys(entryOf(nulled, 0)).slice(0, 4), ['productId', 'awemeUID', 'channelInfo', 'isUserEdit']);
    assert.equal(entryOf(nulled, 0).channelInfo, null);
    assert.match(createsOf(nulled)[0].body, /"awemeUID":"9200000000000011","channelInfo":null,"isUserEdit":false/);
    assert.equal(Object.hasOwn(entryOf(nulled, 1), 'channelInfo'), false);
    assert.deepEqual(nulled.json().decisions.channelInfo, [{ productId: PA, awemeUid: U1, channelInfo: null }]);
});

test('the two switches only some accounts have: smartShippingInsuranceMode from GetSmartShippingInsuranceSwitch (read in the page\'s step), smartInstallmentMode from the default-on whitelist', async () => {
    const both = await go([...flags(), ...REAL], fresh({ whitelist: { inSmartShippingInsuranceWhiteList: true, inSmartInstallmentWhiteList: true } }));
    assert.equal(both.code, 0, both.err);
    assert.equal(both.seen.filter((s) => s === `GET ${P.userInfo}`).length, 1);
    assert.ok(both.seen.includes('GET /ad/api/creation/agw/GetSmartShippingInsuranceSwitch'), 'the switch is read');
    assert.deepEqual(Object.keys(strategyOf(both)).slice(-3), ['QCPXMode', 'smartShippingInsuranceMode', 'smartInstallmentMode']);
    assert.deepEqual([strategyOf(both).smartShippingInsuranceMode, strategyOf(both).smartInstallmentMode], [2, 1]);
    assert.deepEqual([both.json().decisions.smartShippingInsuranceMode.sent, both.json().decisions.smartInstallmentMode.sent], [2, 1]);
    const closed = await go([...flags(), ...REAL], fresh({ whitelist: { inSmartShippingInsuranceWhiteList: true, inSmartInstallmentWhiteList: true, smart_installment_default_on_white_list: true }, shippingSwitch: { EnableOpen: false } }));
    assert.deepEqual([strategyOf(closed).smartShippingInsuranceMode, strategyOf(closed).smartInstallmentMode], [1, 2]);
    const none = await go([...flags(), ...REAL], fresh());
    assert.equal(none.seen.includes('GET /ad/api/creation/agw/GetSmartShippingInsuranceSwitch'), false, 'no read where the account has no such field');
    assert.equal(Object.hasOwn(strategyOf(none), 'smartShippingInsuranceMode') || Object.hasOwn(strategyOf(none), 'smartInstallmentMode'), false);
    // a switch answer of another shape stops the run before the write
    const odd = await go([...flags(), ...REAL], fresh({ whitelist: { inSmartShippingInsuranceWhiteList: true }, shippingSwitch: {} }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /"EnableOpen" is missing, not true\/false/);
    assert.deepEqual(createsOf(odd), []);
});

test('the products\' tags go into productTagList as the platform\'s detail has them, the schedule and 智能优惠券 as asked', async () => {
    const r = await go([...flags({ '--start': '2026-10-19', '--end': '2026-10-20', '--qcpx': 'on' }), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    const b = bodyOf(r);
    assert.deepEqual(b.deliveryCmds[0].promotionObjectCmd.productTagList, { [PA]: [101, 102] });
    assert.equal(strategyOf(r).scheduleType, 2);
    assert.match(strategyOf(r).startTime, /^\d{10}$/);
    assert.equal(Number(strategyOf(r).endTime) - Number(strategyOf(r).startTime), 2 * 86400 - 1);
    assert.equal(strategyOf(r).QCPXMode, 2);
    assert.equal(strategyOf(r).budget, '30050000');
    assert.equal(strategyOf(r).ecpRoi2Goal, 2.5);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', 'the read-back holds both times and the 智能优惠券 mode');
});

// ---- what is said before the write ------------------------------------------------------------------------------------------------------------------------------------------

test('what a person reading a run live needs comes BEFORE the create reaches the platform: the evidence grade, what publishing does to other plans, what could not be honoured, and what the platform has accepted so far (two real creates) and what it has not been sent', async () => {
    const r = await go([...flags({ '--aigc': 'omit' }), ...REAL], fresh());
    const atWrite = r.stderrAt.find(([what]) => what === `POST ${P.create}`)[1];
    assert.match(atWrite, /evidence grade B for this request/);
    assert.match(atWrite, /can DELETE mutually exclusive 全域 plans of the same product and 抖音号/);
    assert.match(atWrite, /--aigc omit leaves enableAigcCreative out/);
    assert.match(atWrite, /note: not known: What the platform accepts beyond the two real creates of 2026-10-10 is not known: it accepted the body of one pair both times/);
    assert.doesNotMatch(atWrite, /never been seen on the wire|beyond the one real create/, 'the body was sent twice, for real, and accepted');
    assert.match(atWrite, /created ON/);
    // a preview says none of it: there is no send
    const preview = await go(flags(), fresh());
    assert.doesNotMatch(preview.err, /can DELETE mutually exclusive/);
    // a blocked run says none of it either
    const blocked = await go([...flags(), ...REAL], fresh({ takenNames: new Set([PLAN_NAME]) }));
    assert.doesNotMatch(blocked.err, /can DELETE mutually exclusive/);
});

test('the result shows what the platform said about each pair and nothing of the product itself: no title, price, stock, category or shop name', async () => {
    const r = await go(flags(), fresh());
    const text = JSON.stringify(r.json().reads);
    assert.doesNotMatch(text, /测试商品1|测试店铺|类一|1990|ceshi_unique|ceshi_show/);
    assert.deepEqual(r.json().reads.pairs.map((p) => [p.productId, p.awemeUid, p.productFound, p.rowFound, p.official, p.disabled]), [[PA, U1, true, true, true, false]]);
    assert.equal(r.json().reads.nameTaken, false);
    assert.equal(r.json().reads.dangerWords, 0);
});

// ---- the help ----------------------------------------------------------------------------------------------------------------------------------------------------------------

test('the help says what the command is: the usage line, every option, the guards, the body, AIGC (which values the page can send and which was never seen), the pause, the read-back, the way back, what is not known — and --help sends nothing', async () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    assert.match(cmd.help, /^dy qianchuan plan-create-overall-product — create ONE 商品乘方 · 商品自选 · 控成本 plan/);
    for (const option of ['--name', '--pair', '--product', '--aweme', '--bid', '--budget', '--roi', '--start', '--end', '--qcpx', '--aigc', '--alliance-cost', '--pause-after-create', '--agreement', '--aavid', '--execute', '--no-open', '--out', '--expect-shop-id']) {
        assert.ok(text.includes(option), `the help names ${option}`);
    }
    for (const must of [
        '/uni-creation/overall-product-multi', 'POST /ad/api/creation/v1/ad/create', 'adlabScene 1', 'multi-抖音号', 'can DELETE mutually exclusive 全域 plans', 'REFUSES a pair that ANY plan holds', 'plan-upgrade-overall',
        'inMultiAwemeWhiteList', 'action 11', 'check-product-delivery-type', 'roi2UpperBound', 'second answer', 'immediately before the send', 'enableAigcCreative', 'autoAwemeMaterial', 'deleteProductMaterials',
        'smartShippingInsuranceMode', 'channelInfo', 'SelfCreateAdTrace', 'both true and false are requests the page can send', 'created ON', '--pause-after-create',
        'plan-switch --id <adId> --to off', 'qianchuan uni-campaigns --scene overall', 'none of the four 全域 views', 'plan-delete', 'cannot be undone', 'one create request, never retried', '--transport http is refused',
        'grade B', 'plan-create-batch',
        // what the two real creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51) made true
        "the platform ACCEPTED this tool's body twice, 2026-10-10 (docs/VALIDATION.md sections 49 and 51: one pair, 控成本, a start ten days ahead, --aigc off, both times — the first answer's data held adId and orderId); what it accepts beyond those runs is not known",
        'ran for real TWICE (2026-10-10, docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42): each time one pair on the approved test product and 抖音号, 控成本, a start ten days ahead',
        "the create's own verdict was ACCEPTED_UNVERIFIED the first time, for the lagging total alone, and VERIFIED_SUCCESS the second time — the first run of the patient read of the listings (7 reads, 57.5 seconds of waiting, then the closing read of the other five listings, all complete)",
        'both real creates read the 商品乘方 table with the new plan among its rows and a total that did not count it yet — 73 rows against a total of 72 — and on the second the total caught up between 37.5 and 57.5 seconds of waiting after the first read',
        'A live run uses a product no plan holds, in the picker and in the listings (the plans that already list a product of the create are recorded in reads.planListings.productHolds and said on stderr before the send)',
        'Not run for real: whether a new plan is ON at the instant it is created (the pause landed before any read, both times), more than two pairs, --aigc on / auto / omit, --agreement, a start of today, a create without --pause-after-create; of the patient read, the waits used up (ACCEPTED_UNVERIFIED after 87.5 seconds), a listing read that fails after a real create, a closing read that finds a change, a plan listed in two tables of one snapshot; an account whose 乘方 table is the Vue page; the variable-only path of the table decision.',
        '--aigc off ran for real twice (2026-10-10, accepted both times), --aigc on, auto and omit never',
        'enter_from_inside', 'from the Vue 乘方 table and', 'from the React one', 'decisions.entryTag',
        // the other plans: the six listings, the comparison, the alarm, what it does not see
        'six plan listings', 'as its last read before the send', 'STOP the send', 'readBack.otherPlans', '[OTHER_PLANS_CHANGED]', 'unconfirmed', 'no longer listed', '小店随心推 orders and the 标准推广 plans are in no listing',
        '[PLAN_MAY_BE_ON]', 'patiently', 'a product no plan holds', 'two POSTs — the baseline, then with the graph flag the inputs built from its answer and the goal, else the baseline again',
        // the pause of a 乘方 plan: what the shared text above it does not say
        'For a 商品乘方 plan the pause', "It ran for real TWICE on a 乘方 plan, as the pause after each of the two real creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51): handed to the transport 4 ms and 3 ms after the create's answer, VERIFIED_SUCCESS both times, the plan read OFF", 'the command plan-switch itself was left out of the real runs of 2026-10-10 (section 44) on purpose and ran for real on a 乘方 plan on 2026-10-11 (section 57: --to on and --to off on a test plan whose start lay two weeks ahead, both VERIFIED_SUCCESS)',
        "The shape of this create's answer was seen twice (the first answer's data held adId and orderId; the second answer named the plan's adId too, the pause was sent for it)", 'compares the name of the plan the pause went to', '[PAUSED_OTHER_PLAN]', 'plan-switch --id <that plan> --to on',
        'ROI suggestion read right before the send',
    ]) assert.ok(text.includes(must), `the help says ${must}`);
    // what the first real create made false, and what the second made false in its turn, is gone from the help
    for (const gone of ['Not run for real: any create', 'the handoff of this work has the plan', 'this create has never been run either', 'it has never been seen on the wire for a 乘方 plan', 'none of them has ever been seen on the wire', 'The first live run uses a product no plan holds', 'one pair on a free test product (picker available,', 'has never been run on a 乘方 plan', 'Because the shape of this create\'s answer has never been seen', 'ran for real ONCE', 'ACCEPTED this tool\'s body once', 'It ran for real ONCE on a 乘方 plan', 'the one real create of 2026-10-10', 'was seen once (the data held adId and orderId)', 'the first real create read the 商品乘方 table', '--aigc off ran for real once']) {
        assert.ok(!text.includes(gone), `the help no longer says ${gone}`);
    }
    const r = await go(['--help'], fresh());
    assert.equal(r.code, 0);
    assert.deepEqual(r.seen, []);
    assert.match(r.out, /plan-create-overall-product/);
});

test('the header of the command says what is true of it now: offline regression plus TWO real runs (2026-10-10, docs/VALIDATION.md sections 49 and 51) that the platform accepted, grade B with no native capture, and what has not been run', () => {
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/plan-create-overall-product.mjs', import.meta.url), 'utf8').split('\n').slice(0, 14).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /CURRENT VERIFICATION \(2026-10-10\): registered by the integrator \(not by this file\); offline regression — a fake 千川 platform behind the real page transport and the real dispatcher — plus TWO real runs of 2026-10-10 \(docs\/VALIDATION\.md sections 49 and 51, page transport\), both on the same shape: one pair/);
    // the first run (section 49)
    assert.match(head, /FIRST RUN \(section 49, 07:43-07:47, main da27c70\): the platform ACCEPTED the body \(the answer's data held adId and orderId: plan 1878617689090128\)/);
    assert.match(head, /the pause was handed to the transport 4 ms after the create's answer and was VERIFIED_SUCCESS \(answered at \+338 ms, the plan read OFF at \+1560 ms\)/);
    assert.match(head, /the create's own verdict was ACCEPTED_UNVERIFIED, for the lagging total of the 乘方 listing alone \(73 rows against a total of 72; create-listings-overall\.mjs LISTING_LAG_WAITS_MS answers that\)/);
    // the second run (section 51): the first run of the patient read
    assert.match(head, /SECOND RUN \(section 51, 15:38-15:42, main 80feaf4, plan 1878647548477636\), the first run of the patient read: the platform accepted the body again; the pause was handed to the transport 3 ms after the create's answer and was VERIFIED_SUCCESS \(answered at \+467 ms, the plan read OFF at \+1699 ms\)/);
    assert.match(head, /the 乘方 商品自选 listing read 73 rows against a total of 72 in rounds 1-6 and 73 against 73 in round 7 \(7 reads, 57\.5 s of waiting\), then the closing read of the other five listings, all complete; no other plan was missing, unconfirmed, changed or added \(98 plans before the send, 99 after\); the long-wait note was said once; the create's own verdict was VERIFIED_SUCCESS\./);
    assert.match(head, /The body is the page code's, grade B: no native capture of the page's own request, accepted by the platform twice, 2026-10-10\./);
    assert.match(head, /NOT run for real: whether the plan is ON at the instant it is created \(the pause landed before any read, both times\), more than two pairs, --aigc on \/ auto \/ omit, --agreement, a start of today, a create without --pause-after-create, a lag longer than the waits \(the ACCEPTED_UNVERIFIED end of the patient read\), a read that fails after a real create, a closing read that finds a change, a plan in two tables of one snapshot, an account whose 乘方 table is the Vue page, the variable-only path of the table decision, plan-switch as a command on a 乘方 plan and a start \(--to on\)\. Every further real run needs a written agreement\./);
    assert.doesNotMatch(head, /offline regression only|no 商品乘方 create has ever been sent|the live acceptance plan of the handoff|plus ONE real run|accepted by the platform once|NOT run for real: whether the plan is ON at the instant it is created \(the pause landed before any read\), two/);
});

test('the options table is the command\'s: the pair is a list, the rest strings and flags; the write options and the pause option are the shared ones', () => {
    assert.deepEqual(cmd.options.pair, { type: 'list' });
    for (const name of ['name', 'product', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'alliance-cost', 'agreement', 'aavid', 'execute', 'pause-after-create', 'out', 'no-open']) assert.ok(Object.hasOwn(cmd.options, name), name);
    assert.equal(cmd.options.execute.type, 'boolean');
    assert.equal(cmd.options['pause-after-create'].type, 'boolean');
});

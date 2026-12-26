// `guarantee-programs` (假一赔四 / 坏损包赔 / 消费者权益 / 正品保障 agreement; the 安心购 page is offline in the page code), against a simulated platform shaped like the live answers of
// 2026-10-13: the 假一赔四 answer with its three markup links, the check that says `permitted: false` with a code, the damage answer that is ONLY `damage_offline_info: {offline: true}`,
// the agreement template and a seal record that carries `agreement` and no `record`, the consumer-equity kv document. Every value is invented. Asserted: what is sent (paths, queries, the
// signing app), the strict readings, what is not concluded (a signed agreement from an answer that does not carry the page's key), and that nothing is switched or signed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { SERVICE_PATHS } from '../src/ark/freight-service.mjs';
import {
    AGREEMENT_TYPE, EQUITY_KEY, GUARANTEE_APP, GUARANTEE_PATHS, NOT_PERMITTED, PAGES, SERVICE_STATUS, agreementQuery, damageQuery, equityCards, readAgreementRecord, readAgreementTemplate,
    readDamageCompensate, readEquityConfig, readFakeOneCheck, readFakeOneStatus,
} from '../src/ark/guarantee-programs.mjs';
import * as guaranteeCmd from '../src/commands/guarantee-programs.mjs';
import { cli } from './support/cli.mjs';
import { NOW, failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const P = {
    fakeOne: '/api/edith/fulfillment-data/fake_one_compensate_four',
    fakeOneCheck: '/api/edith/fulfillment-data/fake_one_compensate_four/check',
    damage: '/api/edith/fulfillment-data/get_seller_damage_compensate',
    template: '/edith/api/seller/agreement/template',
    record: '/edith/api/seller/agreement/sealrecord',
    kv: '/api/edith/kv/common',
    status: '/api/edith/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2',
};
const NOW_MS = NOW.getTime();

const fakeOne = (over = {}) => ({
    fake_one_compensate_ten_updateTime: NOW_MS, can_set_fake_one_compensate_ten: false, clean_tag: true, has_negative_feedback: false,
    service_description: '1.fake condition one.{{"type":"link","href":"https://ark.xiaohongshu.com/app-violation/feedback?metricKey=x","content":"查看详情"}}\n2.fake condition two',
    fake_one_compensate_four_status: 0, update_time: NOW_MS, fake_one_compensate_ten_status: 0, ...over,
});
const damageOffline = () => ({ damage_offline_info: { offline: true } });
const template = (over = {}) => ({ type: 4, version: 3, agreementContent: 'https://oa.xiaohongshu.com/h5/terms/FAKE001/-1', ...over });
const record = (over = {}) => ({ agreement: { agreementContent: 'https://oa.xiaohongshu.com/h5/terms/FAKE001/-1', type: 'authenticGuarantee', version: 3 }, ...over });
const equityDoc = () => ({
    isBanner: false, bannerLink: 'https://docs.xiaohongshu.com/doc/fake?x=1', bannerUrl: 'https://img.example/banner.png',
    header: { title: '消费者权益保障', text: 'fake header text' },
    cardConfig: {
        statusText: { open: '已开通', notOpen: '未开通', reach: '已达标', noReach: '未达标' },
        statusColor: { open: 'green', notOpen: 'grey', reach: 'green', noReach: 'red' },
        btnText: { open: '查看详情', notOpen: '立即开通', reach: '查看详情', noReach: '查看详情' },
    },
    cards: {
        freightServiceV2: { title: '运费宝', text: 'fake text one', joinLink: 'https://ark.xiaohongshu.com/app-order/freightService?entry=a', notJoinLink: 'https://ark.xiaohongshu.com/app-order/freightService?entry=b', key: 'freightServiceV2', featureList: [{ text: '提升转化率 ', url: 'https://img.example/1.png' }] },
        oneFour: { title: '假一赔四', text: 'fake text two', joinLink: 'https://ark.xiaohongshu.com/app-order/compensate/four', notJoinLink: 'https://ark.xiaohongshu.com/app-order/compensate/four', key: 'oneFour', featureList: [] },
        damageCompensate: { title: '坏损包赔', text: 'fake text three', key: 'damageCompensate', joinLink: 'https://ark.xiaohongshu.com/app-fulfillment-service/damage_compensation', notJoinLink: 'https://ark.xiaohongshu.com/app-fulfillment-service/damage_compensation', featureList: [{ text: '标签透传', url: 'https://img.example/3.png' }] },
    },
    container: [{ title: '基础权益', titleText: '', lineData: ['freightServiceV2', 'oneFour'] }, { title: '特色权益', titleText: 'fake sub', lineData: ['damageCompensate'] }],
});

/** cfg: every answer can be overridden. */
function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `GET ${P.fakeOne}`) return ok(cfg.fakeOne ?? fakeOne());
        if (key === `GET ${P.fakeOneCheck}`) return ok(cfg.check ?? { permitted: false, not_permitted_code: 2 });
        if (key === `GET ${P.damage}`) return ok(cfg.damage ?? damageOffline());
        if (key === `GET ${P.template}`) return ok(cfg.template ?? template());
        if (key === `GET ${P.record}`) return ok(cfg.record ?? record());
        if (key === `GET ${P.status}`) return ok(cfg.status ?? { seller_carriage_insurance: { carriage_insurance_enabled: false, finance_balance_fen: 0 } });
        if (key === `GET ${P.kv}`) {
            const keys = r.query.keys.split(',');
            return ok({ kvList: keys.map((k) => ({ biz: 'fulfillment', scene: 'service', key: k, value: JSON.stringify(cfg.kvDocs?.[k] ?? equityDoc()) })) });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(guaranteeCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(guaranteeCmd, platform, opts, cfg, check);
const sent = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

// ════════ the pure parts ════════

test('the request shapes: the agreement type constant of the page, the two include_text_info forms', () => {
    assert.deepEqual(agreementQuery(), { type: 'authenticGuarantee' });
    assert.equal(AGREEMENT_TYPE, 'authenticGuarantee');
    assert.deepEqual(damageQuery({ withText: true }), { include_text_info: true });
    assert.deepEqual(damageQuery({ withText: false }), { include_text_info: false });
    assert.equal(GUARANTEE_APP, 'fulfillmentserviceark');
    assert.equal(GUARANTEE_PATHS.agreementTemplate, '/edith/api/seller/agreement/template');
});

test('假一赔四 status: the constants of the page name the codes, the conditions text keeps its link (query dropped), a never-set program says its stamp is the request time; the page\'s words follow the flags', () => {
    const r = readFakeOneStatus(fakeOne(), NOW);
    assert.deepEqual([r.four, r.ten, r.canSetTen, r.cleanTag, r.hasNegativeFeedback], [{ code: 0, name: 'CLOSED' }, { code: 0, name: 'CLOSED' }, false, true, false]);
    assert.equal(r.updateTime.isRequestTime, true);
    assert.equal(r.tenUpdateTime.isRequestTime, true);
    assert.match(r.conditionsText.text, /fake condition one\.查看详情\n2\.fake condition two/);
    assert.deepEqual(r.conditionsText.links, [{ text: '查看详情', href: 'https://ark.xiaohongshu.com/app-violation/feedback' }]);
    assert.deepEqual(r.pageSays, ['品质负反馈率已达标，支持有品牌资质的商品透传假一赔四标签']);
    assert.deepEqual(SERVICE_STATUS, { 0: 'CLOSED', 1: 'OPEN', 2: 'EXCEPTION_CLOSED' });
    const open = readFakeOneStatus(fakeOne({ fake_one_compensate_four_status: 1, has_negative_feedback: true, clean_tag: false }), NOW);
    assert.equal(open.four.name, 'OPEN');
    assert.equal(open.pageSays.length, 2);
    assert.match(open.pageSays[0], /未达标/);
    assert.match(open.pageSays[1], /品牌错误/);
    const closed = readFakeOneStatus(fakeOne({ fake_one_compensate_four_status: 2, fake_one_compensate_ten_status: 2 }), NOW);
    assert.deepEqual([closed.four.name, closed.ten.name, closed.pageSays.length], ['EXCEPTION_CLOSED', 'EXCEPTION_CLOSED', 3]);
    assert.equal(readFakeOneStatus(fakeOne({ fake_one_compensate_four_status: 9 }), NOW).four.name, null, 'a code the page does not name has no name');
    assert.deepEqual(readFakeOneStatus(fakeOne({ brand_new: 1 }), NOW).otherFields, ['brand_new']);
    const bare = readFakeOneStatus({ fake_one_compensate_four_status: 1 }, NOW);
    assert.deepEqual(Object.keys(bare), ['four'], 'a flag the answer does not carry is not invented');
    for (const bad of [null, {}, fakeOne({ fake_one_compensate_four_status: undefined }), fakeOne({ fake_one_compensate_four_status: '0' }), fakeOne({ clean_tag: 'yes' }), fakeOne({ service_description: 7 }), fakeOne({ update_time: 'x' })]) {
        assert.throws(() => readFakeOneStatus(bad, NOW), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
});

test('假一赔四 check: permitted false needs its code; the page\'s table gives the toast and the modal words; a code the table does not name is reported as it is; contradictions are noted', () => {
    const r = readFakeOneCheck({ permitted: false, not_permitted_code: 2 });
    assert.deepEqual([r.permitted, r.notPermittedCode, r.reason.name], [false, 2, 'DEPOSIT_SHORTAGE']);
    assert.equal(r.reasonNote, undefined, 'a consistent answer carries no note');
    assert.equal(readFakeOneCheck({ permitted: true, not_permitted_code: 0 }).reasonNote, undefined);
    assert.equal(readFakeOneCheck({ permitted: true, not_permitted_code: 0 }).notPermittedCode, 0, 'code 0 is a code, not an absent one');
    assert.match(r.reason.toast, /保证金未足额缴纳或不足3000元/);
    assert.match(r.reason.modal, /保证金金额>=3000元/);
    assert.deepEqual(Object.keys(NOT_PERMITTED).map(Number), [0, 1, 2, 3, 4]);
    assert.deepEqual(readFakeOneCheck({ permitted: true }), { permitted: true, notPermittedCode: null }, 'permitted with no code: the page\'s default is PERMITTED');
    assert.equal(readFakeOneCheck({ permitted: true, not_permitted_code: 0 }).reason.name, 'PERMITTED');
    assert.equal(readFakeOneCheck({ permitted: false, not_permitted_code: 77 }).reason.name, null);
    assert.match(readFakeOneCheck({ permitted: false, not_permitted_code: 77 }).reason.note, /does not name/);
    assert.match(readFakeOneCheck({ permitted: true, not_permitted_code: 2 }).reasonNote, /permitted is true although/);
    assert.match(readFakeOneCheck({ permitted: false, not_permitted_code: 0 }).reasonNote, /permitted is false although/);
    for (const bad of [null, {}, { permitted: 'no' }, { permitted: false }, { permitted: true, not_permitted_code: '2' }]) assert.throws(() => readFakeOneCheck(bad), mismatch, JSON.stringify(bad));
});

test('坏损包赔: the live answer is ONLY an offline flag (no seller block — "not answered", not "disabled"); a seller block carries its flag; an answer with neither is SCHEMA_MISMATCH', () => {
    const off = readDamageCompensate(damageOffline());
    assert.deepEqual(off, { sellerBlock: null, offline: { offline: true } });
    const on = readDamageCompensate({ seller_damage_compensate: { damage_compensate_enabled: true, home_page_text_info: { content: 'x' }, support_text_info: {}, extra: 1 }, damage_offline_info: { offline: false, warn_text: 'fake{{ "type":"text","content": " warn" }}' } });
    assert.deepEqual(on.sellerBlock, { enabled: true, textInfoBlocks: ['home_page_text_info', 'support_text_info'], otherFields: ['extra'] });
    assert.deepEqual(on.offline, { offline: false, warnText: { text: 'fake warn' } });
    assert.deepEqual(readDamageCompensate({ seller_damage_compensate: { damage_compensate_enabled: false } }), { sellerBlock: { enabled: false }, offline: null });
    for (const bad of [null, {}, { damage_offline_info: {} }, { damage_offline_info: { offline: 'yes' } }, { seller_damage_compensate: {} }, { seller_damage_compensate: [] }, { damage_offline_info: [] },
        { seller_damage_compensate: { damage_compensate_enabled: 'true' } }]) {
        assert.throws(() => readDamageCompensate(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readDamageCompensate({ seller_damage_compensate: [] }), /seller_damage_compensate is not an object/);
    assert.throws(() => readDamageCompensate({ damage_offline_info: 'x' }), /damage_offline_info is not an object/);
    assert.throws(() => readDamageCompensate({ seller_damage_compensate: { damage_compensate_enabled: true }, damage_offline_info: [] }), /damage_offline_info is not an object/);
    assert.deepEqual(readDamageCompensate({ ...damageOffline(), brand_new: 1 }).otherFields, ['brand_new']);
});

test('the agreement: the template\'s version and link; the seal record is reported by its facts — the page\'s `record` key absent means the page\'s own rule is not applicable as written, and "signed" is never claimed', () => {
    assert.deepEqual(readAgreementTemplate(template()), { version: 3, href: 'https://oa.xiaohongshu.com/h5/terms/FAKE001/-1', type: 4 });
    assert.equal(readAgreementTemplate(template({ type: undefined })).type, undefined);
    const noRecord = readAgreementRecord(record());
    assert.deepEqual([noRecord.hasRecordKey, noRecord.agreement.type, noRecord.agreement.version], [false, 'authenticGuarantee', 3]);
    assert.match(noRecord.pageRule, /absent/);
    assert.match(noRecord.pageRule, /not stated/);
    assert.equal('signed' in noRecord, false);
    const withRecord = readAgreementRecord({ record: { id: 1 } });
    assert.deepEqual([withRecord.hasRecordKey, withRecord.agreement], [true, null]);
    assert.match(withRecord.pageRule, /treats the agreement as signed/);
    assert.deepEqual(readAgreementRecord({}).agreement, null);
    assert.equal(readAgreementRecord(record({ link: 1 })).otherFields[0], 'link');
    for (const bad of [null, {}, template({ version: '3' }), template({ agreementContent: '' }), template({ agreementContent: undefined }), template({ type: [] })]) assert.throws(() => readAgreementTemplate(bad), mismatch, JSON.stringify(bad));
    for (const bad of [null, { agreement: 'x' }, { agreement: { type: 'a', version: '1', agreementContent: 'https://x.xiaohongshu.com/p' } }, { agreement: { type: 'a', version: 1 } }]) {
        assert.throws(() => readAgreementRecord(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readAgreementRecord({ agreement: 'x' }), /agreement is not an object/);
    assert.throws(() => readAgreementRecord({ agreement: { type: 'a', version: 1, agreementContent: '' } }), mismatch, 'an empty link is not a link');
});

test('the consumer-equity document: header, cards (links without queries, features trimmed), the status and button words, the groups; pictures are not output; bad shapes are SCHEMA_MISMATCH', () => {
    const c = readEquityConfig(equityDoc());
    assert.deepEqual(c.header, { title: '消费者权益保障', text: 'fake header text' });
    assert.deepEqual(c.cards.map((x) => x.key), ['freightServiceV2', 'oneFour', 'damageCompensate']);
    assert.deepEqual([c.cards[0].joinPage, c.cards[0].notJoinPage, c.cards[0].features], ['https://ark.xiaohongshu.com/app-order/freightService', 'https://ark.xiaohongshu.com/app-order/freightService', ['提升转化率']]);
    assert.deepEqual(c.statusWords.text.open, '已开通');
    assert.deepEqual(c.statusWords.button.notOpen, '立即开通');
    assert.deepEqual(c.banner, { shown: false, page: 'https://docs.xiaohongshu.com/doc/fake' });
    assert.deepEqual(c.groups.map((g) => [g.title, g.cards]), [['基础权益', ['freightServiceV2', 'oneFour']], ['特色权益', ['damageCompensate']]]);
    assert.equal('titleText' in c.groups[0], false, 'an empty sub-title is not output');
    assert.equal(c.groups[1].titleText, 'fake sub');
    assert.deepEqual(c.groups.map((g) => 'hideTitle' in g), [false, false]);
    const hidden = equityDoc();
    hidden.container[0].hideTitle = true;
    assert.deepEqual(readEquityConfig(hidden).groups.map((g) => g.hideTitle), [true, undefined]);
    const noButtonWord = equityDoc();
    noButtonWord.cardConfig.btnText.open = '';
    assert.equal(equityCards(readEquityConfig(noButtonWord), { freightEnabled: true, fakeOneStatus: 0, damage: readDamageCompensate(damageOffline()) })[0].buttonText, '', 'an empty word is kept, not turned into null');
    assert.equal(JSON.stringify(c).includes('img.example'), false);
    const bad = (mut) => { const d = equityDoc(); mut(d); return d; };
    for (const doc of [null, [], bad((d) => { delete d.header; }), bad((d) => { delete d.cards; }), bad((d) => { delete d.cardConfig; }), bad((d) => { delete d.container; }),
        bad((d) => { d.cards.oneFour.title = 5; }), bad((d) => { d.cards.oneFour.featureList = [{}]; }), bad((d) => { d.container[0].lineData = 'x'; }), bad((d) => { d.cardConfig.statusText = 1; }),
        bad((d) => { d.container[0] = 5; }), bad((d) => { d.cards.oneFour = 'x'; })]) {
        assert.throws(() => readEquityConfig(doc), mismatch);
    }
    assert.throws(() => readEquityConfig(bad((d) => { d.cards.oneFour = 'x'; })), /cards\.oneFour is not an object/);
    assert.throws(() => readEquityConfig(bad((d) => { d.container[0] = 5; })), /container\[0\] is not an object/);
    const noStatusWord = equityDoc();
    noStatusWord.cardConfig.statusText.notOpen = '';
    assert.equal(equityCards(readEquityConfig(noStatusWord), { freightEnabled: false, fakeOneStatus: 0, damage: readDamageCompensate(damageOffline()) })[0].statusText, '', 'an empty word is kept, not turned into null');
});

test('the equity cards are computed as the page computes them: 运费宝 from the service flag, 假一赔四 from status === OPEN, 坏损包赔 from the seller block\'s flag (an offline answer is not enabled)', () => {
    const config = readEquityConfig(equityDoc());
    const offline = readDamageCompensate(damageOffline());
    const cards = equityCards(config, { freightEnabled: false, fakeOneStatus: 0, damage: offline });
    assert.deepEqual(cards.map((c) => [c.key, c.open, c.statusText, c.buttonText]), [
        ['freightServiceV2', false, '未开通', '立即开通'], ['oneFour', false, '未开通', '立即开通'], ['damageCompensate', false, '未开通', '立即开通'],
    ]);
    assert.match(cards[2].computedFrom, /no seller_damage_compensate block/);
    assert.equal(cards[2].offline, true);
    assert.deepEqual(cards.slice(0, 2).map((c) => [c.offline, c.computedFrom]), [[undefined, undefined], [undefined, undefined]], 'the damage card alone carries the offline flag');
    const on = equityCards(config, { freightEnabled: true, fakeOneStatus: 1, damage: readDamageCompensate({ seller_damage_compensate: { damage_compensate_enabled: true } }) });
    assert.deepEqual(on.map((c) => c.open), [true, true, true]);
    assert.equal(on[0].page, 'https://ark.xiaohongshu.com/app-order/freightService');
    const exception = equityCards(config, { freightEnabled: false, fakeOneStatus: 2, damage: offline });
    assert.equal(exception[1].open, false, 'EXCEPTION_CLOSED is not OPEN');
    const unknown = readEquityConfig({ ...equityDoc(), cards: { ...equityDoc().cards, brandNew: { title: 'x', text: 'y' } } });
    assert.equal(equityCards(unknown, { freightEnabled: false, fakeOneStatus: 0, damage: offline }).at(-1).status, null);
});

test('the page table: 安心购 is offline with no request; every other page lists the requests the page code makes', () => {
    const byPage = Object.fromEntries(PAGES.map((p) => [p.page, p]));
    assert.deepEqual([byPage['/app-order/relieved/shopping'].state, byPage['/app-order/relieved/shopping'].requests], ['offline', []]);
    assert.match(byPage['/app-order/relieved/shopping'].says, /业务已下线/);
    assert.equal(byPage['/app-order/compensate/four'].requests.length, 2);
    assert.equal(PAGES.length, 5);
    assert.equal(SERVICE_PATHS.kv.endsWith('/kv/common'), true);
});

// ════════ the command ════════

test('all: the four pages\' reads in order, signed as the fourth order frontend; the damage answer is read once (with texts) and serves the equity cards; the page table is always there', async () => {
    const { r, h } = await runWith({});
    assert.deepEqual(sent(h), [
        'GET fulfillment-data/fake_one_compensate_four', 'GET fulfillment-data/fake_one_compensate_four/check', 'GET fulfillment-data/get_seller_damage_compensate',
        'GET /edith/api/seller/agreement/template', 'GET /edith/api/seller/agreement/sealrecord',
        'GET kv/common', 'GET fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2',
    ]);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, GUARANTEE_APP);
    assert.equal(h.seen[2].search, '?include_text_info=true');
    assert.equal(h.seen[3].search, '?type=authenticGuarantee');
    assert.equal(h.seen[5].search, `?biz=fulfillment&scene=service&keys=${EQUITY_KEY}`);
    assert.deepEqual([r.fakeOne.status.four.name, r.fakeOne.check.notPermittedCode, r.fakeOne.check.reason.name], ['CLOSED', 2, 'DEPOSIT_SHORTAGE']);
    assert.deepEqual([r.damage.sellerBlock, r.damage.offline], [null, { offline: true }]);
    assert.match(r.notes.join(' '), /offline: true and no seller block/);
    assert.deepEqual([r.agreement.template.version, r.agreement.sealRecord.hasRecordKey, r.agreement.sealRecord.agreement.version], [3, false, 3]);
    assert.deepEqual(r.agreement.crossChecks.map((c) => c.agree), [true, true]);
    assert.deepEqual(r.equity.cards.map((c) => [c.key, c.open]), [['freightServiceV2', false], ['oneFour', false], ['damageCompensate', false]]);
    assert.deepEqual(r.equity.groups.map((g) => [g.title, g.hideTitle]), [['基础权益', true]], 'the page drops 特色权益 and hides the titles while the damage service is offline');
    assert.equal(r.pages.length, 5);
    assert.deepEqual(r.problems, []);
    assert.ok(r.units.statuses && r.units.notPermitted);
});

test('fake-one alone: the status and the check; damage alone asks for the texts; equity alone asks the page\'s own (include_text_info=false) plus the three statuses and the kv document', async () => {
    const a = await runWith({ view: 'fake-one' });
    assert.deepEqual(sent(a.h), ['GET fulfillment-data/fake_one_compensate_four', 'GET fulfillment-data/fake_one_compensate_four/check']);
    assert.equal(a.r.damage, undefined);
    const d = await runWith({ view: 'damage' });
    assert.deepEqual(sent(d.h), ['GET fulfillment-data/get_seller_damage_compensate']);
    assert.equal(d.h.seen[0].query.include_text_info, 'true');
    const e = await runWith({ view: 'equity' });
    assert.deepEqual(sent(e.h), ['GET kv/common', 'GET fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2', 'GET fulfillment-data/fake_one_compensate_four', 'GET fulfillment-data/get_seller_damage_compensate']);
    assert.equal(e.h.seen[3].query.include_text_info, 'false');
    assert.equal(e.r.fakeOne, undefined);
    const g = await runWith({ view: 'agreement' });
    assert.deepEqual(sent(g.h), ['GET /edith/api/seller/agreement/template', 'GET /edith/api/seller/agreement/sealrecord']);
});

test('a seal record that names another version than the template is a problem; a program that is OPEN while the check says not permitted is two facts, not an error (the page reads both on load)', async () => {
    const a = await runWith({ view: 'agreement' }, { record: record({ agreement: { agreementContent: 'https://oa.xiaohongshu.com/h5/terms/FAKE001/-1', type: 'authenticGuarantee', version: 2 } }) });
    assert.match(a.r.problems[0], /another agreement version/);
    assert.deepEqual(a.r.agreement.crossChecks.map((c) => c.agree), [false, true]);
    const b = await runWith({ view: 'fake-one' }, { fakeOne: fakeOne({ fake_one_compensate_four_status: 1 }) });
    assert.deepEqual([b.r.fakeOne.status.four.name, b.r.fakeOne.check.permitted], ['OPEN', false]);
    assert.deepEqual(b.r.problems, []);
    assert.equal(b.r.notes, undefined);
});

test('the damage answer is read once when the damage and equity views are both asked, and once each (with / without texts) when only one is; an unnamed status is a problem; the offline note needs offline AND no block', async () => {
    const both = await runWith({ view: 'all' });
    assert.equal(both.h.seen.filter((s) => s.pathname.endsWith('get_seller_damage_compensate')).length, 1);
    const eq = await runWith({ view: 'equity' });
    assert.equal(eq.h.seen.filter((s) => s.pathname.endsWith('get_seller_damage_compensate')).length, 1);
    assert.equal(eq.h.seen.find((s) => s.pathname.endsWith('get_seller_damage_compensate')).query.include_text_info, 'false');
    const unnamed = await runWith({ view: 'fake-one' }, { fakeOne: fakeOne({ fake_one_compensate_four_status: 9 }) });
    assert.match(unnamed.r.problems[0], /fake_one_compensate_four_status 9 is not one of the page's constants/);
    const onlyFalse = await runWith({ view: 'damage' }, { damage: { damage_offline_info: { offline: false } } });
    assert.deepEqual([onlyFalse.r.damage.sellerBlock, onlyFalse.r.damage.offline], [null, { offline: false }]);
    assert.equal(onlyFalse.r.notes, undefined, 'not offline: nothing to note');
    const both2 = await runWith({ view: 'damage' }, { damage: { seller_damage_compensate: { damage_compensate_enabled: false }, damage_offline_info: { offline: true } } });
    assert.equal(both2.r.notes, undefined, 'a block that is answered is not "no block"');
});

test('with the damage block answered, the equity card follows its flag and nothing is hidden', async () => {
    const { r } = await runWith({}, { damage: { seller_damage_compensate: { damage_compensate_enabled: true }, damage_offline_info: { offline: false } }, fakeOne: fakeOne({ fake_one_compensate_four_status: 1 }), status: { seller_carriage_insurance: { carriage_insurance_enabled: true, finance_balance_fen: 5 } } });
    assert.deepEqual(r.equity.cards.map((c) => c.open), [true, true, true]);
    assert.deepEqual(r.equity.groups.map((g) => g.title), ['基础权益', '特色权益']);
    assert.equal(r.equity.hidden, undefined);
    assert.equal(r.notes, undefined);
});

test('a changed answer stops the run: a kv key the answer does not carry, a damage answer with neither block, a check without its flag', async () => {
    await failsWith({ view: 'equity' }, { kvDocs: { [EQUITY_KEY]: { header: {} } } }, mismatch);
    await failsWith({ view: 'damage' }, { damage: {} }, mismatch);
    await failsWith({ view: 'fake-one' }, { check: {} }, mismatch);
    const noKey = (r) => (r.pathname.endsWith('/kv/common') ? ok({ kvList: [] }) : ok({}));
    await failsWithPlatform(guaranteeCmd, () => noKey, { view: 'equity' }, {}, mismatch);
});

test('nothing is switched or signed: every request is a registered read, no POST is sent, and no path is a switch, a setter or a signature', async () => {
    const { h } = await runWith({});
    for (const s of h.seen) {
        assert.equal(s.method, 'GET');
        assert.equal(isReadRequest(s.method, s.pathname, s.body), true, `${s.method} ${s.pathname}`);
    }
    for (const path of Object.values(GUARANTEE_PATHS)) assert.doesNotMatch(path.split('/').at(-1), /^(switch|set|sign|upgrade|update|create|cancel|delete|open|close|apply)/, path);
});

test('--raw: the answers as they are (the kv document included), marked sensitive; the options are checked before anything is sent', async () => {
    const { out, r, h } = await runWith({ raw: true });
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /^\[RAW\]/.test(n)));
    assert.ok(r.raw.kvConsumerEquity.kvList.length === 1 && r.raw.fakeOneCompensateFour && r.raw.agreementSealRecord);
    assert.ok(r.raw['getSellerDamageCompensate(include_text_info=true)']);
    for (const bad of [{ view: 'nope' }, { view: '' }]) {
        const f = await failsWith(bad, {}, usage);
        assert.equal(f.seen.length, 0);
    }
});

test('through the CLI: listed, with help, and a bad view is a usage error (exit 2) before a browser is touched', async () => {
    const help = await cli(['guarantee-programs', '--help'], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /guarantee-programs/);
    const bad = await cli(['guarantee-programs', '--view', 'nope'], { XHS_CDP_ENDPOINT: 'http://127.0.0.1:1' });
    assert.equal(bad.code, 2);
});

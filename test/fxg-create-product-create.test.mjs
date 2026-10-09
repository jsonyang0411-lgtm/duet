import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_COMMANDS } from '../src/cli.mjs';
import * as productCreate from '../src/commands/fxg/product-create.mjs';
import { CHECK_STATUS_NAMES, afterSubmitHint, buildCreate, readRequest } from '../src/commands/fxg/product-create.mjs';
import { CHECK_STATUS, initialValues, parseSchema } from '../src/commands/fxg/create-schema.mjs';
import {
    ACTIONS, CATEGORY, GLOBAL, OTHER_SHOP, SALT, SHOP, SIGN_KEY, SOURCE, SOURCE_B, answered, blankValues, createPlatform, createdId, formModel, runCli, schemaBody, sourceValues,
} from './fxg-create-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// fxg product-create: the whole matrix of test/write-reference.test.mjs for one CREATE command, through the real dispatch (io.commands), a real PageTransport
// over a fake DevTools connection, and a stateful fake platform (test/fxg-create-helpers.mjs) that answers only in the shapes the page's code shows and checks
// the request_extra signature by decoding it independently. The requests are derived from the page's code (grade B); nothing here was seen on the wire.
// Every id, name and number is made up.

const COMMANDS = { fxg: { 'product-create': productCreate } };
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const SCHEMA = 'POST /product/tproduct/getSchema';
const WRITE = 'POST /product/tproduct/addWithSchema';
const NEW_TITLE = '测试新标题：一二三四五六七八九十十一';
const fresh = (over = {}) => ({ sources: new Map([[SOURCE, sourceValues()], [SOURCE_B, sourceValues({ title: '测试另一个商品的标题甲乙丙丁戊己庚辛', freight_id: '7000002' })]]), ...over });
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const tmpFile = (name, content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-create-')), name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};
const go = async (argv, state = fresh(), { env } = {}) => {
    const p = createPlatform(state);
    const r = await runCli(['fxg', 'product-create', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|${OTHER_SHOP}|FAKE-|${SIGN_KEY}":"[A-Za-z0-9+/=]{20,}`), 'no shop id, cookie or signature value on the terminal');
/** The page's routine, written out with Buffer: btoa `rounds` times over shop id + salt, then the count at index 5. */
const signature = (rounds = 3) => {
    let text = `${SHOP}${SALT}`;
    for (let i = 0; i < rounds; i += 1) text = Buffer.from(text, 'latin1').toString('base64');
    return `${text.slice(0, 5)}${rounds}${text.slice(5)}`;
};

test('the fixture tells its fields apart: two products differ in title and freight, and every field of a product has its own value', () => {
    const a = sourceValues();
    const b = fresh().sources.get(SOURCE_B);
    assert.notEqual(a.title, b.title);
    assert.notEqual(a.freight_id, b.freight_id);
    const scalars = [a.title, a.freight_id, a.description, a.pic[0].url, a.pic[1].url, CATEGORY, SHOP, SALT, SIGN_KEY];
    assert.equal(new Set(scalars).size, scalars.length);
    assert.equal(createdId(1).length, 19);
    assert.notEqual(createdId(1), createdId(2));
});

test('a preview reads the shop and the form and writes nothing: the exact body a run would send in create.requestBody (the shared request field carries an outline), blocked nothing, exit 0', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA], 'reads only: the shop and the form');
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.created, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['new_product', 'new-product', '(no product yet)', 'created', 'PREVIEW']);
    assert.match(item(r).detail, /save a draft of a new product copied from a product: the form has 9 nodes \(8 sent\), 1 set by you/);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/product/tproduct/addWithSchema');
    assert.deepEqual(res.request.query, { check_status: '1', appid: '1', _bid: 'ffa_goods' });
    // the shared request field masks every run of six or more digits, so it carries an outline and says where the exact body is
    const keys = ['schema', 'category_id', 'context', 'pass_through_extra', 'check_status', 'session', 'appid', '_bid'];
    assert.deepEqual({ ...res.request.body, bytes: 0 }, {
        outline: true, exactBodyIn: 'create.requestBody', keys, nodes: ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id', 'brand_id', 'description', 'session'], bytes: 0,
    });
    assert.ok(res.request.body.bytes > 500, 'the outline says how big the body is');
    const exact = res.create.requestBody;
    assert.deepEqual(Object.keys(exact), keys, 'no request_extra unless --with-request-extra is given');
    assert.equal(exact.schema.model.title.value, NEW_TITLE);
    assert.equal(exact.schema.model.freight_id.value, sourceValues().freight_id, 'a form value is shown as it is sent, not masked');
    assert.deepEqual(exact.schema.model.pic.value, sourceValues().pic);
    assert.equal(exact.context.feature.copy_product_id, SOURCE, 'the ids of the form are shown');
    assert.match(exact.context.feature.session_publish_id, /^<shop id>1790000000000\d{2}$/, 'the shop id inside the page\'s publish id is hidden');
    assert.deepEqual(exact.session, { token: `<text: ${'session-token-made-up'.length} chars>` }, 'a session value is shown by its length only');
    assert.equal('hidden_field' in exact.schema.model, false);
    assert.deepEqual(exact.schema.model.sku_detail.value.map((row) => 'internal' in row), [false, false]);
    assert.match(res.note, /nothing was written; add --execute to write/);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.equal(res.create.mode, 'draft');
    assert.equal(res.create.checkStatus, 1);
    assert.deepEqual(res.create.source, { kind: 'copy', id: SOURCE });
    assert.deepEqual(res.create.set, [{ path: 'title', value: NEW_TITLE, valueKind: 'text(18)' }]);
    assert.equal(res.create.signature, null);
    assert.equal(res.create.withRequestExtra, false);
    assert.deepEqual(res.create.blockers, []);
    assert.equal(res.create.created, null);
    assert.match(res.create.wayBack, /deleteDraft/);
    // the way back of a published product names the fx-shelf command that exists for a submission in review, and says what is not known about a first submission
    assert.match(res.create.wayBack, /`fxg product-publish-cancel` \(the fx-shelf command, the platform's cancelPublish = 撤销审核 \/ 终止发布\)/);
    assert.match(res.create.wayBack, /whether a FIRST submission reads that way is not known/);
    assert.doesNotMatch(res.create.wayBack, /not implemented/, 'cancelling a submission is implemented by the shelf commands: the text must not say it is not');
    assert.match(productCreate.help, /`fxg product-publish-cancel` \(the fx-shelf command, 撤销审核\)/);
    // the body the page builds also has the container's extra params, which this body does not: said in the differences
    assert.ok(res.create.differences.some((d) => /getExtraParams\(\)/.test(d) && /this body has none/.test(d)), res.create.differences.join('\n'));
    assert.match(r.err, /warning: changing "title" runs 1 of the platform's action rules in the page \(js_handler; ids act-title\): they are NOT run here/);
    assert.match(r.err, /warning: 1 action rule\(s\) run when the page loads the form/);
    assert.match(r.err, /warning: 1 refetch action\(s\) can make the page ask for a new form after a change/);
    assert.match(r.err, /warning: the request goes without the page's request_extra field: this tool does not compute that integrity value unless --with-request-extra is given/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request', 'request']);
    noSecrets(r);
    assert.doesNotMatch(r.out, /session-token-made-up/, 'the session token is not printed');
});

/** The body the page code builds for the fixture copy form with the title set (the expectation of the fidelity tests), written out by hand — not by the command's own builder. */
const expectedBody = ({ publishId, checkStatus = 1, extra = null }) => {
    const source = sourceValues();
    const feature = { session_publish_id: publishId, fast_publish_type: '5', copy_product_id: SOURCE };
    const context = { category_id: CATEGORY, operation_type: 'fast_publish', model_type: 'normal', feature };
    return {
        schema: {
            model: {
                goods_category: { value: source.goods_category }, title: { value: NEW_TITLE }, pic: { value: source.pic },
                sku_detail: { value: source.sku_detail.map(({ internal, ...row }) => row) },
                freight_id: { value: source.freight_id }, brand_id: { value: null }, description: { value: source.description },
                session: { value: { token: 'session-token-made-up' } },
            },
            context: { ...context, gray_components: ['gray-a'] },
        },
        category_id: CATEGORY,
        context,
        pass_through_extra: {},
        ...(extra === null ? {} : { request_extra: extra }),
        check_status: checkStatus,
        session: { token: 'session-token-made-up' },
        appid: 1,
        _bid: 'ffa_goods',
    };
};

test('request fidelity: the create request a run sends is, literally, the one the page code builds — URL, headers and JSON body, and the getSchema before it; no request_extra unless asked for', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => new URL(x.url).pathname === '/product/tproduct/addWithSchema');
    assert.equal(sent.method, 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/addWithSchema?check_status=1&appid=1&_bid=ffa_goods');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    const body = JSON.parse(sent.body);
    const publishId = state.schemaGets[0].feature.session_publish_id;
    assert.match(publishId, new RegExp(`^${SHOP}1790000000000\\d{2}$`), 'the page\'s <shop id><ms><2 digits>');
    assert.deepEqual(body, expectedBody({ publishId }));
    assert.deepEqual(Object.keys(body.schema.model), ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id', 'brand_id', 'description', 'session'], 'the platform\'s order');
    assert.equal('request_extra' in body, false);
    const url = new URL(sent.url);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'msToken']) {
        assert.equal(url.searchParams.has(added), false, added);
        assert.equal(added in body, false, added);
    }
    // the reads before and after: getSchema with the page's contexts, all with the SAME publish id
    const feature = { session_publish_id: publishId, fast_publish_type: '5', copy_product_id: SOURCE };
    assert.deepEqual(state.schemaGets, [
        { feature, operation_type: 'fast_publish' },
        { product_id: createdId(1), feature: { session_publish_id: publishId } },
    ]);
    const asked = p.requests.filter((x) => new URL(x.url).pathname === '/product/tproduct/getSchema');
    assert.deepEqual(asked.map((x) => [x.method, x.url, x.headers]), Array(2).fill(['POST', 'https://fxg.jinritemai.com/product/tproduct/getSchema', [['Content-Type', 'application/json;charset=UTF-8']]]));
    // what the run says it sent is what it sent: the outline's size is the request's, and the exact body differs from the sent one only where it hides something
    const res = r.json();
    assert.equal(res.request.body.bytes, Buffer.byteLength(sent.body));
    assert.match(res.note, /request: what was sent/);
    const exact = res.create.requestBody;
    assert.deepEqual({ ...exact, context: null, session: null, schema: { ...exact.schema, context: null, model: { ...exact.schema.model, session: null } } },
        { ...body, context: null, session: null, schema: { ...body.schema, context: null, model: { ...body.schema.model, session: null } } }, 'everything but the shop id and the session is the same');
    assert.equal(exact.context.feature.session_publish_id, publishId.replace(SHOP, '<shop id>'));
    noSecrets(r);
});

test('--with-request-extra adds the page\'s request_extra to the body: the key and salt the platform served, the shop id, rounds of base64 — decoded independently; the terminal shows only its length', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--with-request-extra', '--execute']);
    assert.equal(r.code, 0, r.err);
    const sent = p.requests.find((x) => new URL(x.url).pathname === '/product/tproduct/addWithSchema');
    const body = JSON.parse(sent.body);
    const publishId = state.schemaGets[0].feature.session_publish_id;
    assert.deepEqual(body, expectedBody({ publishId, extra: { [SIGN_KEY]: signature(3) } }));
    assert.deepEqual(Object.keys(body), ['schema', 'category_id', 'context', 'pass_through_extra', 'request_extra', 'check_status', 'session', 'appid', '_bid'], 'the page\'s order');
    const res = r.json();
    assert.deepEqual(res.create.signature, { key: SIGN_KEY, rounds: 3, degraded: false });
    assert.equal(res.create.withRequestExtra, true);
    assert.deepEqual(res.create.requestBody.request_extra, { [SIGN_KEY]: '<signature: 61 chars>' });
    assert.doesNotMatch(r.out + r.err, new RegExp(signature(3).slice(0, 24)));
    assert.doesNotMatch(r.err, /the request goes without the page's request_extra field/);
    noSecrets(r);
});

test('publish is check_status 2 in the URL and the body; a category source asks for a fresh form and sends the category the platform put in its answer', async () => {
    const { r, state } = await go(['--copy-id', SOURCE, '--mode', 'publish', '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes[0].url.includes('check_status=2'), true);
    assert.equal(state.writes[0].body.check_status, 2);
    assert.equal(state.created[0].check_status, 2);
    const spec = tmpFile('spec.json', { source: { category: CATEGORY }, mode: 'draft', set: { title: NEW_TITLE, pic: [{ url: 'tos-cn-i-test/new-a' }], sku_detail: [{ id: 'sku-n', sku_id: 'sku-n', price: '5.00', stock: 3, spec_detail_ids: ['1'] }], freight_id: '7000009' }, note: '测试用' });
    const c = await go(['--spec', spec, '--execute']);
    assert.equal(c.r.code, 0, c.r.err);
    assert.deepEqual(c.state.schemaGets[0], {
        feature: { session_publish_id: c.state.schemaGets[0].feature.session_publish_id, image_smart_publish_info: '[]' }, category_id: CATEGORY, operation_type: 'select_normal,normal', ability: [],
    });
    assert.deepEqual(c.state.schemaBodies[0].model, { pic: { value: [] }, title: { value: '' }, goods_category_appeal: { value: false } }, 'the first fetch of a category carries the picker\'s model');
    assert.deepEqual(Object.keys(c.state.schemaBodies[0]), ['context', 'model']);
    assert.equal(Object.hasOwn(c.state.schemaBodies[1], 'model'), false, 'the read-back of the created product asks with a context alone');
    const body = c.state.writes[0].body;
    assert.equal(body.schema.model.title.value, NEW_TITLE);
    assert.deepEqual(body.schema.model.pic.value, [{ url: 'tos-cn-i-test/new-a' }]);
    assert.equal(body.category_id, CATEGORY);
    assert.equal(c.r.json().create.note, '测试用');
    assert.equal(item(c.r).outcome, 'VERIFIED_SUCCESS');
});

test('a real write: the shop and the identity first, the form, ONE create, the read-back by the id in the answer — VERIFIED_SUCCESS, the product exists, no restore', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--set', 'sku_detail[0].price="12.34"', '--execute', '--expect-shop-id', SHOP]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, IDENTITY, SCHEMA, WRITE, SCHEMA]);
    assert.equal(state.writes.length, 1);
    assert.equal(state.created.length, 1);
    assert.equal(state.sources.get(createdId(1)).title, NEW_TITLE);
    assert.equal(state.sources.get(createdId(1)).sku_detail[0].price, '12.34');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'created');
    assert.deepEqual(res.create.created, { productId: createdId(1) });
    // after the submit: the read that shows the state, with the page's own names — and no claim about what the platform does with it
    assert.equal(res.create.afterSubmit.read, `fxg product-status --product-id ${createdId(1)}`);
    assert.deepEqual(res.create.afterSubmit.checkStatusNames, { 1: '未提交', 2: '商品审核中', 3: '审核通过', 4: '商品审核驳回', 5: '封禁', 6: '商品解封' });
    assert.match(res.create.afterSubmit.note, /^--mode draft is the page's 保存草稿 \(a draft, not a submission\); what the platform does with it after the submit has not been seen on the wire/);
    assert.match(res.create.afterSubmit.note, /`found: false` there means "this list does not hold it", not "it was not created"/);
    assert.equal(paths(p).includes('POST /stock/manage/list'), false, 'no state is read after the create: the hint only names the read');
    assert.deepEqual(res.restore, [], 'a create is not undone by writing the other way');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 5);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.match(r.err, /restore is empty on purpose/);
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent — not the shop read, not the form, not the create', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute', '--expect-shop-id', SHOP], fresh({ shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.created, []);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('a shop id the platform does not send is SCHEMA_MISMATCH before the form is asked for', async () => {
    for (const data of [{}, { shopId: null }, { shopId: 'not-digits' }, { shopId: 0 }]) {
        const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ shopAnswer: (url) => answered(url.href, { code: 0, msg: '', data }) }));
        assert.equal(r.code, 1, JSON.stringify(data));
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*no usable shop id/, JSON.stringify(data));
        assert.deepEqual(paths(p), [IDENTITY], JSON.stringify(data));
        assert.deepEqual(state.writes, []);
    }
});

test('a fresh category with nothing filled in is blocked, never sent: the required nodes the form still needs are named; a preview says so and exits 0, a run FAILs notSent', async () => {
    const preview = await go(['--category-id', CATEGORY, '--mode', 'draft']);
    assert.equal(preview.r.code, 0, preview.r.err);
    const it = item(preview.r);
    assert.equal(it.outcome, 'PREVIEW');
    assert.equal(it.blocked, true);
    assert.match(it.detail, /^blocked \(/);
    for (const label of ['商品标题', '商品主图', '规格明细', '运费模板']) assert.match(it.detail, new RegExp(label), label);
    assert.equal(preview.r.json().request, undefined, 'a blocked create has no request to show');
    assert.equal(preview.r.json().create.blockers.length, 4);
    const run = await go(['--category-id', CATEGORY, '--mode', 'draft', '--execute']);
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).outcome, 'FAILED');
    assert.equal(item(run.r).notSent, true);
    assert.equal(run.r.json().platformWrites, 0);
    assert.deepEqual(run.state.writes, [], 'nothing was sent');
    assert.deepEqual(paths(run.p), [IDENTITY, SCHEMA]);
    // fill in what it needs and the same create goes out
    const spec = tmpFile('spec.json', { set: { title: NEW_TITLE, pic: [{ url: 'tos-cn-i-test/x' }], sku_detail: [{ id: 'sku-n', sku_id: 'sku-n', price: '5.00', stock: 3, spec_detail_ids: ['1'] }], freight_id: '7000009' } });
    const filled = await go(['--category-id', CATEGORY, '--mode', 'draft', '--spec', spec]);
    assert.equal(filled.r.code, 0);
    assert.equal(item(filled.r).blocked, false);
    assert.equal(filled.r.json().create.blockers.length, 0);
});

test('what cannot be set blocks the create: a node the form does not have, one the platform hides, one it shows disabled, a list element that is not there', async () => {
    const cases = [
        [['--set', 'nope=1'], /the form has no node "nope"/],
        [['--set', 'hidden_field="x"'], /hides node "hidden_field"/],
        [['--set', 'goods_category={"category_leaf_id":"1"}'], /shows node "goods_category" disabled/],
        [['--set', 'pic[5]={"url":"x"}'], /list element 5 is out of range/],
        [['--set', 'sku_detail[0].nomember.deep=1'], /no member "nomember" to go through/],
    ];
    for (const [extra, pattern] of cases) {
        const { r, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', ...extra, '--execute']);
        assert.equal(r.code, 1, extra.join(' '));
        assert.equal(item(r).outcome, 'FAILED', extra.join(' '));
        assert.equal(item(r).notSent, true);
        assert.match(item(r).detail, pattern, extra.join(' '));
        assert.deepEqual(state.writes, [], extra.join(' '));
    }
});

test('the platform\'s own rules: a value you set that breaks one blocks the create; a value the platform served that breaks one only warns and the create goes out', async () => {
    const tooLong = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${'测'.repeat(31)}"`, '--execute']);
    assert.equal(tooLong.r.code, 1);
    assert.match(item(tooLong.r).detail, /title \(商品标题\): rule max_length — 标题最长30个汉字/);
    assert.deepEqual(tooLong.state.writes, []);
    const tooFew = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'pic=[]', '--execute']);
    assert.equal(tooFew.r.code, 1);
    assert.match(item(tooFew.r).detail, /pic \(商品主图\): required, but it is empty/);
    const many = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'pic=[{"url":"a"},{"url":"b"},{"url":"c"},{"url":"d"},{"url":"e"},{"url":"f"}]', '--execute']);
    assert.match(item(many.r).detail, /rule max_input_num — 最多五张/);
    // the source's own title is over the limit: not yours, so it warns and goes out
    const own = fresh();
    own.sources.set(SOURCE, sourceValues({ title: '测'.repeat(31) }));
    const warned = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], own);
    assert.equal(warned.r.code, 0, warned.r.err);
    assert.match(warned.r.err, /warning: title \(商品标题\): rule max_length — 标题最长30个汉字 \(the value is the platform's own; the platform decides\)/);
    assert.equal(warned.state.writes.length, 1);
});

test('values that do not fit the page\'s own type declaration are warned about, by path — and the create still goes out (the declaration is telemetry, not enforcement)', async () => {
    const { r, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'pic=[{"url":"tos-cn-i-test/n"},"plain-text"]', '--set', 'sku_detail[0].price=1234', '--set', 'freight_id=7000009', '--execute']);
    assert.equal(r.code, 0, r.err);
    const w = r.json().create.warnings.join('\n');
    assert.match(w, /pic\[1\]: the page declares an object, this is a string \(the page's own type declaration; advisory\)/);
    assert.match(w, /sku_detail\[0\]\.price: the page declares text, this is a number/);
    assert.match(w, /freight_id: the page declares text, this is a number/);
    assert.equal(state.writes.length, 1, 'advisory: it was sent');
    assert.deepEqual(r.json().create.form.pageTypesChecked, ['pic', 'sku_detail', 'freight_id']);
    // page-conforming values: no such warning
    const fine = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'pic=[{"url":"tos-cn-i-test/n"}]', '--set', 'freight_id="7000009"', '--set', 'sku_detail[0].price="12.34"']);
    assert.doesNotMatch(fine.r.json().create.warnings.join('\n'), /the page's own type declaration/);
});

test('rules that need the platform\'s expression engine are listed as not evaluated — and never block, never count as passed', async () => {
    const state = fresh({
        model: (values) => ({ ...formModel(values), title: { ...formModel(values).title, rules: [{ type: 'expression', value: '$self.value.length > 3', message: '表达式' }, { type: 'async_check', request: { method: 'GET', url: '/x', params: {} } }] } }),
    });
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'title="短"', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().create.notEvaluated.map((k) => [k.node, k.type]), [['title', 'expression'], ['title', 'async_check']]);
    assert.equal(state.writes.length, 1);
});

test('request_extra is the page\'s and only sent when asked for: a platform that requires it refuses a request without it in its own words, accepts the right one (the fake decodes it independently) and refuses a wrong one', async () => {
    // off by default: a platform that does not require it creates the product
    const plain = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ requireSignature: false }));
    assert.equal(plain.r.code, 0, plain.r.err);
    assert.equal('request_extra' in plain.state.writes[0].body, false);
    assert.equal(plain.r.json().create.withRequestExtra, false);
    assert.equal(plain.r.json().create.signature, null);
    // ... and one that requires it says no, in its own words: one write, never retried, nothing created
    const refused = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ requireSignature: true }));
    assert.equal(refused.r.code, 1);
    assert.equal(item(refused.r).outcome, 'FAILED');
    assert.match(item(refused.r).detail, /the platform refused this write and said why: code 40010 — 请求校验失败/);
    assert.equal(refused.state.writes.length, 1);
    assert.deepEqual(refused.state.created, []);
    // with the flag the same platform accepts it (its check decodes the value back to shop id + salt)
    const signed = await go(['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra', '--execute'], fresh({ requireSignature: true }));
    assert.equal(signed.r.code, 0, signed.r.err);
    assert.equal(item(signed.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(signed.state.writes[0].body.request_extra[SIGN_KEY], signature(3));
    // a wrong value is refused in the platform's words
    const wrong = await go(['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra', '--execute'], fresh({ mode: 'signature-wrong', requireSignature: true }));
    assert.equal(wrong.r.code, 1);
    assert.equal(item(wrong.r).outcome, 'FAILED');
    assert.match(item(wrong.r).detail, /the platform refused this write and said why: code 40010 — 请求校验失败/);
    // a global that names a key but carries no salt: signed from the shop id alone — which this fake platform refuses (it expects the salt)
    const noSalt = await go(['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra', '--execute'], fresh({ requireSignature: true, global: { edit_sign_info: { p_key: GLOBAL.edit_sign_info.p_key } } }));
    assert.equal(noSalt.state.writes.length, 1);
    assert.equal(Object.keys(noSalt.state.writes[0].body.request_extra)[0], SIGN_KEY);
    assert.equal(noSalt.r.code, 1);
    // no edit_sign_info at all: the page's default key, and a warning that says so
    const none = await go(['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra', '--execute'], fresh({ noGlobal: true }));
    assert.equal(Object.keys(none.state.writes[0].body.request_extra)[0], '_msToken');
    assert.match(none.r.err, /the form carried no edit_sign_info: request_extra is computed from the shop id alone/);
    assert.equal(none.r.json().create.signature.degraded, true);
    // an unusable edit_sign_info: blocked when the value is asked for, nothing sent — and irrelevant when it is not
    const brokenGlobal = { edit_sign_info: { p_id: SALT } };
    const broken = await go(['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra', '--execute'], fresh({ global: brokenGlobal }));
    assert.equal(broken.r.code, 1);
    assert.match(item(broken.r).detail, /request_extra cannot be made: edit_sign_info.p_key is missing/);
    assert.deepEqual(broken.state.writes, []);
    const unaffected = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ global: brokenGlobal }));
    assert.equal(unaffected.r.code, 0, unaffected.r.err);
    assert.equal(unaffected.state.writes.length, 1);
    // --unsigned is not an option any more
    const old = await go(['--copy-id', SOURCE, '--mode', 'draft', '--unsigned'], fresh());
    assert.equal(old.r.code, 2);
    assert.match(old.r.err, /unknown option --unsigned/);
});

test('the platform refuses the create: FAILED with its own words (a shop id it repeats is masked), ONE write, no id to read back, exit 1', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'refuse' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 标题含违禁词 <digits>/);
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().create.created, null);
    assert.deepEqual(state.created, []);
    noSecrets(r);
});

test('the answer is lost after the platform created the product: INDETERMINATE, no id to read back, exit 1 — and it is never re-sent', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'lost' }));
    assert.equal(state.created.length, 1, 'the fake platform did create it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().create.created, null, 'no id came back, so none is claimed');
    assert.match(r.json().create.afterSubmit.read, /^no product id came back, so there is nothing to read: look for the product in the platform before creating it again$/);
    assert.deepEqual(r.json().restore, []);
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(paths(p).at(-1), WRITE, 'nothing was read after it: there is nothing to read by');
    const unapplied = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'lost-unapplied' }));
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.equal(unapplied.r.code, 1);
});

test('an empty 200 is not an answer: INDETERMINATE (exit 1), and the create is not repeated', async () => {
    const { r, p } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'empty' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
});

test('the platform says success but names no product, names product 0, names nonsense or a number too large to be exact: INDETERMINATE — no success is claimed, nothing is re-sent', async () => {
    for (const [mode, pattern] of [
        ['no-id', /named no product \(data.product_id is missing or 0\)/], ['zero-id', /named no product/], ['bad-id', /product_id is not an id \(digits\)/],
        ['huge-id', /the new product id as a number too large to be read exactly/],
    ]) {
        const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode }));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'INDETERMINATE', mode);
        assert.match(item(r).detail, pattern, mode);
        assert.equal(r.json().create.created, null, mode);
        assert.equal(paths(p).filter((x) => x === WRITE).length, 1, mode);
        assert.equal(state.created.length, 1, `${mode}: the fake did create it, and the run does not claim otherwise`);
    }
});

test('an answer that names the product that was COPIED is not a new product: INDETERMINATE, never reported as created (its id would be aimed at by the way back), not read back as if it were one', async () => {
    // the platform answers success with the id of the product it was asked to copy (it edited the source in place, or echoed the id), and that product now holds the requested title
    const state = fresh({ mode: 'other-id' }); // the fake answers with SOURCE_B whatever it created
    state.sources.set(SOURCE_B, sourceValues({ title: NEW_TITLE, freight_id: '7000002' }));
    const { r, p } = await go(['--copy-id', SOURCE_B, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--execute'], state);
    const res = r.json();
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'INDETERMINATE', 'a read of the copied product that shows the requested title must not turn this into a success');
    // (the base masks every run of six or more digits in a target's detail: the id itself is in create.afterSubmit.read)
    assert.match(item(r).detail, /the platform answered with the id of the product that was copied \(<digits>\), not a new one/);
    assert.match(item(r).detail, /nothing shows that a new product exists/);
    assert.notEqual(res.overall, 'SUCCESS');
    assert.equal(res.create.created, null, 'the copied product is never the created one: `create.created.productId` is what a clean-up is aimed at');
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA, WRITE], 'no read-back: the copied product\'s form would show the requested values and read as the success it is not');
    assert.equal(res.platformWrites, 1, 'sent once, never re-sent');
    assert.match(res.create.afterSubmit.read, new RegExp(`the answer named the product that was copied \\(${SOURCE_B}\\), not a new one`));
    assert.match(res.create.afterSubmit.read, new RegExp(`fxg product-schema --product-id ${SOURCE_B}`));
    assert.match(res.create.afterSubmit.read, /look in the platform for a new product before creating again/);
    assert.deepEqual(res.create.readBack, { confirmed: null, named: null, reason: null, weak: null }, 'nothing was read back');
    // the same answer for a copy of ANOTHER product is an ordinary answer: the read-back runs and judges it on the values
    const other = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--execute'], fresh({ mode: 'other-id' }));
    assert.doesNotMatch(item(other.r).detail, /that was copied/);
    assert.equal(paths(other.p).at(-1), SCHEMA, 'the product the answer names is read back');
    // a category source has no source product: nothing to compare the answered id with
    const category = await go(['--category-id', CATEGORY, '--mode', 'draft', '--set', 'title="测试新标题：一二三四五六七八九十十一"', '--set', 'freight_id="7000002"', '--set', 'sku_detail=[{"price":"1.00","stock":1}]', '--set', 'pic=[{"url":"tos-cn-i-test/pic-a"}]', '--execute'], fresh({ mode: 'other-id' }));
    assert.doesNotMatch(item(category.r).detail, /that was copied/);
});

test('the answer of a real copy names the new product, not the source: the created id differs from the copied one, and is what the read-back and the way back are given', async () => {
    const { r, p } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute']);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.notEqual(res.create.created.productId, SOURCE);
    assert.equal(res.create.created.productId, createdId(1));
    assert.equal(paths(p).at(-1), SCHEMA, 'read back');
    assert.match(res.create.afterSubmit.read, /^fxg product-status --product-id /);
});

test('the platform names a product but it cannot be read back (accepted, never stored): ACCEPTED_UNVERIFIED with the read\'s own failure, exit 1', async () => {
    const { r, p } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'ignored' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /^accepted by the platform; not yet re-read — verification read failed: \[PLATFORM_ERROR\].*code 50001 — 商品不存在/, 'no other target of a batch failed: this is one target');
    assert.equal(r.json().create.created.productId, createdId(1), 'the id the platform gave is reported as the platform\'s word');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(paths(p).at(-1), SCHEMA);
});

test('the stored product differs from what was asked: ACCEPTED_UNVERIFIED naming the field, requested and read — never a success', async () => {
    const title = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--execute'], fresh({ mode: 'title-changed' }));
    assert.equal(title.r.code, 1);
    assert.equal(item(title.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(title.r).detail, /other field\(s\) this request also set read differently — title: requested "测试新标题：一二三四五六七八九十十一", read "测试新标题：一二三四五六七八九十十一（平台改写）"/);
    assert.equal(title.r.json().overall, 'UNCERTAIN');
    const price = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'sku_detail[0].price="12.34"', '--execute'], fresh({ mode: 'price-changed' }));
    assert.match(item(price.r).detail, /sku_detail\[0\]\.price: requested "12\.34", read 1\b/);
    // a value the platform stores as another type is a difference too (text "7000009" is not number 7000009)
    const asText = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'freight_id=7000009', '--execute'], fresh({ mode: 'numbers-as-text' }));
    assert.equal(item(asText.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(asText.r).detail, /freight_id: requested 7000009, read "7000009"/);
});

test('the re-read must be THIS product\'s form: one that names another product, or none, does not verify anything', async () => {
    const other = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', `title="${NEW_TITLE}"`, '--execute'], fresh({ mode: 'other-product-readback' }));
    assert.equal(other.r.code, 1);
    assert.equal(item(other.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(other.r).detail, /the re-read does not confirm it is this product's form/);
    const noEcho = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ noEcho: true }));
    assert.equal(item(noEcho.r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('how the re-read names the created product is reported: both the answer\'s context and the form\'s node, the node alone, or the context alone — which is weak evidence and says so, while the verdict stands on the compared values', async () => {
    const both = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute']);
    assert.equal(both.r.code, 0, both.r.err);
    assert.deepEqual(both.r.json().create.readBack, { confirmed: true, named: 'both', reason: null, weak: false });
    assert.doesNotMatch(both.r.err, /only through the answer's own context/);
    const node = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ noContextEcho: true }));
    assert.equal(item(node.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(node.r.json().create.readBack, { confirmed: true, named: 'node', reason: null, weak: false });
    const context = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ noProductNode: true }));
    assert.equal(context.r.code, 0, context.r.err);
    assert.equal(item(context.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(context.r.json().create.readBack, { confirmed: true, named: 'context', reason: null, weak: true });
    assert.match(context.r.err, /note: the re-read form names the created product only through the answer's own context \(the form's product_id node did not\)/);
    assert.match(context.r.err, /the platform may simply echo the context it was asked for/);
    const none = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ noEcho: true }));
    assert.equal(item(none.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(none.r.json().create.readBack, { confirmed: false, named: null, reason: 'the re-read form names no product', weak: false });
    assert.doesNotMatch(none.r.err, /only through the answer's own context/);
    // before anything was read back there is nothing to report
    const preview = await go(['--copy-id', SOURCE, '--mode', 'draft']);
    assert.deepEqual(preview.r.json().create.readBack, { confirmed: null, named: null, reason: null, weak: null });
});

test('the agreement file is the written statement of the create — --agreement, and --spec as the same option under its earlier name: source, mode, values, note; the read-back checks its values', async () => {
    const agreement = { source: { copy: SOURCE }, mode: 'draft', set: { title: NEW_TITLE, 'sku_detail[0].price': '12.34' }, note: '测试用' };
    const a = await go(['--agreement', tmpFile('a.json', agreement), '--execute']);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.state.sources.get(createdId(1)).title, NEW_TITLE);
    assert.equal(a.state.sources.get(createdId(1)).sku_detail[0].price, '12.34');
    assert.equal(a.r.json().create.note, '测试用');
    assert.deepEqual(a.r.json().create.set.map((x) => x.path), ['title', 'sku_detail[0].price']);
    const b = await go(['--spec', tmpFile('b.json', agreement), '--execute']);
    assert.equal(b.r.code, 0, b.r.err);
    assert.deepEqual(b.state.writes[0].body.schema.model.title, { value: NEW_TITLE });
    // the agreement and flags add up: values from both count, the mode and the source come from one place only
    const c = await go(['--agreement', tmpFile('c.json', { source: { copy: SOURCE }, mode: 'draft', set: { title: NEW_TITLE } }), '--set', 'freight_id="7000009"', '--execute']);
    assert.equal(c.r.code, 0, c.r.err);
    assert.deepEqual(c.r.json().create.set.map((x) => x.path), ['title', 'freight_id']);
    assert.equal(c.state.sources.get(createdId(1)).freight_id, '7000009');
    // a value the agreement sets that the platform stores differently is not verified
    const moved = await go(['--agreement', tmpFile('d.json', agreement), '--execute'], fresh({ mode: 'title-changed' }));
    assert.equal(item(moved.r).outcome, 'ACCEPTED_UNVERIFIED');
    // a mistake in the file is a usage error before anything is made
    for (const [content, pattern] of [
        ['{"source":{"copy":"' + SOURCE + '"},"mode":"draft","set":{"a":1,"a":2}}', /names the same key twice \(set\.a\)/],
        [{ source: { copy: SOURCE }, mode: 'draft', set: { a: { x: 1 } }, extra: 1 }, /unknown key\(s\): extra/],
    ]) {
        const bad = await go(['--agreement', tmpFile('bad.json', content)]);
        assert.equal(bad.r.code, 2);
        assert.match(bad.r.err, pattern);
        assert.equal(bad.p.made, 0);
    }
});

test('setting null where the served form holds no value at all is warned about (absent is not null), and a re-read that shows no value does not verify it', async () => {
    const noted = () => fresh({ model: (values) => ({ ...formModel(values), extra_note: { label: '备注' } }) });
    const preview = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'extra_note=null'], noted());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.match(preview.r.json().create.warnings.join('\n'), /extra_note: the served form holds no value there \(absent is not null\), so setting null sends a value the page would not send/);
    assert.match(preview.r.err, /extra_note: the served form holds no value there/);
    // a value where there was none is not that warning; null where the form holds a value is not either
    const value = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'extra_note="测试备注"'], noted());
    assert.doesNotMatch(value.r.json().create.warnings.join('\n'), /absent is not null/);
    const known = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'brand_id=null'], noted());
    assert.doesNotMatch(known.r.json().create.warnings.join('\n'), /absent is not null/, 'brand_id holds null in the served form');
    // deeper: a member the row does not have
    const member = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'sku_detail[0].note=null'], noted());
    assert.match(member.r.json().create.warnings.join('\n'), /sku_detail\[0\]\.note: the served form holds no value there/);
    // the run: the platform stores no value, so what was asked (null) is not what the re-read shows (none): not a success
    const run = await go(['--copy-id', SOURCE, '--mode', 'draft', '--set', 'extra_note=null', '--execute'], noted());
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(run.r).detail, /extra_note: requested null, read \(none\)/);
});

test('the product\'s category is checked when the form has one: a category source must come back in the requested category', async () => {
    const spec = tmpFile('spec.json', { set: { title: NEW_TITLE, pic: [{ url: 'tos-cn-i-test/x' }], sku_detail: [{ id: 'sku-n', sku_id: 'sku-n', price: '5.00', stock: 3, spec_detail_ids: ['1'] }], freight_id: '7000009' } });
    const ok = await go(['--category-id', CATEGORY, '--mode', 'draft', '--spec', spec, '--execute']);
    assert.equal(ok.r.code, 0, ok.r.err);
    assert.equal(item(ok.r).outcome, 'VERIFIED_SUCCESS');
    // the platform files it elsewhere: the read-back says so
    const elsewhere = fresh({ model: (values, context) => formModel(context.product_id === undefined ? values : { ...values, goods_category: { ...values.goods_category, third_cid: 29999, category_leaf_id: 29999 } }) });
    const moved = await go(['--category-id', CATEGORY, '--mode', 'draft', '--spec', spec, '--execute'], elsewhere);
    assert.equal(item(moved.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(moved.r).detail, /goods_category\.category_leaf_id: requested 77001, read 29999/);
    // a category the platform does not know is its own refusal, in its words (the form is asked for before anything else)
    const unknown = await go(['--category-id', '77099', '--mode', 'draft', '--execute']);
    assert.equal(unknown.r.code, 1);
    assert.match(unknown.r.err, /\[PLATFORM_ERROR\].*category 77099.*code 50002 — 类目不存在或不是叶子类目/);
    assert.deepEqual(unknown.state.writes, []);
    const gone = await go(['--copy-id', '3770997709977099999', '--mode', 'draft', '--execute']);
    assert.equal(gone.r.code, 1);
    assert.match(gone.r.err, /code 50001 — 商品不存在/);
});

test('a wall in the create\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const { r, p } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'wall' }));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(p).at(-1), WRITE, 'nothing was read after the wall');
});

test('a verification challenge (code 400012 with need_verify) is a wall too: exit 76, the request is not repeated with the id, the run stops', async () => {
    const { r, p, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'verify' }));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(state.writes.length, 1, 'never sent again with verify_uuid');
    assert.equal(JSON.stringify(state.writes[0].body).includes('verify_uuid'), false);
    assert.equal(paths(p).at(-1), WRITE);
    assert.doesNotMatch(r.out + r.err, /verify-uuid-made-up/, 'the challenge id is not shown');
});

test('a login that is gone in the create\'s answer: INDETERMINATE, exit 77; a server error is INDETERMINATE too (it may have been processed)', async () => {
    const login = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'login' }));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'INDETERMINATE');
    assert.equal(login.r.json().stop.kind, 'login');
    const server = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'server-error' }));
    assert.equal(server.r.code, 1);
    assert.equal(item(server.r).outcome, 'INDETERMINATE');
    assert.match(item(server.r).detail, /HTTP 500 with code 50000.*may have been processed/);
});

test('the anti-forgery token step stops the create: it was NOT sent (FAILED, notSent, no write counted), at a login page (77), at a wall (76), or before it started', async () => {
    const login = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'token-login' }));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    assert.deepEqual(login.state.created, []);
    const wall = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'token-wall' }));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
    const before = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ mode: 'not-started' }));
    assert.equal(before.r.code, 1);
    assert.equal(item(before.r).outcome, 'FAILED');
    assert.equal(item(before.r).notSent, true);
    assert.equal(before.r.json().platformWrites, 0);
});

test('the platform\'s own text on a node and the page\'s own pre-submit steps are warnings; the create still goes out', async () => {
    const state = fresh({
        model: (values) => ({
            ...formModel(values),
            title: { ...formModel(values).title, error: ['标题与类目不符'] },
            detail_prettify_uri: { label: '详情装修', value: 'tos-cn-i-test/prettify-a' },
            decorate: { value: { module_visible: true, instance_map: { a: 1 }, instance_map_snapshot: { a: 2 } } },
            height_weight_chart: { value: { height_intervals: ['160-170'], weight_intervals: ['50-60'], content: {} } },
            size_chart_form: { value: { is_open: true, title: 't' } },
        }),
    });
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const w = r.json().create.warnings.join('\n');
    assert.match(w, /node "title" carries the platform's own error text: "标题与类目不符"/);
    assert.match(w, /the page would first generate the detail decoration \(POST \/product\/prettify\/formatPrettifyForProduct or clear it\)/);
    assert.match(w, /the page normalises height_weight_chart before it submits/);
    assert.match(w, /the page saves the size chart as a template/);
    assert.equal(state.writes.length, 1);
    // with the decoration in step (snapshot equals the map, uri and description present) the decoration warning is gone
    const inStep = fresh({ model: (values) => ({ ...formModel(values), detail_prettify_uri: { value: 'tos-cn-i-test/p' }, decorate: { value: { instance_map: { a: 1 }, instance_map_snapshot: { a: 1 } } } }) });
    assert.doesNotMatch((await go(['--copy-id', SOURCE, '--mode', 'draft'], inStep)).r.json().create.warnings.join('\n'), /decoration/);
});

test('usage errors come before anything is opened or sent: what to create, the mode, the spec, the values, the transport', async () => {
    const good = tmpFile('good.json', { source: { copy: SOURCE }, mode: 'draft' });
    const cases = [
        [[], /give what to create: --copy-id/],
        [['--mode', 'draft'], /give what to create/],
        [['--copy-id', SOURCE], /give --mode draft or --mode publish .*there is no default/],
        [['--copy-id', SOURCE, '--mode', 'Draft'], /--mode must be "draft" or "publish"/],
        [['--copy-id', SOURCE, '--mode', 'constructor'], /--mode must be "draft" or "publish"/],
        [['--copy-id', SOURCE, '--category-id', CATEGORY, '--mode', 'draft'], /give --copy-id or --category-id, not both/],
        [['--copy-id', '007', '--mode', 'draft'], /--copy-id must be an id/],
        [['--category-id', 'abc', '--mode', 'draft'], /--category-id must be an id/],
        [['--spec', good, '--copy-id', SOURCE], /the source is given twice/],
        [['--spec', good, '--mode', 'draft'], /the mode is given twice/],
        [['--spec', '/nonexistent/spec.json'], /cannot read --spec \/nonexistent/],
        [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement \/nonexistent/],
        [['--agreement', good, '--spec', good], /give --agreement or --spec, not both/],
        [['--agreement', good, '--agreement', good], /--agreement is given 2 times; give it once/],
        [['--spec', good, '--spec', good], /--spec is given 2 times; give it once/],
        [['--agreement', good, '--copy-id', SOURCE], /the source is given twice/],
        [['--agreement', good, '--mode', 'draft'], /the mode is given twice/],
        [['--spec', tmpFile('bad.json', '{"mode":"draft","mode":"publish"}')], /names the same key twice \(mode\)/],
        [['--spec', tmpFile('bad2.json', { colour: 1 })], /unknown key\(s\): colour/],
        [['--spec', tmpFile('edit-source.json', { source: { product: SOURCE }, mode: 'draft' })], /exactly one key: "copy" or "category"/],
        [['--spec', tmpFile('edit-from.json', { source: { copy: SOURCE }, mode: 'draft', set: { a: 1 }, from: { a: 1 } })], /unknown key\(s\): from/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', 'title'], /--set needs <path>=<JSON value>/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', 'title=测试'], /not valid JSON/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--set', 'a=2'], /write the same place/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', 'a=1', '--set', 'a.b=2'], /write the same place/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', '__proto__=1'], /reserved/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', 'a=12345678901234567890'], /too large to be read exactly/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--transport', 'http'], /--transport http is not available for this write command/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--set', 'a={"k":1,"k":2}'], /--set a: the value names the same key twice \(k\)/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--unsigned'], /unknown option --unsigned/],
        [['--copy-id', SOURCE, '--copy-id', SOURCE, '--mode', 'draft'], /--copy-id is given 2 times; give it once/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--mode', 'publish'], /--mode is given 2 times; give it once/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra=maybe'], /--with-request-extra takes no value or true\/false/],
        [['--copy-id', SOURCE, '--mode', 'draft', '--execute=maybe'], /--execute takes no value or true\/false/],
    ];
    for (const [argv, pattern] of cases) {
        const { r, p } = await go([...argv], fresh());
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(p.requests, [], argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
});

test('--out: the result of a real write is the one thing that says what happened — an unwritable path is refused before anything is read or made, a writable one gets the whole result', async () => {
    for (const out of ['/nonexistent-dir-for-the-result/x/result.json', os.tmpdir()]) {
        const { r, p } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute', '--out', out]);
        assert.equal(r.code, 2, out);
        assert.match(r.err, /--out .*(its directory does not exist|is a directory)/, out);
        assert.deepEqual(p.requests, [], out);
        assert.equal(p.made, 0, out);
    }
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-create-out-')), 'result.json');
    const { r, state } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute', '--out', file]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '', 'the result went to the file');
    assert.match(r.err, /wrote .*result\.json/);
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(written.create.created.productId, createdId(1));
    assert.equal(state.created.length, 1);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), new RegExp(`${SHOP}|session-token-made-up`), 'the file holds no shop id and no session value either');
});

test('DY_TRANSPORT never turns a write into an HTTP write: the page transport is used whatever the shell exports; --transport page is the default this command was written for', async () => {
    const { r, p } = await go(['--copy-id', SOURCE, '--mode', 'draft'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(p.made, 1);
    assert.equal(r.json().transport.kind, 'page');
    const page = await go(['--copy-id', SOURCE, '--mode', 'draft', '--transport', 'page']);
    assert.equal(page.r.code, 0);
    // over HTTP, with an injected fetch: refused before a single request
    const fetch = fakeFetch(() => ({ code: 999 }));
    const h = await httpRun(['fxg', 'product-create', '--copy-id', SOURCE, '--mode', 'draft', '--execute', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 2);
    assert.match(h.err, /--transport http is not available for this write command/);
    assert.equal(fetch.calls.length, 0);
});

test('the request is read from the flags and the agreement together: pure, strict, and the mode\'s number is the page\'s check_status', () => {
    const agreement = tmpFile('s.json', { source: { category: CATEGORY }, set: { title: 'x' }, note: 'n' });
    const req = readRequest({ agreement: [agreement], mode: ['publish'], set: ['freight_id="7000002"'] });
    assert.deepEqual(req.source, { kind: 'category', id: CATEGORY });
    assert.equal(req.mode, 'publish');
    assert.deepEqual(req.sets.map((s) => s.path), ['title', 'freight_id']);
    assert.equal(req.note, 'n');
    assert.equal(req.withRequestExtra, false, 'the page\'s request_extra is off unless asked for');
    assert.equal(readRequest({ 'copy-id': SOURCE, mode: 'draft', 'with-request-extra': true }).withRequestExtra, true);
    assert.equal(readRequest({ 'copy-id': SOURCE, mode: 'draft', 'with-request-extra': false }).withRequestExtra, false);
    // --spec is the same option under its earlier name; plain (already reduced) values work as well as lists
    assert.deepEqual(readRequest({ spec: [agreement], mode: 'draft' }).sets.map((s) => s.path), ['title']);
    assert.deepEqual(readRequest({ 'category-id': CATEGORY, mode: 'draft' }).source, { kind: 'category', id: CATEGORY });
    assert.equal(readRequest({ 'copy-id': [SOURCE], mode: ['draft'] }).source.id, SOURCE);
    assert.equal(CHECK_STATUS.draft, 1);
    assert.equal(CHECK_STATUS.publish, 2);
});

test('buildCreate is pure: the same schema and request give the same body, and it never changes the platform\'s answer', () => {
    const schema = parseSchema(schemaBody(), 'form');
    const before = JSON.stringify([...schema.nodes]);
    const req = { source: { kind: 'copy', id: SOURCE }, mode: 'draft', sets: [{ path: 'title', segments: ['title'], value: NEW_TITLE }], note: null, withRequestExtra: false };
    const a = buildCreate({ schema, req, shopId: SHOP });
    const b = buildCreate({ schema, req, shopId: SHOP });
    assert.deepEqual(a.body, b.body);
    assert.equal(a.body.schema.model.title.value, NEW_TITLE);
    assert.equal(JSON.stringify([...schema.nodes]), before);
    assert.deepEqual(a.changed, ['title']);
    assert.deepEqual([...initialValues(schema)].find(([id]) => id === 'title')[1], sourceValues().title, 'a fresh start value: the values of one build are not shared with the next');
    const blocked = buildCreate({ schema, req: { ...req, sets: [{ path: 'nope', segments: ['nope'], value: 1 }] }, shopId: SHOP });
    assert.match(blocked.blockers[0], /no node "nope"/);
    assert.notEqual(blocked.body, null, 'the body is still built; the plan is what is blocked');
    // the shop id only matters for the page's request_extra: without it a shop id that is not digits changes nothing, with it nothing can be built
    assert.deepEqual(buildCreate({ schema, req, shopId: 'not-digits' }).body, a.body);
    const noShop = buildCreate({ schema, req: { ...req, withRequestExtra: true }, shopId: 'not-digits' });
    assert.match(noShop.blockers[0], /request_extra cannot be made: the shop id is missing or is not a string of digits/);
    assert.equal(noShop.body, null);
    const signed = buildCreate({ schema, req: { ...req, withRequestExtra: true }, shopId: SHOP });
    assert.deepEqual(signed.body.request_extra, { [SIGN_KEY]: signature(3) });
    assert.deepEqual(signed.blockers, []);
});

test('the differences from the page\'s request name the TYPE of appid in the body as a reading, with its evidence — in a preview and in a run', async () => {
    for (const argv of [['--copy-id', SOURCE, '--mode', 'draft'], ['--category-id', CATEGORY, '--mode', 'draft'], ['--copy-id', SOURCE, '--mode', 'publish', '--execute']]) {
        const { r } = await go(argv);
        const { differences } = r.json().create;
        const found = differences.filter((d) => /appid/.test(d));
        assert.equal(found.length, 1, `${argv.join(' ')}: said once\n${differences.join('\n')}`);
        assert.match(found[0], /is a reading, not a citation/);
        assert.match(found[0], /this body carries the number 1 and the query the text "1"/);
        assert.match(found[0], /\/stock\/manage\/list/);
        assert.match(found[0], /evidence request E2/);
        assert.strictEqual(r.json().create.requestBody.appid, 1, 'what is built is what the difference says');
    }
});

test('the mapping of --mode to the page\'s two buttons is said to be an inference (the function and event names, no capture of the click): in the help and in every result', async () => {
    assert.match(productCreate.help, /draft = the page's saveGoods \(check_status 1, 保存草稿\); publish = its publishGoods \(check_status 2, 发布商品/);
    assert.match(productCreate.help, /That these are what\s+the two buttons do is inferred from the function and event names: no capture shows the click/);
    for (const argv of [['--copy-id', SOURCE, '--mode', 'draft'], ['--category-id', CATEGORY, '--mode', 'publish']]) {
        const { r } = await go(argv);
        assert.match(r.json().gradeB, /which button sends which check_status \(保存草稿 = 1, 发布商品 = 2\) is an inference from function and event names, not from a capture of the click/, argv.join(' '));
    }
});

test('a served value equal to the shop id as a NUMBER is hidden in create.requestBody as well, as the text form of it is — nothing else is changed', async () => {
    // a shop id a JSON number can carry (the suite\'s SHOP is above 2^53)
    const shop = '123456789';
    const state = fresh({ shop, model: (values) => ({ ...formModel(values), shop_ref: { label: 'x', value: 123456789 }, shop_txt: { label: 'y', value: 'shop-123456789-x' }, other_ref: { label: 'z', value: 123456790 } }) });
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'draft', '--with-request-extra'], state);
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.out + r.err, /123456789/, 'the shop id is nowhere on the terminal');
    const { schema } = r.json().create.requestBody;
    assert.equal(schema.model.shop_ref.value, '<shop id>');
    assert.equal(schema.model.shop_txt.value, 'shop-<shop id>-x');
    assert.equal(schema.model.other_ref.value, 123456790, 'another number is shown as it is sent');
    assert.match(productCreate.help, /\(the shop id,\s+wherever it stands — in the page's publish id or another text, in a key, or as a number of its own —, the signature and the session values are hidden; nothing else is changed\)/, 'the help says what the printed body hides');
});

test('the help: first line as `dy` lists it, what the write is, the flags, the way back, what is not covered and not verified', () => {
    const [first] = productCreate.help.split('\n');
    assert.match(first, /^dy fxg product-create — .* \(WRITE: a preview unless --execute\)$/);
    for (const flag of ['--copy-id', '--category-id', '--mode draft|publish', '--agreement', '--spec', '--set', '--with-request-extra', '--execute']) assert.ok(productCreate.help.includes(flag), flag);
    assert.match(productCreate.help, /sends the create ONCE \(never retried\)/);
    assert.match(productCreate.help, /product-draft-delete/);
    assert.match(productCreate.help, /Not covered: the platform's action rules are listed but not run/);
    assert.match(productCreate.help, /Not verified: every request and answer on the wire/);
    assert.match(productCreate.help, /Only ONE product per run/);
    assert.match(productCreate.help, /create\.requestBody/);
    assert.match(productCreate.help, /OFF by\s+default/);
    for (const key of ['transport', 'expect-shop-id', 'execute', 'no-open', 'out', 'copy-id', 'category-id', 'mode', 'agreement', 'spec', 'set', 'with-request-extra']) assert.ok(key in productCreate.options, key);
    assert.equal('unsigned' in productCreate.options, false);
});

test('a second run is a second product: nothing is remembered between runs, and each run has its own publish id', async () => {
    const state = fresh();
    const a = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], state);
    const b = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], state);
    assert.equal(a.r.code, 0);
    assert.equal(b.r.code, 0);
    assert.equal(state.created.length, 2);
    assert.deepEqual(state.created.map((c) => c.id), [createdId(1), createdId(2)]);
    assert.equal(b.r.json().create.created.productId, createdId(2));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive.

test('at most 200 values in one create (the agreement and the flags together); a form that already carries a product id is a form the page would EDIT, so nothing is created from it', async () => {
    const sets = (n) => Array.from({ length: n }, (_, i) => `n${i}=${i}`);
    assert.equal(readRequest({ 'copy-id': SOURCE, mode: 'draft', set: sets(200) }).sets.length, 200);
    assert.throws(() => readRequest({ 'copy-id': SOURCE, mode: 'draft', set: sets(201) }), (err) => err.exitCode === 2 && /201 values to set; at most 200/.test(err.message));
    const half = tmpFile('half.json', { set: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`a${i}`, i])) });
    assert.equal(readRequest({ 'copy-id': SOURCE, mode: 'draft', agreement: [half], set: sets(100) }).sets.length, 200);
    assert.throws(() => readRequest({ 'copy-id': SOURCE, mode: 'draft', agreement: [half], set: sets(101) }), /201 values to set/);
    const edit = fresh({ model: (values) => ({ ...formModel(values), product_id: { label: '商品ID', value: SOURCE_B } }) });
    const preview = await go(['--copy-id', SOURCE, '--mode', 'draft'], edit);
    assert.equal(item(preview.r).blocked, true);
    assert.match(item(preview.r).detail, /the form served for this source already carries a product id \(node "product_id"\): the page sends such a form to editWithSchema, i\.e\. it would EDIT that product, not create one; this command creates, so nothing is sent/);
    const run = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], edit);
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).notSent, true);
    assert.deepEqual(run.state.writes, []);
    // an empty product_id node is what a create form has
    const empty = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ model: (values) => ({ ...formModel(values), product_id: { label: '商品ID', value: '' } }) }));
    assert.equal(empty.r.code, 0, empty.r.err);
});

test('the category is compared in the way that fits the source: a category route is held to the category asked for even when the form shows none; a copy is held to its own — and says so when the form carries none', async () => {
    const noCategory = (values) => { const m = formModel(values); delete m.goods_category; return m; };
    const fill = tmpFile('fill.json', { set: { title: NEW_TITLE, pic: [{ url: 'tos-cn-i-test/x' }], sku_detail: [{ id: 'sku-n', sku_id: 'sku-n', price: '5.00', stock: 3, spec_detail_ids: ['1'] }], freight_id: '7000009' } });
    // a category route whose forms carry no category node: what was asked for cannot be read back, so it is not confirmed
    const cat = await go(['--category-id', CATEGORY, '--mode', 'draft', '--agreement', fill, '--execute'], fresh({ model: noCategory }));
    assert.equal(cat.r.code, 1);
    assert.equal(item(cat.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(cat.r).detail, /goods_category\.category_leaf_id: requested 77001, read \(none\)/);
    assert.equal(cat.r.json().create.compared.category, CATEGORY);
    assert.equal(cat.r.json().create.compared.categoryCompared, true);
    assert.match(cat.r.json().create.categoryRoute, /^grade B, with readings — the request is the category picker's own call for a NORMAL goods type \(38941\.e24786c5\.js raw offset 21694\)/);
    assert.match(cat.r.json().create.categoryRoute, /operation_type: "select_normal,normal"/);
    assert.match(cat.r.json().create.warnings.join('\n'), /--category-id: grade B, with readings — the request is the category picker's own call/);
    assert.match(cat.r.json().gradeB, /the category route is the category picker's call for a normal goods type, with readings: see create\.categoryRoute/);
    assert.doesNotMatch(cat.r.json().create.categoryRoute, /reconstruction/);
    // a copy whose form carries no category node: nothing to say it should be in, and the run says the category was not compared
    for (const [label, model] of [
        ['no node', noCategory],
        ['a node without a value', (values) => ({ ...formModel(values), goods_category: { label: '商品类目', required: false, disabled: true } })],
        ['a value that is not an object', (values) => ({ ...formModel(values), goods_category: { label: '商品类目', required: false, disabled: true, value: [] } })],
        ['an object with no leaf id', (values) => ({ ...formModel(values), goods_category: { label: '商品类目', required: false, disabled: true, value: { first_cid: 10 } } })],
        ['an object whose leaf id is null', (values) => ({ ...formModel(values), goods_category: { label: '商品类目', required: false, disabled: true, value: { category_leaf_id: null } } })],
    ]) {
        const copy = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute'], fresh({ model }));
        assert.equal(copy.r.code, 0, `${label}: ${copy.r.err}`);
        assert.equal(copy.r.json().create.compared.category, null, label);
        assert.equal(copy.r.json().create.compared.categoryCompared, false, label);
        assert.match(copy.r.json().create.warnings.join('\n'), /the category was NOT compared: the copy form carries no goods_category\.category_leaf_id/, label);
        assert.equal(copy.r.json().create.categoryRoute, null, label);
        assert.match(copy.r.json().gradeB, /^the requests are derived from the page's own code; none has been compared with one captured on the wire; which button sends which check_status/, label);
        assert.doesNotMatch(copy.r.json().gradeB, /category picker|category route/, `${label}: a copy is not the category route`);
    }
    // a copy whose form carries a category compares it — and does not warn
    const ok = await go(['--copy-id', SOURCE, '--mode', 'draft', '--execute']);
    assert.equal(ok.r.json().create.compared.category, String(sourceValues().goods_category.category_leaf_id));
    assert.equal(ok.r.json().create.compared.categoryCompared, true);
    assert.doesNotMatch(ok.r.json().create.warnings.join('\n'), /the category was NOT compared/);
    assert.doesNotMatch(ok.r.json().create.warnings.join('\n'), /category picker/, 'a copy is not the category route');
});

test('a long list of warnings is cut at ten on stderr (the rest is in the result); more than five blockers are cut at five in the preview detail', async () => {
    const noisy = fresh({ model: (values) => ({ ...formModel(values), ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`n${i}`, { label: `节点${i}`, value: 'x', error: `平台说${i}` }])) }) });
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'draft'], noisy);
    assert.equal(r.code, 0, r.err);
    const lines = r.err.split('\n').filter((l) => l.startsWith('warning:'));
    const all = r.json().create.warnings;
    assert.equal(all.length, 14 + 3, 'fourteen platform texts, two action notes and the note about request_extra');
    assert.equal(lines.length, 11);
    assert.equal(lines[10], `warning: … ${all.length - 10} more in the result (create.warnings)`);
    const ten = fresh({ model: (values) => ({ ...formModel(values), ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`n${i}`, { label: `节点${i}`, value: 'x', error: `平台说${i}` }])) }) });
    const exactly = await go(['--copy-id', SOURCE, '--mode', 'draft'], ten);
    assert.equal(exactly.r.json().create.warnings.length, 8 + 3);
    assert.equal(exactly.r.err.split('\n').filter((l) => /^warning: … \d+ more/.test(l)).length, 1);
    const nine = fresh({ model: (values) => ({ ...formModel(values), ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`n${i}`, { label: `节点${i}`, value: 'x', error: `平台说${i}` }])) }) });
    const at10 = await go(['--copy-id', SOURCE, '--mode', 'draft'], nine);
    assert.equal(at10.r.json().create.warnings.length, 10);
    assert.equal(at10.r.err.split('\n').filter((l) => /^warning: … \d+ more/.test(l)).length, 0, 'ten warnings are all shown');
    // blockers: a fresh category form with seven required nodes empty
    const many = fresh({ model: (values) => ({ ...formModel(values), ...Object.fromEntries(Array.from({ length: 3 }, (_, i) => [`m${i}`, { label: `必填${i}`, required: true, value: null }])) }) });
    const blank = await go(['--category-id', CATEGORY, '--mode', 'draft'], many);
    assert.equal(blank.r.json().create.blockers.length, 7);
    assert.match(item(blank.r).detail, /^blocked \(.*; … 2 more\); nothing would be sent for it$/);
    assert.equal(item(blank.r).detail.match(/^blocked \((.*)\); nothing would be sent for it$/)[1].split('; ').length, 6, 'five blockers and the count');
    const five = fresh({ model: (values) => ({ ...formModel(values), m0: { label: '必填', required: true, value: null } }) });
    const exact = await go(['--category-id', CATEGORY, '--mode', 'draft'], five);
    assert.equal(exact.r.json().create.blockers.length, 5);
    assert.doesNotMatch(item(exact.r).detail, /more\)/, 'five blockers are all named');
});

test('the after-submit hint names the read by the id, says what each mode is in the page\'s own words, names only the check_status numbers the page names, and claims nothing about the platform\'s doing', () => {
    const publish = afterSubmitHint('publish', '3000000000000000501');
    assert.equal(publish.read, 'fxg product-status --product-id 3000000000000000501');
    assert.match(publish.note, /^--mode publish is the page's 发布商品 \(a submission for review; check_status 2 is 商品审核中 in the page's enum\); what the platform does with it after the submit has not been seen on the wire, and this tool neither reads the review state nor waits for it/);
    assert.match(afterSubmitHint('draft', '3000000000000000501').note, /^--mode draft is the page's 保存草稿 \(a draft, not a submission\)/);
    assert.deepEqual(Object.keys(CHECK_STATUS_NAMES), ['1', '2', '3', '4', '5', '6']);
    assert.equal(Object.hasOwn(CHECK_STATUS_NAMES, 7), false, 'the captured stock rows read 7: this file has no evidence to name it');
    assert.equal(Object.isFrozen(CHECK_STATUS_NAMES), true);
    assert.match(afterSubmitHint('publish', null).read, /^no product id came back/);
    assert.equal(afterSubmitHint('publish', null).checkStatusNames, CHECK_STATUS_NAMES);
    // an answer that named the product that was copied: there is no new id to read, and the source is named only as the one the answer named
    const sameAsSource = afterSubmitHint('draft', null, '3000000000000000001');
    assert.match(sameAsSource.read, /^the answer named the product that was copied \(3000000000000000001\), not a new one, so there is no new product id to read/);
    assert.doesNotMatch(sameAsSource.read, /^fxg product-status/);
    assert.equal(afterSubmitHint('draft', '3000000000000000501', null).read, 'fxg product-status --product-id 3000000000000000501');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The commands the texts point to. The way back of a published product is `fxg product-publish-cancel`, a command of the fx-shelf loop, and the create loop's help and wayBack name it: the two loops are
// registered together, or the shelf loop first. Right after the create loop is registered this suite says so if they are not (the second test below is skipped until product-create is registered).

/** The `fxg <name>` commands a text points the operator to: between backticks, as the help texts write them. */
const namedFxg = (text) => [...new Set([...String(text).matchAll(/`fxg ([a-z][a-z0-9-]*)[ `]/g)].map((m) => m[1]))].sort();
const LOOP_FILES = ['create-can-create-good', 'create-category-detail', 'create-category-search', 'create-draft-delete', 'create-edit-product', 'create-image-upload', 'product-create', 'product-create-schema'];

test('the texts of the loop point to other commands by `fxg <name>` between backticks: the names are found as the texts mean them, the way back of a published product among them', async () => {
    assert.deepEqual(namedFxg('use `fxg product-status --product-id 1` or `fxg categories`, and `fxg x`; not fxg nothing, not `fxg Y`, not `xfxg z`'), ['categories', 'product-status', 'x']);
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'publish']);
    assert.deepEqual(namedFxg(r.json().create.wayBack), ['product-delete', 'product-draft-delete', 'product-offline', 'product-publish-cancel', 'product-purge']);
    assert.deepEqual(namedFxg(productCreate.help), ['categories', 'product-draft-delete', 'product-image-upload', 'product-publish-cancel', 'product-schema']);
});

const createRegistered = Object.hasOwn(SITE_COMMANDS.fxg ?? {}, 'product-create');
test('once product-create is registered, every `fxg <name>` the texts of the loop point to is a registered command — product-publish-cancel belongs to the fx-shelf loop: register that loop first or together (skipped until product-create is registered)', { skip: !createRegistered }, async () => {
    const texts = [];
    for (const file of LOOP_FILES) texts.push([file, (await import(`../src/commands/fxg/${file}.mjs`)).help]);
    const { r } = await go(['--copy-id', SOURCE, '--mode', 'publish']);
    texts.push(['the wayBack of product-create', r.json().create.wayBack]);
    const missing = [];
    for (const [where, text] of texts) for (const name of namedFxg(text)) if (!Object.hasOwn(SITE_COMMANDS.fxg, name)) missing.push(`fxg ${name} (named in ${where})`);
    assert.deepEqual(missing, [], 'register these commands before, or together with, the create loop');
});

// The example agreement the docs ship (docs/examples/fxg-product-create-agreement.json — added with the registration): it must be an agreement this command's own reader accepts.
const EXAMPLE_CREATE = new URL('../docs/examples/fxg-product-create-agreement.json', import.meta.url);
test('the example agreement in docs/examples is one this command reads: a copy, draft mode, three values (skipped until the file is there)', { skip: !fs.existsSync(EXAMPLE_CREATE) }, () => {
    const req = readRequest({ agreement: [EXAMPLE_CREATE.pathname] });
    assert.deepEqual(req.source, { kind: 'copy', id: '3000000000000000001' });
    assert.equal(req.mode, 'draft');
    assert.deepEqual(req.sets.map((s) => s.path), ['title', 'sku_detail[0].price', 'sku_detail[0].stock']);
    assert.match(req.note, /product-image-upload/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productSchema from '../src/commands/fxg/product-create-schema.mjs';
import { contextFor, modelFor, nodeConfig } from '../src/commands/fxg/product-create-schema.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    ACTIONS, CATEGORY, GLOBAL, LOGIN_ANSWER, SOURCE, answered, blankValues, formModel, makePlatform, runCli, schemaBody, sourceValues,
} from './fxg-create-helpers.mjs';

// fxg product-schema: the publish form of a category, of a copy of a product, or of an existing product (read only). Run through the real
// dispatch by the io.commands hook (the command need not be registered), over a stand-in platform behind the real PageTransport. The platform's
// answers are the shapes the page's code shows (create-schema.mjs); every id, name and number is made up.

const COMMANDS = { fxg: { 'product-schema': productSchema } };
const PATH = '/product/tproduct/getSchema';

/** A platform that answers every getSchema with `answer(context, url)` (default: the fixture form) and records what it was asked. */
function schemaPlatform(answer = () => schemaBody()) {
    const asked = [];
    const bodies = [];
    const p = makePlatform(({ url, body }) => {
        if (url.pathname !== PATH) return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const { context } = JSON.parse(body);
        asked.push(context);
        bodies.push(JSON.parse(body));
        const out = answer(context, url);
        return out.sent === undefined && out.text === undefined && out.status === undefined ? answered(url.href, out) : out;
    });
    p.asked = asked;
    p.bodies = bodies;
    return p;
}
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');
const go = async (argv, p = schemaPlatform()) => {
    const r = await runCli(['fxg', 'product-schema', ...argv], p, COMMANDS);
    closedAll(p);
    return { r, p };
};

test('the request is the page\'s getSchema: a POST with JSON { context } and no query, and the context of each source as the page builds it', async () => {
    const category = await go(['--category-id', CATEGORY]);
    assert.equal(category.r.code, 0, category.r.err);
    const sent = category.p.requests[0];
    assert.equal(category.p.requests.length, 1);
    assert.equal(sent.method, 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/getSchema');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    const body = JSON.parse(sent.body);
    assert.deepEqual(Object.keys(body), ['context', 'model'], 'the category route\'s first fetch carries the picker\'s model, after the context as the page\'s params do');
    const id = body.context.feature.session_publish_id;
    assert.match(id, /^1790000000000\d{2}$/, 'the page\'s publish id without a shop prefix: this read needs no shop id');
    assert.deepEqual(body, {
        context: { feature: { session_publish_id: id, image_smart_publish_info: '[]' }, category_id: CATEGORY, operation_type: 'select_normal,normal', ability: [] },
        model: { pic: { value: [] }, title: { value: '' }, goods_category_appeal: { value: false } },
    });
    const copy = await go(['--copy-id', SOURCE]);
    assert.deepEqual(Object.keys(copy.p.bodies[0]), ['context'], 'a copy sends no model');
    assert.deepEqual(copy.p.asked[0], { feature: { session_publish_id: copy.p.asked[0].feature.session_publish_id, fast_publish_type: '5', copy_product_id: SOURCE }, operation_type: 'fast_publish' });
    const product = await go(['--product-id', SOURCE]);
    assert.deepEqual(product.p.asked[0], { product_id: SOURCE, feature: { session_publish_id: product.p.asked[0].feature.session_publish_id } });
    assert.deepEqual(Object.keys(product.p.bodies[0]), ['context'], 'an existing product\'s form is asked for with a context alone');
    assert.deepEqual(modelFor({ kind: 'category', id: CATEGORY }), { pic: { value: [] }, title: { value: '' }, goods_category_appeal: { value: false } });
    assert.equal(modelFor({ kind: 'copy', id: SOURCE }), undefined);
    assert.equal(modelFor({ kind: 'product', id: SOURCE }), undefined);
    // the same contexts from the exported builder
    assert.deepEqual(contextFor({ kind: 'copy', id: SOURCE }, 'PUB'), { feature: { session_publish_id: 'PUB', fast_publish_type: '5', copy_product_id: SOURCE }, operation_type: 'fast_publish' });
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(new URL(sent.url).searchParams.has(added), false, added);
    assert.deepEqual(category.p.ledger.map((l) => l.purpose), ['request'], 'a read, not a write');
    assert.equal(category.r.json().transport.platformRequests, 1);
});

test('the projection: counts, the context, the global, the platform\'s actions, and one row per node without its value', async () => {
    const { r } = await go(['--copy-id', SOURCE]);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.source], ['fxg', 'product-schema', { kind: 'copy', id: SOURCE }]);
    assert.deepEqual(res.context, { fromAnswer: true, keys: ['category_id', 'operation_type', 'model_type', 'gray_components'], categoryId: CATEGORY, productId: null, operationType: 'normal', modelType: 'normal' });
    assert.deepEqual(res.named, { product: null, by: null, conflict: null, unreadable: null }, 'a copy form names no product');
    assert.equal(res.evidence.grade, 'B');
    assert.match(res.evidence.note, /nothing of it or of its answer has been seen on the wire/);
    assert.deepEqual(res.global, { keys: ['edit_sign_info'], editSignInfo: true });
    assert.deepEqual(res.counts, { nodes: 9, available: 8, required: 5, requiredEmpty: 0, withRules: 2, withPlatformError: 0 });
    assert.deepEqual(res.actions, { total: 3, byType: { js_handler: 2, refetch: 1 }, onLoad: 1, refetch: 1 });
    assert.equal(res.notification, false);
    assert.equal(res.shown, 'every node');
    assert.deepEqual(res.checks.violations, []);
    assert.deepEqual(res.checks.notEvaluated, []);
    assert.ok(res.checks.evaluated >= 9);
    assert.deepEqual(res.nodes.map((n) => n.id), ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id', 'brand_id', 'description', 'hidden_field', 'session']);
    assert.deepEqual(res.nodes[1], {
        id: 'title', label: '商品标题', required: true, available: true, disabled: false, value: 'text(18)', rules: ['max_length', 'min_length'], children: 0, columns: 0,
        dependents: 1, targetedByActions: 0, platformError: null,
    });
    assert.deepEqual(res.nodes.find((n) => n.id === 'sku_detail'), {
        id: 'sku_detail', label: '规格明细', required: true, available: true, disabled: false, value: 'list(2)', rules: [], children: 0, columns: 3, dependents: 1, targetedByActions: 0, platformError: null,
    });
    assert.equal(res.nodes.find((n) => n.id === 'hidden_field').available, false);
    assert.equal(res.nodes.find((n) => n.id === 'goods_category').disabled, true);
    assert.doesNotMatch(r.out, /测试商品标题原文|tos-cn-i-test|session-token-made-up/, 'no node value in the default projection');
});

test('a fresh category form: the required nodes that are still empty are counted and named, with the rules of the values as served', async () => {
    const { r } = await go(['--category-id', CATEGORY], schemaPlatform(() => schemaBody(blankValues())));
    const res = r.json();
    assert.equal(r.code, 0, r.err);
    assert.equal(res.counts.requiredEmpty, 4);
    const empties = res.checks.violations.filter((v) => /required, but it is empty/.test(v));
    assert.equal(empties.length, 4);
    for (const label of ['商品标题', '商品主图', '规格明细', '运费模板']) assert.ok(empties.some((v) => v.includes(label)), label);
    assert.equal(empties.some((v) => v.includes('商品类目')), false, 'the category node carries the requested category');
    assert.ok(res.checks.violations.some((v) => /rule min_length/.test(v)), 'a rule of a value as served is reported too');
});

test('--node shows nodes in full — value, rules, children, columns, actions and the members the platform sent; --required-only lists the required nodes', async () => {
    const { r } = await go(['--product-id', SOURCE, '--node', 'title,sku_detail']);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.shown, 'nodes named by --node, in full');
    assert.deepEqual(res.nodes.map((n) => n.id), ['title', 'sku_detail']);
    const [title, sku] = res.nodes;
    assert.equal(title.value, sourceValues().title);
    assert.equal(title.valueKind, 'text(18)');
    assert.deepEqual(title.rules, formModel(sourceValues()).title.rules);
    assert.deepEqual(title.members, ['label', 'required', 'value', 'rules']);
    assert.deepEqual(sku.value, sourceValues().sku_detail);
    assert.deepEqual(sku.columns, formModel(sourceValues()).sku_detail.columns);
    assert.deepEqual(sku.items, []);
    const required = await go(['--copy-id', SOURCE, '--required-only']);
    assert.equal(required.r.json().shown, 'required nodes only');
    assert.deepEqual(required.r.json().nodes.map((n) => n.id), ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id']);
    // a node the form does not have: the usage error names the nodes it has, and it comes after the one request (the form had to be read to know)
    const unknown = await go(['--copy-id', SOURCE, '--node', 'title,nope']);
    assert.equal(unknown.r.code, 2);
    assert.match(unknown.r.err, /the form has no node "nope"/);
    assert.match(unknown.r.err, /Its nodes: goods_category, title, pic/);
    assert.equal(unknown.p.requests.length, 1);
});

test('--raw hands on the platform\'s whole answer untouched, and nothing is projected', async () => {
    const answer = schemaBody();
    const { r } = await go(['--copy-id', SOURCE, '--raw'], schemaPlatform(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().answer, answer);
    assert.equal(r.json().nodes, undefined);
    // even an answer the projection would refuse is handed over as it is
    const odd = { code: 0, msg: 'x', data: { model: [] } };
    const raw = await go(['--copy-id', SOURCE, '--raw'], schemaPlatform(() => odd));
    assert.equal(raw.r.code, 0);
    assert.deepEqual(raw.r.json().answer, odd);
    const projected = await go(['--copy-id', SOURCE], schemaPlatform(() => odd));
    assert.equal(projected.r.code, 1);
});

test('an answer that is not the form the page reads is SCHEMA_MISMATCH (exit 1, nothing on stdout) — never "a form without fields"', async () => {
    const cases = {
        'no data': [() => ({ code: 0, msg: 'ok' }), /"data" is missing, not an object/],
        'data is a list': [() => ({ code: 0, data: [] }), /"data" is a list/],
        'no model': [() => ({ code: 0, data: {} }), /"data.model" is missing/],
        'model is a list': [() => ({ code: 0, data: { model: [] } }), /"data.model" is a list/],
        'an empty model': [() => ({ code: 0, data: { model: {} } }), /holds no field/],
        'a node that is a list': [() => ({ code: 0, data: { model: { a: [] } } }), /model node "a" is a list/],
        'a node that is null': [() => ({ code: 0, data: { model: { a: null } } }), /model node "a" is null/],
        'a label that is a number': [() => ({ code: 0, data: { model: { a: { label: 5 } } } }), /"label" is a number, not text/],
        'required that is text': [() => ({ code: 0, data: { model: { a: { required: 'yes' } } } }), /"required" is a string, not true\/false/],
        'rules that are not a list': [() => ({ code: 0, data: { model: { a: { rules: {} } } } }), /"rules" is not a list/],
        'a rule without a type': [() => ({ code: 0, data: { model: { a: { rules: [{ value: 1 }] } } } }), /"rules" is not a list of objects with a text "type"/],
        'actions that are an object': [() => ({ code: 0, data: { model: { a: { value: 1 } }, actions: {} } }), /"data.actions" is an object/],
        'a context that is a list': [() => ({ code: 0, data: { model: { a: { value: 1 } }, context: [] } }), /"data.context" is a list/],
        'a global that is text': [() => ({ code: 0, data: { model: { a: { value: 1 } }, global: 'x' } }), /"data.global" is a string/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const { r } = await go(['--copy-id', SOURCE], schemaPlatform(answer));
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
    }
    for (const [label, text, pattern] of [['an empty body', '', /the answer is not JSON \(HTTP 200, 0 bytes\); an empty body is not an answer/], ['not JSON', 'oops', /the answer is not JSON/]]) {
        const p = makePlatform(({ url }) => answered(url.href, null, { text }));
        const { r } = await go(['--copy-id', SOURCE], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
    }
});

test('the platform\'s own refusal passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — and nothing is retried', async () => {
    const refused = await go(['--category-id', '77099'], schemaPlatform(() => ({ code: 50002, msg: '类目不存在或不是叶子类目' })));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*category 77099.*code 50002 — 类目不存在或不是叶子类目/);
    assert.equal(refused.p.requests.length, 1);
    const login = await go(['--copy-id', SOURCE], schemaPlatform(() => LOGIN_ANSWER));
    assert.equal(login.r.code, 77);
    assert.match(login.r.err, /SESSION_EXPIRED/);
    assert.equal(login.p.requests.length, 1);
    const wall = await go(['--copy-id', SOURCE], makePlatform(({ url }) => answered(url.href, {}, { status: 429 })));
    assert.equal(wall.r.code, 76);
    assert.match(wall.r.err, /RISK_CONTROL/);
    assert.equal(wall.p.requests.length, 1);
    const verify = await go(['--copy-id', SOURCE], schemaPlatform(() => ({ code: 400012, msg: '请完成验证', data: { need_verify: true, verify_uuid: 'v-uuid' } })));
    assert.equal(verify.r.code, 76, 'a verification challenge is a wall');
    const server = await go(['--copy-id', SOURCE], makePlatform(({ url }) => answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 })));
    assert.equal(server.r.code, 1);
    assert.equal(server.p.requests.length, 1);
    const lost = await go(['--copy-id', SOURCE], makePlatform(() => { throw new Error('the connection was lost'); }));
    assert.equal(lost.r.code, 1);
});

test('the context in the result is the ANSWER\'s: an answer that carries none shows none (what was asked for is never shown as if the platform had sent it), and the category route says it is the picker\'s call with readings', async () => {
    const noContext = await go(['--product-id', SOURCE], schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model: formModel(sourceValues()), actions: [] } })));
    assert.equal(noContext.r.code, 0, noContext.r.err);
    assert.deepEqual(noContext.r.json().context, { fromAnswer: false, keys: [], categoryId: null, productId: null, operationType: null, modelType: null });
    assert.deepEqual(noContext.r.json().named, { product: null, by: null, conflict: null, unreadable: null }, 'the product id that was asked for is not evidence about whose form it is');
    // an answer whose context names the product, and one whose product_id node does
    const byContext = await go(['--product-id', SOURCE], schemaPlatform((context) => ({ code: 0, msg: 'ok', data: { model: { title: { value: 'x' } }, context: { product_id: context.product_id, category_id: '77001' } } })));
    assert.deepEqual(byContext.r.json().named, { product: SOURCE, by: 'context', conflict: null, unreadable: null });
    assert.equal(byContext.r.json().context.productId, SOURCE);
    const byNode = await go(['--product-id', SOURCE], schemaPlatform((context) => ({ code: 0, msg: 'ok', data: { model: { product_id: { value: context.product_id } } } })));
    assert.deepEqual(byNode.r.json().named, { product: SOURCE, by: 'node', conflict: null, unreadable: null });
    const conflict = await go(['--product-id', SOURCE], schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model: { product_id: { value: '3000000000000000002' } }, context: { product_id: SOURCE } } })));
    assert.equal(conflict.r.json().named.product, null);
    assert.match(conflict.r.json().named.conflict, /names two different products/);
    // the category route: the request is the category picker's own call, with readings the code leaves open, and the result says so in its own words
    const category = await go(['--category-id', CATEGORY]);
    assert.equal(category.r.json().evidence.grade, 'B');
    assert.match(category.r.json().evidence.note, /category picker's own call for a normal goods type/);
    assert.match(category.r.json().evidence.note, /the picture entry of its model, URL-derived context keys, auction-type shops/);
    assert.doesNotMatch(category.r.json().evidence.note, /reconstruction/);
    const product = await go(['--product-id', SOURCE]);
    assert.equal(product.r.json().evidence.grade, 'B');
    assert.doesNotMatch(product.r.json().evidence.note, /picker/, 'the product route is not the category route');
});

test('a number the platform served that JSON cannot carry exactly is listed by place (never by value): a node value at any depth and the context', async () => {
    const answer = JSON.parse(JSON.stringify(schemaBody()));
    const text = JSON.stringify(answer).replace('"third_cid":77001', '"third_cid":90071992547409931234').replace('"category_id":"77001","operation_type":"normal"', '"category_id":"77001","operation_type":"normal","big":12345678901234567890');
    const p = makePlatform(({ url }) => answered(url.href, null, { text }));
    const { r } = await go(['--copy-id', SOURCE], p);
    assert.equal(r.code, 0, r.err);
    const list = r.json().checks.unsafeNumbers;
    assert.deepEqual(list, ['goods_category.third_cid', 'context.big']);
    assert.doesNotMatch(r.out, /90071992547409931234|9007199254740992|12345678901234567890/);
});

test('--node also gives every other member the platform sent as config (options, tips, …) — bounded, and never a value of the form beyond the node asked for', async () => {
    const withConfig = () => schemaPlatform(() => {
        const body = schemaBody();
        body.data.model.freight_id = { ...body.data.model.freight_id, options: [{ value: '7000001', label: '包邮模板' }, { value: '7000002', label: '按重量' }], required_tips: '请选择运费模板', extra: { chinese_word: true } };
        body.data.model.description = { ...body.data.model.description, huge: 'x'.repeat(25000) };
        return body;
    });
    const { r } = await go(['--product-id', SOURCE, '--node', 'freight_id,title,description'], withConfig());
    assert.equal(r.code, 0, r.err);
    const [freight, title, description] = r.json().nodes;
    assert.deepEqual(freight.config, { options: [{ value: '7000001', label: '包邮模板' }, { value: '7000002', label: '按重量' }], required_tips: '请选择运费模板', extra: { chinese_word: true } });
    assert.deepEqual(freight.members, ['label', 'required', 'value', 'options', 'required_tips', 'extra']);
    assert.deepEqual(title.config, {}, 'a node with nothing but the named members has no config');
    assert.equal(description.config.truncated, true);
    assert.deepEqual(description.config.members, ['huge']);
    assert.ok(description.config.bytes > 25000);
    assert.match(description.config.note, /larger than 20000 bytes: use --raw/);
    assert.doesNotMatch(JSON.stringify(description.config), /xxxxxxxxxx/);
    // members with prototype names are data
    const odd = await go(['--copy-id', SOURCE, '--node', 'title'], schemaPlatform(() => ({ code: 0, data: { model: JSON.parse('{"title":{"value":"x","__proto__":{"a":1},"constructor":{"b":2}}}') } })));
    assert.equal(odd.r.code, 0, odd.r.err);
    assert.deepEqual(Object.keys(odd.r.json().nodes[0].config), ['__proto__', 'constructor']);
    assert.equal(nodeConfig({ label: 'x', value: 1 }).constructor, Object);
});

test('--template gives the agreement file to fill in: the source, no mode, a null for every REQUIRED node that is still empty (top level, available, not disabled) — and only those', async () => {
    const category = await go(['--category-id', CATEGORY, '--template'], schemaPlatform(() => schemaBody(blankValues())));
    assert.equal(category.r.code, 0, category.r.err);
    const t = category.r.json().template;
    assert.deepEqual(Object.keys(t), ['source', 'note', 'set']);
    assert.deepEqual(t.source, { category: CATEGORY });
    assert.deepEqual(t.set, { title: null, pic: null, sku_detail: null, freight_id: null }, 'goods_category is required but disabled and already carries the category; brand_id and description are not required');
    assert.equal('mode' in t, false, 'there is no default mode: the operator chooses');
    assert.match(t.note, /replace every null/);
    // a copy: everything is filled in, so nothing is asked for
    const copy = await go(['--copy-id', SOURCE, '--template']);
    assert.deepEqual(copy.r.json().template, { source: { copy: SOURCE }, note: t.note, set: {} });
    // a required node that is hidden by the platform is not asked for
    const hidden = await go(['--category-id', CATEGORY, '--template'], schemaPlatform(() => {
        const body = schemaBody(blankValues());
        body.data.model.pic = { ...body.data.model.pic, available: false };
        return body;
    }));
    assert.deepEqual(Object.keys(hidden.r.json().template.set), ['title', 'sku_detail', 'freight_id']);
    // the template is a file the create command reads: filled in, it is a valid agreement; left as it is, the platform's own required rule blocks it
    assert.equal(JSON.parse(JSON.stringify(t)).set.title, null);
    // the flag's own usage checks
    for (const [argv, pattern] of [[['--product-id', SOURCE, '--template'], /--template is for the form of a category or of a copy/], [['--copy-id', SOURCE, '--template', '--raw'], /--template is a projection of the form; --raw hands the platform's answer on untouched/]]) {
        const p = schemaPlatform();
        const u = await runCli(['fxg', 'product-schema', ...argv], p, COMMANDS);
        assert.equal(u.code, 2, argv.join(' '));
        assert.match(u.err, pattern);
        assert.equal(p.requests.length, 0);
        assert.equal(p.made, 0);
    }
    // without --template there is no template
    assert.equal((await go(['--copy-id', SOURCE])).r.json().template, undefined);
});

test('usage errors come before anything is opened or sent: none or several sources, a bad id, a bad --node list', async () => {
    const cases = [
        [[], /give exactly one of --category-id, --copy-id, --product-id/],
        [['--copy-id', SOURCE, '--product-id', SOURCE], /give exactly one/],
        [['--category-id', CATEGORY, '--copy-id', SOURCE, '--product-id', SOURCE], /give exactly one/],
        [['--copy-id', '007'], /--copy-id must be an id/],
        [['--product-id', 'abc'], /--product-id must be an id/],
        [['--category-id', '0'], /--category-id must be an id/],
        [['--category-id', '1'.repeat(33)], /--category-id must be an id/],
        [['--copy-id', SOURCE, '--node', ''], /--node needs at least one node id/],
        [['--copy-id', SOURCE, '--node', ' , '], /--node needs at least one node id/],
        [['--copy-id', SOURCE, '--node', 'a,a'], /names the same node twice/],
        [['--copy-id', SOURCE, '--node', Array.from({ length: 51 }, (_, i) => `n${i}`).join(',')], /names 51 nodes; at most 50/],
        [['--copy-id', SOURCE, '--limit', '5'], /unknown option --limit/],
        // an option that takes ONE value, given twice, is refused — never the last one silently (the write commands of this loop refuse it the same way)
        [['--copy-id', SOURCE, '--copy-id', '3000000000000000002'], /--copy-id is given 2 times; give it once/],
        [['--category-id', CATEGORY, '--category-id', '77002'], /--category-id is given 2 times; give it once/],
        [['--product-id', SOURCE, '--product-id', '3000000000000000002'], /--product-id is given 2 times; give it once/],
        [['--copy-id', SOURCE, '--node', 'title', '--node', 'pic'], /--node is given 2 times; give it once \(several nodes go in one comma-separated list\)/],
        [['--copy-id', SOURCE, '--copy-id', SOURCE], /--copy-id is given 2 times/],
    ];
    for (const [argv, pattern] of cases) {
        const p = schemaPlatform();
        const r = await runCli(['fxg', 'product-schema', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
});

test('an option given once works as before (the parser hands a list of one): each source, and several nodes in one comma-separated list', async () => {
    for (const [argv, key] of [[['--category-id', CATEGORY], 'category_id'], [['--copy-id', SOURCE], 'feature'], [['--product-id', SOURCE], 'product_id']]) {
        const { r, p } = await go(argv);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.asked.length, 1);
        assert.ok(key in p.asked[0], argv.join(' '));
    }
    const { r } = await go(['--copy-id', SOURCE, '--node', 'title,pic']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().nodes.map((n) => n.id), ['title', 'pic']);
});

test('the odd node ids the platform may send are data, not prototype names: __proto__, constructor, toString as node ids are listed and shown', async () => {
    const answer = { code: 0, data: JSON.parse('{"model":{"__proto__":{"label":"p","value":1},"constructor":{"value":2},"toString":{"value":3},"title":{"value":"x"}}}') };
    const { r } = await go(['--copy-id', SOURCE, '--node', 'constructor,toString'], schemaPlatform(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().nodes.map((n) => [n.id, n.value]), [['constructor', 2], ['toString', 3]]);
    const all = await go(['--copy-id', SOURCE], schemaPlatform(() => answer));
    assert.deepEqual(all.r.json().nodes.map((n) => n.id), ['__proto__', 'constructor', 'toString', 'title']);
    const unknown = await go(['--copy-id', SOURCE, '--node', 'valueOf'], schemaPlatform(() => answer));
    assert.equal(unknown.r.code, 2, 'valueOf is not a node of this form, whatever Object.prototype has');
});

test('the publish id of this read has no shop-id prefix, unlike the page\'s (and the write commands\'): said in every result and in the help, as an open question (E1a) — not hidden, not claimed harmless', async () => {
    for (const argv of [['--category-id', CATEGORY], ['--copy-id', SOURCE], ['--product-id', SOURCE]]) {
        const { r, p } = await go(argv);
        assert.equal(r.code, 0, r.err);
        assert.match(p.asked[0].feature.session_publish_id, /^1790000000000\d{2}$/, 'what is sent: the page\'s <ms><2 digits> with nothing in front');
        const { note } = r.json().evidence;
        assert.match(note, /the request's session_publish_id carries no shop-id prefix/, argv.join(' '));
        assert.match(note, /the page's is <shop id><ms><2 digits> once it knows the shop/, argv.join(' '));
        assert.match(note, /whether the platform cares is not known \(evidence request E1a\)/, argv.join(' '));
    }
    assert.match(productSchema.help, /The request's session_publish_id carries no shop-id prefix/);
    assert.match(productSchema.help, /not known to matter \(evidence request E1a\)/);
});

test('the help says what is read, what is not verified, and its first line is the one `dy` lists', () => {
    const [first] = productSchema.help.split('\n');
    assert.match(first, /^dy fxg product-schema — .* \(read only\)$/);
    assert.match(productSchema.help, /--category-id/);
    assert.match(productSchema.help, /--copy-id/);
    assert.match(productSchema.help, /--product-id/);
    assert.match(productSchema.help, /--template/);
    assert.match(productSchema.help, /as \\`config\\`|as `config`/);
    assert.match(productSchema.help, /Not verified: the request and answer on the wire/);
    assert.match(productSchema.help, /notEvaluated/);
    assert.ok('transport' in productSchema.options && 'expect-shop-id' in productSchema.options && 'no-open' in productSchema.options && 'out' in productSchema.options);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The HTTP form: the same request through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one read sent (no retry).

const httpPlatform = (answer) => fakeFetch(({ url, init }) => {
    if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
    return answer({ url, init });
});

test('over HTTP the command sends the same request through fetch (after the anti-forgery token step) and projects the same answer', async () => {
    const fetch = httpPlatform(() => schemaBody());
    const r = await httpRun(['fxg', 'product-schema', '--copy-id', SOURCE, '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    const posts = fetch.calls.filter((c) => c.method === 'POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, 'https://fxg.jinritemai.com/product/tproduct/getSchema');
    assert.deepEqual(JSON.parse(posts[0].body).context.operation_type, 'fast_publish');
    assert.equal(fetch.calls.filter((c) => c.method === 'HEAD').length, 1, 'the token step is a request of its own');
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().counts.nodes, 9);
    assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION/);
});

test('over HTTP a 200 with a 0-byte body is SCHEMA_MISMATCH, not "no fields", and the read is sent exactly once', async () => {
    const fetch = httpPlatform(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await httpRun(['fxg', 'product-schema', '--copy-id', SOURCE, '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(fetch.calls.filter((c) => c.method === 'POST').length, 1, 'one read, no retry');
    assert.equal(r.out, '');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive.

test('--node names at most 50 nodes (fifty are fine) and the hint that lists the form\'s nodes stops at sixty', async () => {
    const model = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`n${i}`, { label: `节点${i}`, value: i }]));
    const p = () => schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model } }));
    const fifty = await go(['--copy-id', SOURCE, '--node', Array.from({ length: 50 }, (_, i) => `n${i}`).join(',')], p());
    assert.equal(fifty.r.code, 0, fifty.r.err);
    assert.equal(fifty.r.json().nodes.length, 50);
    const unknown = await go(['--copy-id', SOURCE, '--node', 'nope'], p());
    assert.equal(unknown.r.code, 2);
    assert.match(unknown.r.err, /Its nodes: n0, n1,.*n59, …/);
    const sixty = await go(['--copy-id', SOURCE, '--node', 'nope'], schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`n${i}`, { value: i }])) } })));
    assert.match(sixty.r.err, /Its nodes: n0, .*n59\n?/);
    assert.doesNotMatch(sixty.r.err, /n59, …/, 'sixty nodes are all named');
});

test('the context of the answer is shown as it is when it is a plain value, and by its kind when it is not', async () => {
    const answer = (context) => schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model: { title: { value: 'x' } }, context } }));
    const numeric = await go(['--copy-id', SOURCE], answer({ category_id: 77001, product_id: 3000000000000000, operation_type: true, model_type: { a: 1 } }));
    assert.equal(numeric.r.code, 0, numeric.r.err);
    assert.deepEqual(numeric.r.json().context, { fromAnswer: true, keys: ['category_id', 'product_id', 'operation_type', 'model_type'], categoryId: 77001, productId: 3000000000000000, operationType: true, modelType: '(object(1))' });
    const missing = await go(['--copy-id', SOURCE], answer({}));
    assert.deepEqual(missing.r.json().context, { fromAnswer: true, keys: [], categoryId: null, productId: null, operationType: null, modelType: null });
});

test('--node: the flags of a node are read the page\'s way — required only when true, available unless false, disabled only when true — for the node and for its items; config is kept whole up to 20000 bytes', async () => {
    const model = {
        a: { label: 'a', required: true, value: 1 }, b: { label: 'b', required: false, value: 1 }, c: { label: 'c', value: 1 },
        d: { label: 'd', available: false, value: 1 }, e: { label: 'e', available: true, value: 1 }, f: { label: 'f', disabled: true, value: 1 }, g: { label: 'g', disabled: false, value: 1 },
        h: { label: 'h', value: 1, items: [{ id: 'k1', label: 'x', required: true, available: true, value: 1 }, { id: 'k2', label: 'y', required: false, available: false }, { id: 'k3' }, { label: 'no id', value: 'v' }] },
    };
    const { r } = await go(['--copy-id', SOURCE, '--node', 'a,b,c,d,e,f,g,h'], schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model } })));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().nodes.map((n) => [n.id, n]));
    assert.deepEqual([by.a.required, by.b.required, by.c.required], [true, false, false]);
    assert.deepEqual([by.d.available, by.e.available, by.c.available], [false, true, true]);
    assert.deepEqual([by.f.disabled, by.g.disabled, by.c.disabled], [true, false, false]);
    assert.deepEqual(by.h.items, [
        { id: 'k1', label: 'x', required: true, available: true, value: 'number' },
        { id: 'k2', label: 'y', required: false, available: false, value: 'none' },
        { id: 'k3', label: null, required: false, available: true, value: 'none' },
        { id: null, label: 'no id', required: false, available: true, value: 'text(1)' },
    ]);
    // the config: exactly 20000 bytes is kept whole, one more is described instead
    const withConfig = (n) => schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model: { x: { label: 'x', value: 1, big: 'x'.repeat(n) } } } }));
    const whole = await go(['--copy-id', SOURCE, '--node', 'x'], withConfig(19990));
    assert.equal(Buffer.byteLength(JSON.stringify(whole.r.json().nodes[0].config)), 20000);
    assert.equal(whole.r.json().nodes[0].config.truncated, undefined);
    const cut = await go(['--copy-id', SOURCE, '--node', 'x'], withConfig(19991));
    assert.equal(cut.r.json().nodes[0].config.truncated, true);
    assert.equal(cut.r.json().nodes[0].config.bytes, 20001);
});

test('a number JSON cannot carry exactly is listed only when the node is sent: the hidden nodes\' are not, the available ones\' are', async () => {
    const text = '{"code":0,"msg":"ok","data":{"model":{"seen":{"value":[12345678901234567890]},"hid":{"available":false,"value":12345678901234567890},"shown":{"available":true,"value":1e999}}}}';
    const { r } = await go(['--copy-id', SOURCE], makePlatform(({ url }) => answered(url.href, null, { text })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().checks.unsafeNumbers, ['seen[0]', 'shown']);
});

test('the template asks for nothing a person cannot fill: a required node the platform shows disabled is not listed, and one that already has a value is not either', async () => {
    const body = () => {
        const b = schemaBody(blankValues());
        b.data.model.locked = { label: '锁定', required: true, disabled: true, value: null };
        b.data.model.open = { label: '开放', required: true, value: null };
        b.data.model.filled = { label: '已填', required: true, value: 'x' };
        b.data.model.optional = { label: '可选', required: false, value: null };
        return b;
    };
    const { r } = await go(['--category-id', CATEGORY, '--template'], schemaPlatform(() => body()));
    assert.deepEqual(Object.keys(r.json().template.set), ['title', 'pic', 'sku_detail', 'freight_id', 'open']);
    // a node called __proto__ or constructor is a key like any other
    const odd = await go(['--category-id', CATEGORY, '--template'], schemaPlatform(() => ({ code: 0, data: JSON.parse('{"model":{"__proto__":{"required":true,"value":null},"constructor":{"required":true,"value":null}}}') })));
    assert.deepEqual(Object.keys(odd.r.json().template.set), ['__proto__', 'constructor']);
    assert.equal(Object.getPrototypeOf(odd.r.json().template.set), Object.prototype);
});

test('--node: a node without a label shows null, not a missing key; a label that is text is shown', async () => {
    const { r } = await go(['--copy-id', SOURCE, '--node', 'plain,named'], schemaPlatform(() => ({ code: 0, msg: 'ok', data: { model: { plain: { value: 1 }, named: { label: '有名字', value: 2 } } } })));
    assert.equal(r.code, 0, r.err);
    const [plain, named] = r.json().nodes;
    assert.equal(Object.hasOwn(plain, 'label'), true);
    assert.deepEqual([plain.label, named.label], [null, '有名字']);
    assert.deepEqual([plain.required, plain.available, plain.disabled], [false, true, false]);
});

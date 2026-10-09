import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionWarnings, pageStepWarnings, platformErrorWarnings, prepareSubmission, unsafeNumberBlockers, valueAt } from '../src/commands/fxg/create-submission.mjs';
import { parseSchema } from '../src/commands/fxg/create-schema.mjs';
import { ACTIONS, SHOP, SIGN_KEY, schemaBody, sourceValues } from './fxg-create-helpers.mjs';

// The pure half both submit commands share (fxg product-create, fxg product-edit): what the page's own steps would do that this tool does not, what the platform's
// action rules say about a change, the platform's own error text on nodes, and the values / blockers / warnings / signature of one submission. The commands' tests
// go through the whole dispatch; these pin each rule of the helper by itself, with its boundary.

const schemaOf = (model, actions = []) => parseSchema(schemaBody(sourceValues(), { model, actions }), 'form');
const same = { instance_map: { a: 1 }, instance_map_snapshot: { a: 1 } };
const DECOR = /generate the detail decoration/;

test('valueAt reads a node, then members and elements; a missing place, a scalar and an inherited member are undefined — never a throw', () => {
    const values = new Map([['a', { b: [{ c: 5 }, 'x'], toString: 1 }], ['t', 'text'], ['z', null], ['n', 0]]);
    assert.equal(valueAt(values, ['a', 'b', 0, 'c']), 5);
    assert.equal(valueAt(values, ['a', 'b', '1']), 'x', 'an element by its text index');
    assert.equal(valueAt(values, ['a', 'toString']), 1, 'its own member of that name');
    assert.equal(valueAt(new Map([['a', {}]]), ['a', 'toString']), undefined, 'an inherited member is not a value');
    assert.equal(valueAt(new Map([['a', {}]]), ['a', 'hasOwnProperty']), undefined);
    assert.equal(valueAt(values, ['t', 'length']), undefined, 'a text has no members here');
    assert.equal(valueAt(values, ['z', 'x']), undefined, 'null has none');
    assert.equal(valueAt(values, ['n', 'x']), undefined);
    assert.equal(valueAt(values, ['missing']), undefined);
    assert.equal(valueAt(values, ['a', 'b', 9]), undefined);
    assert.equal(valueAt(values, ['z']), null, 'a null value stays null: it is a value');
    assert.equal(valueAt(values, ['n']), 0);
});

test('the decoration step: warned when the page would generate it — the node is there and available, and the uri, the snapshot match or the description is missing', () => {
    const model = (over) => ({ title: { value: 'x' }, detail_prettify_uri: { label: '装修', value: 'tos/x' }, ...over });
    const full = new Map([['detail_prettify_uri', 'tos/x'], ['decorate', same], ['description', 'd']]);
    assert.deepEqual(pageStepWarnings(schemaOf(model()), full, true), [], 'everything the page needs is there');
    const noDescription = new Map(full).set('description', '');
    assert.match(pageStepWarnings(schemaOf(model()), noDescription, true).join('\n'), DECOR, 'no description');
    assert.equal(pageStepWarnings(schemaOf(model()), new Map(full).set('description', undefined), true).length, 1);
    const noUri = new Map(full).set('detail_prettify_uri', '');
    assert.match(pageStepWarnings(schemaOf(model()), noUri, true).join('\n'), DECOR, 'no uri');
    const moved = new Map(full).set('decorate', { instance_map: { a: 1 }, instance_map_snapshot: { a: 2 } });
    assert.match(pageStepWarnings(schemaOf(model()), moved, true).join('\n'), DECOR, 'the snapshot differs from the instances');
    const noDecorate = new Map(full);
    noDecorate.delete('decorate');
    assert.match(pageStepWarnings(schemaOf(model()), noDecorate, true).join('\n'), DECOR, 'no decoration object at all');
    assert.match(pageStepWarnings(schemaOf(model()), new Map(full).set('decorate', null), true).join('\n'), DECOR, 'a null one');
    // the node is not there, or the platform hides it: the page does not run the step
    assert.deepEqual(pageStepWarnings(schemaOf({ title: { value: 'x' } }), new Map(), true), []);
    assert.deepEqual(pageStepWarnings(schemaOf(model({ detail_prettify_uri: { label: '装修', value: '', available: false } })), new Map(), true), [], 'a node the platform marks unavailable');
    assert.equal(pageStepWarnings(schemaOf(model({ detail_prettify_uri: { label: '装修', value: '', available: true } })), new Map(), true).length, 1, 'available: true is available');
});

test('the decoration warning names the clearing step only for a draft, and the platform paths it names are the page\'s', () => {
    const schema = schemaOf({ detail_prettify_uri: { label: '装修', value: '' } });
    const draft = pageStepWarnings(schema, new Map(), true).join('\n');
    const publish = pageStepWarnings(schema, new Map(), false).join('\n');
    assert.match(draft, /formatPrettifyForProduct or clear it\)/);
    assert.match(publish, /formatPrettifyForProduct\) before it submits/);
    assert.doesNotMatch(publish, /or clear it/);
});

test('the height-weight chart and the size chart: warned only when there is something the page would normalise or save, and the node is available', () => {
    const chartSchema = (over = {}) => schemaOf({ height_weight_chart: { label: '身高体重', value: {}, ...over } });
    const chartWarn = (schema, value) => pageStepWarnings(schema, new Map([['height_weight_chart', value]]), true).filter((w) => /height_weight_chart/.test(w));
    assert.deepEqual(chartWarn(chartSchema(), {}), [], 'an empty chart: nothing to normalise');
    assert.deepEqual(chartWarn(chartSchema(), null), []);
    assert.deepEqual(chartWarn(chartSchema(), 'x'), [], 'not a chart');
    assert.equal(chartWarn(chartSchema(), { rows: [1] }).length, 1);
    assert.deepEqual(chartWarn(chartSchema({ available: false }), { rows: [1] }), [], 'hidden by the platform');
    const sizeSchema = (over = {}) => schemaOf({ size_chart_form: { label: '尺码表', value: {}, ...over } });
    const sizeWarn = (schema, value) => pageStepWarnings(schema, new Map([['size_chart_form', value]]), true).filter((w) => /size chart/.test(w));
    assert.equal(sizeWarn(sizeSchema(), { is_open: true }).length, 1);
    assert.deepEqual(sizeWarn(sizeSchema(), { is_open: false }), [], 'a closed size chart is not saved');
    assert.deepEqual(sizeWarn(sizeSchema(), {}), []);
    assert.deepEqual(sizeWarn(sizeSchema(), { is_open: 'true' }), [], 'only the boolean the page checks');
    assert.deepEqual(sizeWarn(sizeSchema(), null), []);
    assert.deepEqual(sizeWarn(sizeSchema({ available: false }), { is_open: true }), []);
});

test('the platform\'s own error text on nodes is passed on as a warning: a text, or the first of a list; nothing else, and never a long one whole', () => {
    const errors = (error) => platformErrorWarnings(schemaOf({ title: { label: '标题', value: 'x', error } }));
    assert.deepEqual(errors(undefined), []);
    assert.deepEqual(errors(''), []);
    assert.deepEqual(errors(null), []);
    assert.deepEqual(errors([]), []);
    assert.deepEqual(errors(['']), []);
    assert.throws(() => errors(5), /SCHEMA_MISMATCH.*"error" is neither text nor a list of text/, 'a shape the page has never shown is refused at parse, not passed on');
    assert.deepEqual(errors('库存不足'), ['node "title" carries the platform\'s own error text: "库存不足"']);
    assert.deepEqual(errors(['第一条', '第二条']), ['node "title" carries the platform\'s own error text: "第一条"']);
    const long = errors('字'.repeat(300))[0];
    assert.match(long, /…\(302 chars\)$/);
    assert.ok(long.length < 200);
});

test('the platform\'s action rules: a change to a node that others depend on is named with the rules, the load-time and refetch rules once each; an unrelated change says nothing', () => {
    const schema = schemaOf({ title: { value: 'x' }, goods_category: { value: {} }, sku_detail: { value: [] }, brand_id: { value: null }, description: { value: '' } }, ACTIONS);
    const title = actionWarnings(schema, ['title']);
    assert.equal(title.filter((w) => /changing "title"/.test(w)).length, 1);
    assert.match(title.join('\n'), /changing "title" runs 1 of the platform's action rules in the page \(js_handler; ids act-title\): they are NOT run here/);
    assert.equal(title.filter((w) => /run when the page loads the form/.test(w)).length, 1);
    assert.equal(title.filter((w) => /refetch action/.test(w)).length, 1);
    const none = actionWarnings(schema, ['freight_id']);
    assert.equal(none.filter((w) => /changing/.test(w)).length, 0, 'nothing depends on the freight template');
    assert.equal(none.length, 2, 'the load-time and refetch notes stand on their own');
    assert.deepEqual(actionWarnings(schemaOf({ title: { value: 'x' } }), ['title']), [], 'a form without actions says nothing');
    const many = Array.from({ length: 7 }, (_, i) => ({ id: `r${i}`, type: 'js_handler', content: { dependencies: ['$model.title'], target: '$model.description', fulfill: { value: 1 } } }));
    const text = actionWarnings(schemaOf({ title: { value: 'x' }, description: { value: '' } }, many), ['title'])[0];
    assert.match(text, /runs 7 of the platform's action rules/);
    assert.match(text, /ids r0, r1, r2, r3, r4, …\)/);
});

test('prepareSubmission puts the operator\'s values in without touching the platform\'s answer, blocks on a rule of a node that was changed, and signs only when asked — or says why not', () => {
    const schema = schemaOf({
        title: { label: '标题', required: true, value: '测试商品标题原文一二三四五六七八九十', rules: [{ type: 'min_length', value: 10, message: '标题至少5个汉字', extra: { chinese_word: true } }] },
        description: { label: '描述', value: '测试描述' },
    });
    const before = JSON.stringify([...schema.nodes]);
    const ok = prepareSubmission({ schema, req: { sets: [{ path: 'description', segments: ['description'], value: '新的描述' }], mode: 'draft', withRequestExtra: true }, shopId: SHOP });
    assert.equal(ok.values.get('description'), '新的描述');
    assert.deepEqual(ok.blockers, []);
    assert.deepEqual([...ok.changed], ['description']);
    assert.equal(ok.signature.key, SIGN_KEY);
    assert.equal(JSON.stringify([...schema.nodes]), before, 'the answer is never changed');
    const broken = prepareSubmission({ schema, req: { sets: [{ path: 'title', segments: ['title'], value: '短' }], mode: 'draft', withRequestExtra: true }, shopId: SHOP });
    assert.ok(broken.blockers.some((b) => /min_length/.test(b)), broken.blockers.join('; '));
    assert.equal(broken.values.get('title'), '短', 'the values still hold what was asked, so the preview can show it');
    const unknown = prepareSubmission({ schema, req: { sets: [{ path: 'nomember', segments: ['nomember'], value: 1 }], mode: 'draft', withRequestExtra: true }, shopId: SHOP });
    assert.ok(unknown.blockers.some((b) => /nomember/.test(b)), unknown.blockers.join('; '));
    const noShop = prepareSubmission({ schema, req: { sets: [], mode: 'draft', withRequestExtra: true }, shopId: 'not-a-shop' });
    assert.equal(noShop.signature, null);
    assert.ok(noShop.blockers.some((b) => /^request_extra cannot be made: /.test(b)), noShop.blockers.join('; '));
    // the page's request_extra is OFF unless asked for: no signature, no blocker even for a shop id that could not sign, and a warning that says so
    for (const req of [{ sets: [], mode: 'draft', withRequestExtra: false }, { sets: [], mode: 'draft' }]) {
        const off = prepareSubmission({ schema, req, shopId: 'not-a-shop' });
        assert.equal(off.signature, null);
        assert.deepEqual(off.blockers, [], 'without a signature asked for, a shop id that cannot sign blocks nothing');
        assert.match(off.warnings.join('\n'), /the request goes without the page's request_extra field: this tool does not compute that integrity value unless --with-request-extra is given/);
    }
    const on = prepareSubmission({ schema, req: { sets: [], mode: 'draft', withRequestExtra: true }, shopId: SHOP });
    assert.doesNotMatch(on.warnings.join('\n'), /goes without the page's request_extra/);
    assert.equal(prepareSubmission({ schema, req: { sets: [], mode: 'draft', withRequestExtra: 'yes' }, shopId: SHOP }).signature, null, 'only true asks for it');
});

test('a form that carries no edit_sign_info signs from the shop id alone and says so (when the signature is asked for)', () => {
    const schema = parseSchema(schemaBody(sourceValues(), { global: undefined }), 'form');
    const prepared = prepareSubmission({ schema, req: { sets: [], mode: 'draft', withRequestExtra: true }, shopId: SHOP });
    assert.equal(prepared.signature.degraded, true);
    assert.match(prepared.warnings.join('\n'), /the form carried no edit_sign_info: request_extra is computed from the shop id alone/);
});

test('a number the platform served that JSON cannot carry exactly blocks the write: a node value at any depth, the context; a hidden node, a node the operator replaced and text ids do not', () => {
    const big = 2 ** 60;
    const withBig = (model, over = {}) => parseSchema(schemaBody(sourceValues(), { model, context: { category_id: '77001', ...over } }), 'form');
    const req = (sets = []) => ({ sets, mode: 'draft', withRequestExtra: false });
    const unsafe = withBig({ title: { value: 'x' }, brand_id: { label: '品牌', value: big }, sku_detail: { value: [{ id: 'a', price: '1', weights: [1, { deep: big }] }] } });
    const r = prepareSubmission({ schema: unsafe, req: req(), shopId: SHOP });
    assert.equal(r.blockers.length, 2);
    assert.match(r.blockers[0], /^brand_id: the platform served a number that JSON cannot carry exactly \(above 2\^53, or not finite\)/);
    assert.match(r.blockers[1], /^sku_detail\[0\]\.weights\[1\]\.deep: /);
    assert.doesNotMatch(r.blockers.join(' '), new RegExp(String(big).slice(0, 8)), 'paths only: the number is not repeated');
    // the operator replaces the whole node with a value of their own: nothing of the platform's number is left to go back
    const replaced = prepareSubmission({ schema: unsafe, req: req([{ path: 'brand_id', segments: ['brand_id'], value: '3000000000000000123' }]), shopId: SHOP });
    assert.equal(replaced.blockers.filter((b) => /^brand_id:/.test(b)).length, 0);
    // a node the platform hides is not sent, so its number is not either
    const hidden = withBig({ title: { value: 'x' }, brand_id: { value: big, available: false } });
    assert.deepEqual(prepareSubmission({ schema: hidden, req: req(), shopId: SHOP }).blockers, []);
    // ids as text are exact
    assert.deepEqual(prepareSubmission({ schema: withBig({ title: { value: 'x' }, brand_id: { value: '3000000000000000123' } }), req: req(), shopId: SHOP }).blockers, []);
    // the context goes back too
    assert.match(prepareSubmission({ schema: withBig({ title: { value: 'x' } }, { category_id: big }), req: req(), shopId: SHOP }).blockers[0], /^context\.category_id: /);
    // an infinity (1e999 parses to it and serialises as null) is caught as well
    assert.equal(prepareSubmission({ schema: withBig({ title: { value: 'x' }, brand_id: { value: Infinity } }), req: req(), shopId: SHOP }).blockers.length, 1);
    // many places: five are listed and the rest counted
    const many = withBig({ title: { value: 'x' }, brand_id: { value: Array.from({ length: 9 }, () => big) } });
    const listed = unsafeNumberBlockers(many, new Map([['title', 'x'], ['brand_id', Array.from({ length: 9 }, () => big)]]));
    assert.equal(listed.length, 6);
    assert.match(listed[5], /… 4 more number\(s\) like that in the form/);
});

test('what the page would drop from a map value is named, and the model is the one that is sent; the watch plan covers every sent node except what was set', () => {
    const schema = schemaOf({
        title: { label: '标题', value: 't' },
        extra_info: { label: '附加', value: { a: 1, ghost: 'x', hiddenKid: 2 }, items: [{ id: 'a', label: 'A' }, { id: 'hiddenKid', label: 'H', available: false }] },
        description: { label: '描述', value: 'd' },
    }, [{ id: 'act-title', type: 'js_handler', content: { dependencies: ['$model.title'], target: '$model.description', fulfill: { value: 1 } } }]);
    const prepared = prepareSubmission({ schema, req: { sets: [{ path: 'title', segments: ['title'], value: 'new' }], mode: 'draft', withRequestExtra: false }, shopId: SHOP });
    assert.deepEqual(prepared.dropped, ['extra_info.ghost', 'extra_info.hiddenKid']);
    assert.deepEqual(prepared.model.extra_info, { value: { a: 1 } });
    assert.deepEqual(Object.keys(prepared.watch.watched), ['node:extra_info', 'node:description'], 'the node the operator replaced is not watched; the others are');
    assert.deepEqual(prepared.watch.watchFields, ['node:extra_info']);
    assert.deepEqual(prepared.watch.expectFields, ['node:description'], 'an action rule that depends on what was set targets it: its change is expected, not a side effect');
    const named = prepareSubmission({ schema, req: { sets: [], mode: 'draft', withRequestExtra: false }, shopId: SHOP, expectMoves: ['title'] });
    assert.deepEqual(named.watch.expectFields, ['node:title'], 'the caller can name nodes whose change is expected too');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round: the boundaries of what is listed, and what is NOT said when it does not apply.

test('lists are cut exactly past five: five rules or five numbers are shown whole, six get the ellipsis / the count', () => {
    const rules = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, type: 'js_handler', content: { dependencies: ['$model.title'], target: '$model.description', fulfill: { value: 1 } } }));
    const model = { title: { value: 'x' }, description: { value: '' } };
    const five = actionWarnings(schemaOf(model, rules(5)), ['title'])[0];
    assert.match(five, /runs 5 of the platform's action rules in the page \(js_handler; ids r0, r1, r2, r3, r4\)/);
    assert.doesNotMatch(five, /…/);
    assert.match(actionWarnings(schemaOf(model, rules(6)), ['title'])[0], /ids r0, r1, r2, r3, r4, …\)/);
    const big = 2 ** 60;
    const withBig = (n) => parseSchema(schemaBody(sourceValues(), { model: { title: { value: 'x' }, brand_id: { value: Array.from({ length: n }, () => big) } }, context: { category_id: '77001' } }), 'form');
    const valuesOf = (n) => new Map([['title', 'x'], ['brand_id', Array.from({ length: n }, () => big)]]);
    assert.equal(unsafeNumberBlockers(withBig(5), valuesOf(5)).length, 5, 'five places: five lines and no "more" line');
    assert.equal(unsafeNumberBlockers(withBig(6), valuesOf(6)).length, 6);
    assert.match(unsafeNumberBlockers(withBig(6), valuesOf(6))[5], /… 1 more number\(s\) like that in the form/);
});

test('the degraded-signature warning is only said when the form carried no edit_sign_info', () => {
    const withInfo = parseSchema(schemaBody(sourceValues()), 'form');
    const ok = prepareSubmission({ schema: withInfo, req: { sets: [], mode: 'draft', withRequestExtra: true }, shopId: SHOP });
    assert.equal(ok.signature.degraded, false);
    assert.doesNotMatch(ok.warnings.join('\n'), /the form carried no edit_sign_info/);
    // setting null where the form holds no value at all warns (absent is not null); where it holds a value, or something else is set, it does not
    const bare = parseSchema(schemaBody(sourceValues(), { model: { title: { value: 'x' }, note: { label: '备注' }, held: { value: 'h' } } }), 'form');
    const warn = (path, value) => prepareSubmission({ schema: bare, req: { sets: [{ path, segments: [path], value }], mode: 'draft', withRequestExtra: false }, shopId: SHOP }).warnings.join('\n');
    assert.match(warn('note', null), /note: the served form holds no value there \(absent is not null\)/);
    assert.doesNotMatch(warn('note', 'v'), /absent is not null/);
    assert.doesNotMatch(warn('held', null), /absent is not null/);
    assert.doesNotMatch(warn('nope', null), /absent is not null/, 'a node the form does not have is a blocker, not this warning');
});

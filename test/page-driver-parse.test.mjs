import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError, EXIT } from '../src/errors.mjs';
import { ACTING_STEP_TYPES, DEFAULT_LIMITS, PRESSABLE_KEYS, STEP_TYPES, actsOnPage, clip, normalizeText, parseSteps, safeLabel, safeToken, selectorProblem } from '../src/page-driver.mjs';

// parseSteps: the whole script is checked BEFORE anything runs; every rejection names the step index.

const GOOD = {
    version: 1, dialog: 'stop', stepTimeoutMs: 5000, totalTimeoutMs: 60000,
    steps: [
        { do: 'wait', ms: 200 },
        { do: 'waitFor', text: '商品', timeoutMs: 3000 },
        { do: 'waitFor', selector: '.modal', gone: true },
        { do: 'waitIdle', quietMs: 300, timeoutMs: 5000 },
        { do: 'click', text: '下架', row: { containing: '1002' }, nth: 0, within: { dialog: true } },
        { do: 'click', selector: 'button.x', synthetic: true, note: 'confirm', dialog: 'dismiss' },
        { do: 'hover', text: '更多', contains: true, within: { selector: '.bar', nth: 1 } },
        { do: 'check', row: { containing: '1001' }, checked: false, nth: 0 },
        { do: 'type', label: '商品ID', value: '123', clear: true },
        { do: 'type', selector: 'input.q', value: '' , clear: true },
        { do: 'press', key: 'Enter' },
        { do: 'scroll', y: 300 },
        { do: 'scroll', text: '底部' },
        { do: 'scroll', selector: '.list', y: -100 },
        { do: 'count', selector: 'tr', expect: 3 },
        { do: 'count', text: 'x', expect: { min: 1, max: 5 } },
        { do: 'count', text: 'y' },
        { do: 'exists', text: 'y', expect: false },
        { do: 'survey' },
        { do: 'survey', scope: { dialog: true }, max: 50 },
        { do: 'survey', scope: { selector: '.a', nth: 0, row: { containing: '7' } } },
    ],
};

function rejects(input, message, stepIndex, opts) {
    let err;
    try { parseSteps(input, opts); } catch (e) { err = e; }
    assert.ok(err, 'a DyError was expected');
    assert.ok(err instanceof DyError);
    assert.equal(err.code, 'USAGE');
    assert.equal(err.exitCode, EXIT.USAGE);
    assert.match(err.message, message);
    if (stepIndex !== undefined) {
        assert.ok(err.problems.some((p) => p.step === stepIndex), `a problem with step ${stepIndex}: ${JSON.stringify(err.problems)}`);
        assert.match(err.message, new RegExp(`step ${stepIndex}\\b`));
    }
    return err;
}
const one = (step) => ({ steps: [step] });

test('a script that uses every step type and option is accepted in the three forms: object, bare array, JSON text', () => {
    const a = parseSteps(GOOD);
    assert.equal(a.steps.length, GOOD.steps.length);
    assert.deepEqual(a.options, { dialog: 'stop', stepTimeoutMs: 5000, totalTimeoutMs: 60000 });
    assert.deepEqual(parseSteps(GOOD.steps).steps, a.steps);
    assert.deepEqual(parseSteps(JSON.stringify(GOOD)), a);
    assert.deepEqual(new Set(a.steps.map((s) => s.do)), new Set(STEP_TYPES), 'the sample covers every step type');
});

test('a parsed script is deeply frozen: what was validated cannot be changed before it runs', () => {
    const { steps, options } = parseSteps(GOOD);
    assert.ok(Object.isFrozen(steps) && Object.isFrozen(options) && Object.isFrozen(steps[4]) && Object.isFrozen(steps[4].row));
    assert.throws(() => { 'use strict'; steps[0].ms = 5; }, TypeError);
});

test('unknown properties never survive parsing: a step keeps only what was validated', () => {
    const { steps } = parseSteps([{ do: 'click', text: 'a', note: 'n' }]);
    assert.deepEqual(steps[0], { do: 'click', text: 'a', note: 'n' });
});

test('an error names every problem with its step index, at most twelve shown, and carries them as data', () => {
    const err = rejects({ steps: [{ do: 'click' }, { do: 'wait', ms: 1 }, { do: 'hover', text: 'a', nth: -1 }, { do: 'press', key: 'F5' }] }, /3 problem\(s\)/);
    assert.deepEqual(err.problems.map((p) => p.step), [0, 2, 3]);
    assert.match(err.message, /step 0 \(click\)/);
    assert.match(err.message, /step 2 \(hover\)/);
    assert.match(err.message, /step 3 \(press\)/);
    assert.match(err.hint, /Nothing was run/);
    const many = { steps: Array.from({ length: 30 }, () => ({ do: 'click' })) };
    const big = rejects(many, /30 problem\(s\)/);
    assert.match(big.message, /and 18 more/);
    assert.equal(big.problems.length, 30);
});

// ---- script level
const SCRIPT_CASES = [
    ['text that is not JSON', '{not json', /not valid JSON/],
    ['a JSON number', '5', /an array of steps or an object/],
    ['a JSON string', '"click"', /an array of steps or an object/],
    ['null', 'null', /an array of steps or an object/],
    ['an empty array', [], /no steps/],
    ['an object without steps', { version: 1 }, /"steps" is required/],
    ['steps that are not an array', { steps: 'x' }, /"steps" must be an array/],
    ['an unknown script property', { steps: [{ do: 'wait', ms: 1 }], retries: 3 }, /unknown script property "retries"/],
    ['a version other than 1', { version: 2, steps: [{ do: 'wait', ms: 1 }] }, /"version" must be 1/],
    ['a dialog policy that does not exist', { dialog: 'always', steps: [{ do: 'wait', ms: 1 }] }, /"dialog" must be one of stop, fail, accept, dismiss/],
    ['a stepTimeoutMs below 100', { stepTimeoutMs: 50, steps: [{ do: 'wait', ms: 1 }] }, /"stepTimeoutMs" must be an integer from 100/],
    ['a stepTimeoutMs above the cap', { stepTimeoutMs: 999999, steps: [{ do: 'wait', ms: 1 }] }, /"stepTimeoutMs" must be an integer from 100 to 60000/],
    ['a totalTimeoutMs that is not an integer', { totalTimeoutMs: 1000.5, steps: [{ do: 'wait', ms: 1 }] }, /"totalTimeoutMs"/],
    ['a totalTimeoutMs above the cap', { totalTimeoutMs: 700000, steps: [{ do: 'wait', ms: 1 }] }, /"totalTimeoutMs" must be an integer from 100 to 600000/],
];
for (const [name, input, re] of SCRIPT_CASES) {
    test(`script level: ${name} is refused`, () => { rejects(input, re); });
}

test('more than 200 steps is refused, exactly 200 is not; the limit can be tightened', () => {
    const steps = (n) => Array.from({ length: n }, () => ({ do: 'wait', ms: 1 }));
    rejects({ steps: steps(201) }, /201 steps: at most 200 are allowed/);
    assert.equal(parseSteps({ steps: steps(200) }).steps.length, 200);
    assert.equal(DEFAULT_LIMITS.maxSteps, 200);
    rejects({ steps: steps(3) }, /at most 2/, undefined, { limits: { maxSteps: 2 } });
});

// ---- step level: shape
test('a step must be an object with a "do" that names a step type', () => {
    rejects({ steps: [null] }, /a step must be an object/, 0);
    rejects({ steps: ['click'] }, /a step must be an object/, 0);
    rejects({ steps: [[]] }, /a step must be an object/, 0);
    rejects({ steps: [{ text: 'a' }] }, /missing "do"/, 0);
    rejects({ steps: [{ do: 5 }] }, /missing "do"/, 0);
    rejects({ steps: [{ do: 'wait', ms: 1 }, { do: 'nope' }] }, /unknown step type "nope"/, 1);
});

for (const kind of ['eval', 'evaluate', 'javascript', 'js', 'exec', 'navigate', 'goto', 'open', 'url', 'reload', 'upload', 'setFiles', 'drag', 'dragTo', 'fetch', 'request', 'cookie', 'screenshot']) {
    test(`there is no "${kind}" step: scripts cannot run JavaScript, navigate, upload, drag or send a request`, () => {
        const err = rejects(one({ do: kind, code: '1+1', url: 'https://x.test/', file: '/etc/hosts' }), /unknown step type/, 0);
        assert.match(err.message, /known: wait, waitFor, waitIdle, click, hover, check, type, press, scroll, count, exists, survey/);
    });
}

const PROPERTY_CASES = [
    ['a property of another step type: y on a click', { do: 'click', text: 'a', y: 5 }, /unknown property "y"/],
    ['a property of another step type: value on a click', { do: 'click', text: 'a', value: 'v' }, /unknown property "value"/],
    ['text on a type step (it takes a label)', { do: 'type', text: 'a', value: 'v' }, /unknown property "text"/],
    ['label on a click', { do: 'click', label: 'a' }, /unknown property "label"/],
    ['selector on a check (it takes a row)', { do: 'check', selector: 'input', row: { containing: '1' } }, /unknown property "selector"/],
    ['synthetic on a hover', { do: 'hover', text: 'a', synthetic: true }, /unknown property "synthetic"/],
    ['an invented property', { do: 'click', text: 'a', colour: 'red' }, /unknown property "colour"/],
    ['a property that would smuggle code', { do: 'click', text: 'a', script: 'alert(1)' }, /unknown property "script"/],
    ['__proto__', JSON.parse('{"do":"click","text":"a","__proto__":{"x":1}}'), /unknown property "__proto__"/],
    ['ms on a waitFor', { do: 'waitFor', text: 'a', ms: 5 }, /unknown property "ms"/],
    ['y on a press', { do: 'press', key: 'Enter', y: 10 }, /unknown property "y"/],
    ['contains on a check', { do: 'check', row: { containing: '1' }, contains: true }, /unknown property "contains"/],
];
for (const [name, step, re] of PROPERTY_CASES) {
    test(`unknown property: ${name}`, () => { rejects(one({ do: 'wait', ms: 1 }) && { steps: [{ do: 'wait', ms: 1 }, step] }, re, 1); });
}

const TYPE_CASES = [
    ['text that is a number', { do: 'click', text: 5 }, /"text" must be a string/],
    ['text that is blank', { do: 'click', text: '   ' }, /"text" must not be empty/],
    ['text that is too long', { do: 'click', text: 'x'.repeat(201) }, /"text" is longer than 200/],
    ['a selector that is empty', { do: 'click', selector: '' }, /"selector" must be a non-empty string/],
    ['a selector that is not a string', { do: 'click', selector: ['a'] }, /"selector" must be a non-empty string/],
    ['a selector with an unclosed bracket', { do: 'click', selector: 'a[href' }, /"selector" has unbalanced brackets/],
    ['a selector with an unbalanced parenthesis', { do: 'click', selector: 'li:not(.a' }, /"selector" has unbalanced/],
    ['a selector with an unclosed quote', { do: 'click', selector: 'a[title="x]' }, /"selector" has an unclosed quote/],
    ['a selector with a control character', { do: 'click', selector: 'a\u0000b' }, /"selector" has control characters/],
    ['nth below zero', { do: 'click', text: 'a', nth: -1 }, /"nth" must be at least 0/],
    ['nth that is a fraction', { do: 'click', text: 'a', nth: 1.5 }, /"nth" must be an integer/],
    ['nth that is a string', { do: 'click', text: 'a', nth: '1' }, /"nth" must be an integer/],
    ['nth that is huge', { do: 'click', text: 'a', nth: 5000 }, /"nth" must be at most 1000/],
    ['contains that is not boolean', { do: 'click', text: 'a', contains: 'yes' }, /"contains" must be true or false/],
    ['contains with a selector', { do: 'click', selector: 'a', contains: true }, /"contains" goes with text or label/],
    ['synthetic that is a number', { do: 'click', text: 'a', synthetic: 1 }, /"synthetic" must be true or false/],
    ['timeoutMs below 100', { do: 'click', text: 'a', timeoutMs: 50 }, /"timeoutMs" must be at least 100/],
    ['timeoutMs above the cap', { do: 'click', text: 'a', timeoutMs: 999999 }, /"timeoutMs" must be at most 60000/],
    ['timeoutMs that is a string', { do: 'click', text: 'a', timeoutMs: '5000' }, /"timeoutMs" must be an integer/],
    ['a step dialog policy that does not exist', { do: 'click', text: 'a', dialog: 'ignore' }, /"dialog" must be one of/],
    ['a note that is too long', { do: 'click', text: 'a', note: 'n'.repeat(61) }, /"note" is longer than 60/],
    ['a note with a control character', { do: 'click', text: 'a', note: 'a\nb' }, /"note" must not contain control characters/],
    ['wait without ms', { do: 'wait' }, /"ms" is required/],
    ['wait with a negative ms', { do: 'wait', ms: -5 }, /"ms" must be at least 0/],
    ['wait above the cap (30 s)', { do: 'wait', ms: 40000 }, /"ms" must be at most 30000/],
    ['wait with a string ms', { do: 'wait', ms: '5' }, /"ms" must be an integer/],
    ['waitFor gone that is not boolean', { do: 'waitFor', text: 'a', gone: 'no' }, /"gone" must be true or false/],
    ['waitIdle quietMs below 50', { do: 'waitIdle', quietMs: 10 }, /"quietMs" must be at least 50/],
    ['waitIdle quietMs above 10 s', { do: 'waitIdle', quietMs: 20000 }, /"quietMs" must be at most 10000/],
    ['check checked that is not boolean', { do: 'check', row: { containing: '1' }, checked: 'yes' }, /"checked" must be true or false/],
    ['type without a value', { do: 'type', label: 'a' }, /"value" is required/],
    ['type with a numeric value', { do: 'type', label: 'a', value: 5 }, /"value" must be a string/],
    ['type with a line break in the value', { do: 'type', label: 'a', value: 'a\nb' }, /"value" must not contain control characters or line breaks/],
    ['type with a tab in the value', { do: 'type', label: 'a', value: 'a\tb' }, /control characters/],
    ['type with a value that is too long', { do: 'type', label: 'a', value: 'v'.repeat(501) }, /"value" is longer than 500/],
    ['type with nothing to type and nothing to clear', { do: 'type', label: 'a', value: '' }, /set "clear": true/],
    ['type clear that is not boolean', { do: 'type', label: 'a', value: 'v', clear: 1 }, /"clear" must be true or false/],
    ['press without a key', { do: 'press' }, /"key" is required/],
    ['press with a key that is not allowed (F5 would reload)', { do: 'press', key: 'F5' }, /"key" must be one of Enter, Escape, Tab, ArrowUp/],
    ['press with a modifier chord', { do: 'press', key: 'Control+a' }, /"key" must be one of/],
    ['press with the wrong case', { do: 'press', key: 'enter' }, /"key" must be one of/],
    ['scroll y that is a fraction', { do: 'scroll', y: 1.5 }, /"y" must be an integer/],
    ['scroll y beyond the cap', { do: 'scroll', y: 90000 }, /"y" must be at most 50000/],
    ['count expect below zero', { do: 'count', text: 'a', expect: -1 }, /"expect" must be a count/],
    ['count expect that is a string', { do: 'count', text: 'a', expect: '3' }, /"expect" must be a count/],
    ['count expect object without min or max', { do: 'count', text: 'a', expect: {} }, /"expect" needs min or max/],
    ['count expect object with min above max', { do: 'count', text: 'a', expect: { min: 5, max: 2 } }, /"expect.min" is greater than "expect.max"/],
    ['count expect object with an unknown key', { do: 'count', text: 'a', expect: { min: 1, exactly: 2 } }, /unknown property "exactly" in expect/],
    ['count expect object with a negative bound', { do: 'count', text: 'a', expect: { min: -1 } }, /must be integers of at least 0/],
    ['exists without expect', { do: 'exists', text: 'a' }, /"expect" is required/],
    ['exists with a non-boolean expect', { do: 'exists', text: 'a', expect: 1 }, /"expect" must be true or false/],
    ['survey max of zero', { do: 'survey', max: 0 }, /"max" must be at least 1/],
    ['survey max above the cap', { do: 'survey', max: 301 }, /"max" must be at most 300/],
    ['survey with an empty scope', { do: 'survey', scope: {} }, /scope needs a selector or dialog: true/],
    ['survey with a scope that is a string', { do: 'survey', scope: '.a' }, /"scope" must be an object/],
    ['survey scope with an unknown key', { do: 'survey', scope: { selector: '.a', deep: true } }, /unknown property "deep" in scope/],
];
for (const [name, step, re] of TYPE_CASES) {
    test(`step validation: ${name} is refused with its index`, () => { rejects({ steps: [{ do: 'wait', ms: 1 }, { do: 'wait', ms: 1 }, step] }, re, 2); });
}

// ---- targets
const TARGET_CASES = [
    ['click', { do: 'click' }, /needs selector or text/],
    ['hover', { do: 'hover' }, /needs selector or text/],
    ['waitFor', { do: 'waitFor' }, /needs selector or text/],
    ['count', { do: 'count' }, /needs selector or text/],
    ['exists', { do: 'exists', expect: true }, /needs selector or text/],
    ['type', { do: 'type', value: 'v' }, /needs selector or label/],
    ['scroll', { do: 'scroll' }, /needs selector, text, row, within or y/],
    ['click with only a row', { do: 'click', row: { containing: '1' } }, /needs selector or text/],
];
for (const [name, step, re] of TARGET_CASES) {
    test(`missing target: ${name} without one is refused`, () => { rejects({ steps: [step] }, re, 0); });
}
test('a check without a row is refused: the row is its target', () => {
    rejects({ steps: [{ do: 'check' }] }, /"row" is required/, 0);
});
test('two targets are exclusive: selector and text, selector and label, text and label', () => {
    rejects({ steps: [{ do: 'click', selector: 'a', text: 'b' }] }, /selector and text are exclusive/, 0);
    rejects({ steps: [{ do: 'type', selector: 'a', label: 'b', value: 'v' }] }, /selector and label are exclusive/, 0);
    rejects({ steps: [{ do: 'scroll', selector: 'a', text: 'b' }] }, /exclusive/, 0);
});
test('a scroll may be narrowed by a row or a container alone, but nth needs a selector or text to index', () => {
    assert.equal(parseSteps([{ do: 'scroll', row: { containing: '1' } }]).steps.length, 1);
    assert.equal(parseSteps([{ do: 'scroll', within: { dialog: true }, y: 200 }]).steps.length, 1);
    rejects({ steps: [{ do: 'scroll', y: 5, nth: 1 }] }, /"nth" needs a selector or text/, 0);
});

const ROW_CASES = [
    ['a string', 'r1', /"row" must be an object like/],
    ['an empty object', {}, /"row.containing" must be a non-empty string/],
    ['an empty text', { containing: '' }, /"row.containing" must be a non-empty string/],
    ['a numeric text (ids are text)', { containing: 1002 }, /"row.containing" must be a non-empty string/],
    ['an unknown key', { containing: '1', index: 2 }, /unknown property "index" in row/],
    ['a text that is too long', { containing: 'x'.repeat(201) }, /longer than 200/],
];
for (const [name, row, re] of ROW_CASES) {
    test(`row: ${name} is refused`, () => { rejects({ steps: [{ do: 'click', text: 'a', row }] }, re, 0); });
}

const WITHIN_CASES = [
    ['a string', '.modal', /"within" must be an object/],
    ['an empty object', {}, /within needs a selector or dialog: true/],
    ['dialog: false', { dialog: false }, /"within.dialog" must be true/],
    ['a selector and dialog together', { selector: '.a', dialog: true }, /selector and dialog are exclusive/],
    ['nth without a selector', { dialog: true, nth: 0 }, /"within.nth" goes with a selector/],
    ['an unknown key', { selector: '.a', deep: 1 }, /unknown property "deep" in within/],
    ['an unbalanced selector', { selector: '.a[' }, /"within.selector" has unbalanced/],
    ['a row inside within (only survey scopes take one)', { selector: '.a', row: { containing: '1' } }, /unknown property "row" in within/],
];
for (const [name, within, re] of WITHIN_CASES) {
    test(`within: ${name} is refused`, () => { rejects({ steps: [{ do: 'click', text: 'a', within }] }, re, 0); });
}

// ---- the helpers the validation and the output filter are made of
test('normalizeText: whitespace collapsed, nbsp and full-width space are spaces, zero-width characters vanish, a space between two Han characters is ignored', () => {
    assert.equal(normalizeText('  a \n\t b c　d  '), 'a b c d');
    assert.equal(normalizeText('确 定'), '确定');
    assert.equal(normalizeText('确 定'), '确定');
    assert.equal(normalizeText('确　定'), '确定');
    assert.equal(normalizeText('a​b'), 'ab');
    assert.equal(normalizeText('取 消 订 单'), '取消订单');
    assert.equal(normalizeText('OK 确定'), 'OK 确定', 'a Latin word keeps its space');
    assert.equal(normalizeText('确 OK'), '确 OK');
    assert.equal(normalizeText(null), '');
});

test('safeLabel: at most 12 characters, a letter in it, no long number; anything else is dropped', () => {
    assert.equal(safeLabel('下架'), '下架');
    assert.equal(safeLabel('批量下架商品操作按钮三十一'), undefined, '13 characters is over the limit');
    assert.equal(safeLabel('批量下架商品操作按钮三十'), '批量下架商品操作按钮三十', '12 characters is the limit');
    assert.equal(safeLabel('123456'), undefined);
    assert.equal(safeLabel('¥19.9'), undefined);
    assert.equal(safeLabel('12.5%'), undefined);
    assert.equal(safeLabel('--'), undefined);
    assert.equal(safeLabel('库存 12345'), undefined, 'an id-like number inside a label');
    assert.equal(safeLabel('第2页'), '第2页');
    assert.equal(safeLabel('  确 定 '), '确定');
    assert.equal(safeLabel(''), undefined);
    assert.equal(safeLabel(undefined), undefined);
    assert.equal(safeLabel('😀😀'), undefined, 'no letter');
});

test('safeToken and clip', () => {
    assert.equal(safeToken('ant-btn_x1'), 'ant-btn_x1');
    assert.equal(safeToken('1abc'), undefined);
    assert.equal(safeToken('a b'), undefined);
    assert.equal(safeToken('商品'), undefined);
    assert.equal(safeToken('x'.repeat(33)), undefined);
    assert.equal(safeToken(5), undefined);
    assert.equal(clip('abc', 5), 'abc');
    assert.equal(clip('abcdef', 5), 'abcde…');
    assert.equal(clip('a\nb\u0000c', 20), 'a b c');
    assert.equal(clip('商品标题商品标题', 4), '商品标题…');
});

test('selectorProblem: brackets, parentheses, quotes and control characters — escapes and quoted brackets are fine', () => {
    assert.equal(selectorProblem('a[href="x]"]'), null);
    assert.equal(selectorProblem('li:not(.a):nth-child(2)'), null);
    assert.equal(selectorProblem('.a\\[b'), null);
    assert.match(selectorProblem('a[b'), /unbalanced/);
    assert.match(selectorProblem('a)'), /unbalanced/);
    assert.match(selectorProblem('a[b)]'), /unbalanced/);
    assert.match(selectorProblem('a"b'), /quote/);
    assert.match(selectorProblem('a\nb'), /control/);
});

test('the pressable keys are Enter, Escape, Tab and the arrows — nothing with a modifier, nothing that reloads or closes', () => {
    assert.deepEqual([...PRESSABLE_KEYS].sort(), ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'Enter', 'Escape', 'Tab']);
});

// ---- which scripts act on the page (they need an interception that fails every write; the others do not)
test('actsOnPage: a script that clicks, hovers, ticks, types, presses or scrolls acts on the page; one that only waits, waits for, counts, asks or surveys does not', () => {
    assert.deepEqual([...ACTING_STEP_TYPES], ['click', 'hover', 'check', 'type', 'press', 'scroll']);
    const one = {
        click: { do: 'click', text: '甲' }, hover: { do: 'hover', text: '甲' }, check: { do: 'check', row: { containing: '1' } }, type: { do: 'type', selector: '#q', value: 'v' },
        press: { do: 'press', key: 'Enter' }, scroll: { do: 'scroll', y: 10 },
    };
    for (const [name, step] of Object.entries(one)) assert.equal(actsOnPage(parseSteps([step])), true, name);
    const watching = [{ do: 'wait', ms: 5 }, { do: 'waitFor', text: '甲' }, { do: 'waitIdle' }, { do: 'count', text: '甲' }, { do: 'exists', text: '甲', expect: true }, { do: 'survey' }];
    for (const step of watching) assert.equal(actsOnPage(parseSteps([step])), false, step.do);
    assert.equal(actsOnPage(parseSteps(watching)), false);
    assert.equal(actsOnPage(parseSteps([...watching, one.press])), true, 'one acting step anywhere is enough');
    assert.equal(actsOnPage(watching), false, 'a bare array of steps');
    assert.equal(actsOnPage([...watching, one.click]), true);
    for (const v of [undefined, null, {}, { steps: 'x' }, 7]) assert.equal(actsOnPage(v), false, String(v));
    // every step type is one or the other
    assert.deepEqual(STEP_TYPES.filter((t) => !ACTING_STEP_TYPES.includes(t)).sort(), ['count', 'exists', 'survey', 'wait', 'waitFor', 'waitIdle']);
});

// ---- review round: F12 (a step type that is an inherited property name), S09 (an object that only inherits its properties)
test('F12: a step type that is the name of an inherited property (constructor, __proto__, toString, …) is an unknown step type — a USAGE error with the step index, never a TypeError', async () => {
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__']) {
        let err;
        try { parseSteps([{ do: 'wait', ms: 1 }, { do: name }]); } catch (e) { err = e; }
        assert.ok(err instanceof DyError, `${name}: ${err}`);
        assert.equal(err.code, 'USAGE');
        assert.match(err.message, /step 1 .*unknown step type/, name);
        assert.equal(err.exitCode, EXIT.USAGE);
    }
    // what the offline check tool prints for such a script is the same sentence, not "spec.keys is not iterable"
    const { main: checkMain } = await import('../tools/driver-check.mjs');
    const errs = [];
    const code = checkMain(['s.json'], { out: () => {}, err: (x) => errs.push(x), readFile: () => '[{"do":"constructor"}]', stat: () => ({ isFile: () => true, size: 30 }) });
    assert.equal(code, 2);
    assert.match(errs.join(''), /step 0 \(constructor\): unknown step type "constructor"/);
    assert.doesNotMatch(errs.join(''), /iterable/);
});

test('S09: an object that only inherits its properties is not a step; nor is one that inherits its script properties', () => {
    assert.throws(() => parseSteps([Object.create({ do: 'wait', ms: 10 })]), /step must be an object/);
    assert.throws(() => parseSteps(Object.create({ steps: [{ do: 'wait', ms: 1 }] })), /array of steps or an object/);
});

test('F09: a press may name the element the key is for — by selector or text, narrowed by row, within, nth, contains — and have its own time; narrowing alone names nothing', () => {
    const ok = parseSteps([
        { do: 'press', key: 'Enter' },
        { do: 'press', key: 'Enter', text: '确定', within: { dialog: true } },
        { do: 'press', key: 'Enter', selector: '.ant-btn-primary', nth: 0, timeoutMs: 2000 },
        { do: 'press', key: 'Tab', text: '更多', contains: true, row: { containing: '1001' } },
    ]);
    assert.equal(ok.steps.length, 4);
    assert.equal(ok.steps[1].text, '确定');
    assert.equal(ok.steps[2].timeoutMs, 2000);
    for (const step of [{ do: 'press', key: 'Enter', nth: 1 }, { do: 'press', key: 'Enter', row: { containing: '1' } }, { do: 'press', key: 'Enter', within: { dialog: true } }]) {
        rejects({ steps: [step] }, /a press names its element by selector or text/, 0);
    }
    rejects({ steps: [{ do: 'press', key: 'Enter', contains: true }] }, /"contains" goes with text or label/, 0);
    rejects({ steps: [{ do: 'press', key: 'Enter', selector: 'a', text: 'b' }] }, /exclusive/, 0);
    rejects({ steps: [{ do: 'press', key: 'Enter', label: 'a' }] }, /unknown property "label"/, 0);
    rejects({ steps: [{ do: 'press', key: 'Enter', text: 'a', timeoutMs: 10 }] }, /"timeoutMs" must be at least 100/, 0);
    assert.equal(actsOnPage(ok), true);
});

test('S13: the dialog policies are exactly stop, fail, accept, dismiss — nothing else is a policy', async () => {
    const { DIALOG_POLICIES } = await import('../src/page-driver.mjs');
    assert.deepEqual([...DIALOG_POLICIES], ['stop', 'fail', 'accept', 'dismiss']);
    assert.throws(() => parseSteps([{ do: 'click', text: 'x', dialog: 'anything' }]), /dialog/);
    assert.throws(() => parseSteps({ dialog: 'ignore', steps: [{ do: 'wait', ms: 1 }] }), /"dialog" must be one of stop, fail, accept, dismiss/);
});

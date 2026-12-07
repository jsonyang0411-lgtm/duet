import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    ASSIST_SCENES, BOOST_SHAPE_KEYS, BUDGET_MIN_UNITS, LIVE_RAISE_DATASET, LIVE_RAISE_METRICS, LIVE_RAISE_METRIC_META, LIVE_RAISE_MODULE_ID, LIVE_RAISE_PAGE_SIZE, OPT_FINISH, PATHS, SCENE_RAISE,
    assistOf, assistShape, beijingNowText, boostShape, checkTaskName, createBody, createFlagWarning, finishBody, finishFlagWarning, interfereAnswer, interfereBody, interfereEntry,
    liveRaiseListBody, liveRaisePage, parseBoostBudget, parseBoostDuration, parseListTime, readPost, secondsBetween, taskOf, unitsYuan, windowContains,
} from '../src/commands/qianchuan/boost-common.mjs';
import { endedRaiseRow, raiseStats, taskEntry } from './qianchuan-boost-helpers.mjs';

// The pure parts of the 一键起量 commands: what the operator gives (yuan, hours, a name), the two request bodies the plan table's own code builds, the readers of the detail's
// assistTaskInfoMap and of the 起量任务 list (their contract checks), and the two gates. Every id, name and number here is made up.

const usage = (fn, pattern, label) => assert.throws(fn, (e) => e.exitCode === 2 && pattern.test(`${e.message} ${e.hint ?? ''}`), label);

test('the evidence constants are the front end\'s own: scene ROI2Raise 1, optType Frozen 6 for 结束调控, the minimum budget 100 yuan', () => {
    assert.deepEqual(ASSIST_SCENES, { ROI2Raise: 1, MaterialHeat: 2, GrabFirstScreen: 3, SearchAfterFeed: 6 });
    assert.equal(SCENE_RAISE, 1);
    assert.equal(OPT_FINISH, 6);
    assert.equal(BUDGET_MIN_UNITS, 10000000, '100 yuan in 1/100000 yuan');
    assert.equal(PATHS.create, '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task');
    assert.equal(PATHS.operation, '/ad/api/pmc/v1/batch_update_operation');
    assert.equal(PATHS.nameExists, '/ad/api/creation/v1/ad/isOrderNameExist');
    assert.equal(PATHS.checkText, '/ad/api/creation/v1/material/check-text');
    assert.equal(PATHS.interfereList, '/ad/api/data/agw/uni/prom/get-ad-lab-interfere-list');
});

test('parseBoostBudget: the page\'s rules — at most two decimals, at least 100 yuan (the check is "< 100"), exact units; sign, unit, exponent, spaces, leading zeros are refused', () => {
    assert.deepEqual(parseBoostBudget('100'), { units: 10000000, unitsText: '10000000', text: '100' }, '100 itself passes: the page errors only when budget - 100 < 0');
    assert.deepEqual(parseBoostBudget('123.45'), { units: 12345000, unitsText: '12345000', text: '123.45' });
    assert.equal(parseBoostBudget('100.10').text, '100.1');
    assert.equal(parseBoostBudget('100.01').units, 10001000, 'exact: a float product would give 10000999.999…');
    assert.equal(parseBoostBudget('999999999.99').units, 99999999999000);
    assert.equal(parseBoostBudget(250).units, 25000000, 'a JSON number is its shortest text');
    for (const bad of ['99.99', '99', '0', '0.5', '-100', '+100', ' 100', '100 ', ' 12 ', '1e3', '1E3', '100.001', '100.', '.5', '0100', '1,000', '100元', 'abc', '', undefined, '1000000000']) {
        usage(() => parseBoostBudget(bad), /--budget/, JSON.stringify(bad));
    }
    for (const bad of [99.99, 0.1 + 0.2, NaN, Infinity, 1e21, true, null, {}, []]) usage(() => parseBoostBudget(bad), /--budget|must be/, String(bad));
    usage(() => parseBoostBudget(undefined), /is required/, 'missing');
    usage(() => parseBoostBudget('50'), /below 100 yuan.*预算需大于100元/s, 'the page\'s own words');
    usage(() => parseBoostBudget('x', 'agreement budget'), /agreement budget/, 'the label is used');
});

test('parseBoostDuration: 0.5 to 24 hours in steps of 0.5, exact seconds; quarter hours, 0, 24.5, exponents, leading zeros, spaces and signs are refused', () => {
    for (const [value, seconds, text] of [['0.5', 1800, '0.5'], ['1', 3600, '1'], ['1.0', 3600, '1'], ['1.5', 5400, '1.5'], ['2', 7200, '2'], ['12.5', 45000, '12.5'], ['23.5', 84600, '23.5'], ['24', 86400, '24'], ['24.0', 86400, '24']]) {
        assert.deepEqual(parseBoostDuration(value), { halfHours: seconds / 1800, seconds, text }, value);
    }
    assert.equal(parseBoostDuration(3).seconds, 10800, 'a JSON number');
    assert.equal(parseBoostDuration(0.5).seconds, 1800);
    for (const bad of ['0', '0.0', '0.25', '0.4', '0.6', '1.25', '1.50', '24.5', '25', '48', '100', '01', '00.5', '1e1', '1E1', ' 1', '1 ', '-1', '+1', '.5', '1.', '', 'abc', '1h', '１']) {
        usage(() => parseBoostDuration(bad), /--duration/, JSON.stringify(bad));
    }
    for (const bad of [0, 24.5, 0.25, NaN, Infinity, -1, true, null, {}, []]) usage(() => parseBoostDuration(bad), /--duration|must be/, String(bad));
    usage(() => parseBoostDuration(undefined), /is required/, 'missing');
    usage(() => parseBoostDuration('25'), /between 0.5 and 24 hours.*调控时长范围0.5-24小时/s, 'the page\'s own words');
    usage(() => parseBoostDuration('1.25'), /调控时长需为0.5的整数倍/, 'the page\'s own words for a step');
});

test('checkTaskName: the page\'s rules — not empty, trimmed, weight at most 100 (a Chinese character counts 2), no emoji, no control character', () => {
    assert.equal(checkTaskName('测试起量'), '测试起量');
    assert.equal(checkTaskName('a'.repeat(100)), 'a'.repeat(100), 'weight 100 passes');
    assert.equal(checkTaskName('中'.repeat(50)), '中'.repeat(50), '50 Chinese characters weigh 100');
    assert.equal(checkTaskName('中'.repeat(49) + 'ab'), '中'.repeat(49) + 'ab');
    assert.equal(checkTaskName('中！，。；：（）？'), '中！，。；：（）？', 'the full-width punctuation weighs 2 each');
    usage(() => checkTaskName('a'.repeat(101)), /weighted length 101 > 100/, '101');
    usage(() => checkTaskName('中'.repeat(51)), /weighted length 102 > 100.*任务名称不超过50个字/s, '51 Chinese characters');
    usage(() => checkTaskName('中'.repeat(50) + 'a'), /weighted length 101/, 'the weights add');
    usage(() => checkTaskName(undefined), /is required/, 'missing');
    usage(() => checkTaskName(''), /is empty.*请输入任务名称/s, 'empty');
    usage(() => checkTaskName('   '), /is empty/, 'only spaces');
    usage(() => checkTaskName(' a'), /leading or trailing spaces/, 'leading');
    usage(() => checkTaskName('a '), /leading or trailing spaces/, 'trailing');
    usage(() => checkTaskName('a\nb'), /control character/, 'a line break');
    usage(() => checkTaskName('a\tb'), /control character/, 'a tab');
    usage(() => checkTaskName('起量😀'), /emoji.*禁止输入emoji表情/s, 'an emoji');
    usage(() => checkTaskName('a❤️b'), /emoji/, 'a symbol with the emoji selector');
    usage(() => checkTaskName(12345), /must be text/, 'a number');
    usage(() => checkTaskName({}), /must be text/, 'an object');
});

test('createBody is the body the modal builds for scene ROI2Raise on a 推商品 plan: the page\'s keys in the page\'s order, nothing else — no aavid, no SmartBidType (the 追投方式 choice is invisible for a 推商品 ROI2Raise), no ExternalAction / EcpRoi2Goal / InterfereType / Bid / MaterialState', () => {
    const body = createBody({ planId: '1000000000000000001', marGoal: 1, budgetUnits: 12345000, durationSeconds: 5400, name: '测试起量' });
    assert.deepEqual(body, { MarGoal: 1, PrimaryAID: '1000000000000000001', Scene: 1, Budget: 12345000, Duration: 5400, Name: '测试起量' });
    assert.deepEqual(Object.keys(body), ['MarGoal', 'PrimaryAID', 'Scene', 'Budget', 'Duration', 'Name'], 'the order of the form\'s own object, the visible fields only');
    assert.equal(typeof body.PrimaryAID, 'string', 'the row\'s id is text');
    for (const k of ['aavid', 'SmartBidType', 'ExternalAction', 'DeepExternalAction', 'EcpRoi2Goal', 'InterfereType', 'Bid', 'Mids', 'VideoLegoMids', 'AggregateCids', 'Audience', 'ItemCeilingWordsMap']) assert.ok(!Object.hasOwn(body, k), k);
    assert.throws(() => createBody({ planId: 1000000000000000001, marGoal: 1, budgetUnits: 1, durationSeconds: 1, name: 'x' }), /planId must be an id as text/);
    assert.throws(() => createBody({ planId: '0', marGoal: 1, budgetUnits: 1, durationSeconds: 1, name: 'x' }), /planId/);
    assert.throws(() => createBody({ planId: '1', marGoal: 1.5, budgetUnits: 1, durationSeconds: 1, name: 'x' }), /whole numbers/);
    assert.throws(() => createBody({ planId: '1', marGoal: 1, budgetUnits: 0, durationSeconds: 1, name: 'x' }), /whole numbers/);
    assert.throws(() => createBody({ planId: '1', marGoal: 1, budgetUnits: 1, durationSeconds: -1, name: 'x' }), /whole numbers/);
    assert.throws(() => createBody({ planId: '1', marGoal: 1, budgetUnits: 2 ** 53, durationSeconds: 1, name: 'x' }), /whole numbers/);
    assert.throws(() => createBody({ planId: '1', marGoal: 1, budgetUnits: 1, durationSeconds: 1, name: '' }), /name must be text/);
});

test('finishBody is what 「结束调控」 sends: the TASK\'s id as an Ad object (type 1) and optType 6 (Frozen) — neither Pause (2) nor Delete (3)', () => {
    assert.deepEqual(finishBody('2000000000000000101'), { objects: [{ objectID: '2000000000000000101', type: 1 }], optType: 6 });
    assert.notEqual(finishBody('1').optType, 2, 'not a pause');
    assert.notEqual(finishBody('1').optType, 3, 'not a delete');
    assert.throws(() => finishBody(2000000000000000101), /taskId must be an id as text/);
    assert.throws(() => finishBody('abc'), /taskId/);
    assert.throws(() => finishBody(''), /taskId/);
});

test('readPost is a plain account-in-the-query POST read: no write headers, the account in the query only, never in the body', () => {
    const r = readPost({ aavid: '9300000000000001', gfversion: '1.0.0.1' }, '/x/y', { a: 1 });
    assert.equal(r.method, 'POST');
    assert.match(r.url, /^https:\/\/qianchuan\.jinritemai\.com\/x\/y\?aavid=9300000000000001&gfversion=1\.0\.0\.1$/);
    assert.equal(r.body, JSON.stringify({ a: 1 }));
    assert.ok(!/aavid/.test(r.body));
    assert.ok(!Array.isArray(r.headers) || !r.headers.some(([k]) => /^qc-/i.test(k)), 'a read carries no request-layer signature');
});

test('taskOf reads one scene entry as the page does: a TASK carries an id; every other field is checked only when present and of the page\'s type, and a wrong type is SCHEMA_MISMATCH', () => {
    const t = taskOf(taskEntry(), 'x');
    assert.deepEqual(
        { ...t, operation: Object.keys(t.operation) },
        { isTask: true, id: '2000000000000000101', name: '测试起量任务', budgetUnits: '23450000', startTime: '1790000000', endTime: '1790005400', showStatus: 2, operation: ['pause', 'finish', 'statistics'] },
    );
    assert.deepEqual(t.operation.finish, { visible: true, editable: true, reason: null }, 'an empty reason is no reason');
    // an entry without an id is the tool's state, not a task
    const state = taskOf({ showStatus: 1, operation: { create: { visible: true, editable: false, reason: '无法再创建' } } }, 'x');
    assert.equal(state.isTask, false);
    assert.equal(state.id, null);
    assert.deepEqual(state.operation.create, { visible: true, editable: false, reason: '无法再创建' });
    // numbers: a whole-number id, budget and times are read as digits
    const numeric = taskOf({ id: 2000000000000000, budget: 100000, startTime: 1790000000, endTime: 1790000100 }, 'x');
    assert.deepEqual([numeric.id, numeric.budgetUnits, numeric.startTime, numeric.endTime], ['2000000000000000', '100000', '1790000000', '1790000100']);
    // an entry of nothing but an id is a task
    assert.equal(taskOf({ id: '5' }, 'x').isTask, true);
    const bad = (entry, pattern) => assert.throws(() => taskOf(entry, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && pattern.test(e.message), JSON.stringify(entry));
    bad(null, /not an object/);
    bad([], /not an object/);
    bad('x', /not an object/);
    bad({ id: 'abc' }, /"id" is text that is not an id/);
    bad({ id: 2 ** 60 }, /not a safe whole number/);
    bad({ id: true }, /"id" is a boolean/);
    bad({ id: '1', name: 7 }, /"name" is not text/);
    bad({ id: '1', budget: 'many' }, /"budget" is not digits/);
    bad({ id: '1', budget: -5 }, /"budget" is not digits/);
    bad({ id: '1', budget: 1.5 }, /"budget" is not digits/);
    bad({ id: '1', startTime: 'soon' }, /"startTime" is not digits/);
    bad({ id: '1', endTime: [] }, /"endTime" is not digits/);
    bad({ id: '1', showStatus: '1' }, /"showStatus" is not a whole number/);
    bad({ id: '1', operation: [] }, /"operation" is not an object/);
    bad({ id: '1', operation: { finish: 'yes' } }, /"operation.finish" is not an object/);
    bad({ id: '1', operation: { finish: { visible: 'yes' } } }, /"operation.finish.visible" is not true\/false/);
    bad({ id: '1', operation: { finish: { editable: 1 } } }, /"operation.finish.editable" is not true\/false/);
    bad({ id: '1', operation: { finish: { reason: 5 } } }, /"operation.finish.reason" is not text/);
});

test('taskOf never reads the prototype: operation keys and the entry itself are looked up as own properties', () => {
    const entry = JSON.parse('{"id":"7","operation":{"__proto__":{"visible":false},"constructor":{"visible":false},"toString":{"visible":false},"finish":{"visible":true}}}');
    const t = taskOf(entry, 'x');
    assert.deepEqual(Object.keys(t.operation), ['finish'], 'only the operation names the page knows');
    assert.equal(Object.getPrototypeOf(t.operation), Object.prototype);
    assert.equal(finishFlagWarning(t), null);
    assert.equal(finishFlagWarning({ operation: {} }), null, 'an entry with no finish flag warns of nothing');
});

test('assistOf: no map is "no map"; a map that is not an object is SCHEMA_MISMATCH; scene 1 is a task only with an id, otherwise the tool\'s state; scenes and prototype keys', () => {
    assert.deepEqual(assistOf({}, 'x'), { mapSeen: false, raise: null, raiseState: null, scenes: [] });
    assert.deepEqual(assistOf({ assistTaskInfoMap: null }, 'x'), { mapSeen: false, raise: null, raiseState: null, scenes: [] });
    assert.deepEqual(assistOf(undefined, 'x'), { mapSeen: false, raise: null, raiseState: null, scenes: [] });
    const withTask = assistOf({ assistTaskInfoMap: { 1: taskEntry(), 3: { showStatus: 1 } } }, 'x');
    assert.equal(withTask.mapSeen, true);
    assert.equal(withTask.raise.id, '2000000000000000101');
    assert.deepEqual(withTask.scenes, ['1', '3']);
    const onlyState = assistOf({ assistTaskInfoMap: { 1: { showStatus: 1, operation: { create: { visible: true, editable: true } } } } }, 'x');
    assert.equal(onlyState.raise, null);
    assert.equal(onlyState.raiseState.showStatus, 1);
    const otherScene = assistOf({ assistTaskInfoMap: { 2: taskEntry({ id: '9' }) } }, 'x');
    assert.equal(otherScene.raise, null, 'a task of another scene is not the 一键起量');
    assert.deepEqual(otherScene.scenes, ['2']);
    const empty = assistOf({ assistTaskInfoMap: {} }, 'x');
    assert.deepEqual(empty, { mapSeen: true, raise: null, raiseState: null, scenes: [] });
    const proto = assistOf(JSON.parse('{"assistTaskInfoMap":{"__proto__":{"id":"5"},"constructor":{"id":"6"},"1":{"id":"7"}}}'), 'x');
    assert.equal(proto.raise.id, '7');
    assert.deepEqual(proto.scenes, ['1'], 'non-numeric keys are not scenes');
    for (const bad of [[], 'x', 5, true]) {
        assert.throws(() => assistOf({ assistTaskInfoMap: bad }, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /assistTaskInfoMap" is not an object/.test(e.message), JSON.stringify(bad));
    }
    assert.throws(() => assistOf({ assistTaskInfoMap: { 1: 'x' } }, 'x'), /not an object/);
});

test('the create flag of the row is a WARNING, not a block: only exactly false warns; the platform\'s reason is carried; a missing flag or row says nothing', () => {
    assert.equal(createFlagWarning(null), null);
    assert.equal(createFlagWarning({ visible: true, editable: true, reason: null }), null);
    assert.equal(createFlagWarning({ visible: null, editable: null, reason: null }), null, 'flags that are not stated warn of nothing');
    const disabled = createFlagWarning({ visible: true, editable: false, reason: '无法再创建' });
    assert.match(disabled, /reads disabled for this plan.*visible true, editable false.*the platform's reason: 无法再创建.*will most likely refuse the create\. This is a warning, not a block/s);
    const hidden = createFlagWarning({ visible: false, editable: null, reason: null });
    assert.match(hidden, /reads hidden for this plan.*visible false.*no reason given/s);
    assert.match(createFlagWarning({ visible: false, editable: false, reason: null }), /reads hidden/);
});

test('the finish flag of the task is warned of the same way: exactly false (visible or editable), never a block', () => {
    const task = (finish) => taskOf({ id: '5', ...(finish === undefined ? {} : { operation: { finish } }) }, 'x');
    assert.equal(finishFlagWarning(task(undefined)), null);
    assert.equal(finishFlagWarning(task({ visible: true, editable: true })), null);
    assert.equal(finishFlagWarning(task({})), null);
    assert.match(finishFlagWarning(task({ visible: true, editable: false, reason: '已结束' })), /reads disabled for this task.*editable false.*reason: 已结束.*will most likely refuse the finish.*This is a warning, not a block/s);
    assert.match(finishFlagWarning(task({ visible: false })), /reads hidden.*visible false.*no reason given/s);
});

test('interfereEntry and interfereAnswer: the data panel\'s reading — times as text, Budget as digits or a whole number, a target only as a whole number; InterfereInfos may be absent only with no page', () => {
    const e = interfereEntry({ StartTime: '2026-09-20 09:10:11', EndTime: '2026-09-20 10:40:11', Budget: 34560000, RaiseTarget: 1 }, 'x');
    assert.deepEqual(e, { startTime: '2026-09-20 09:10:11', endTime: '2026-09-20 10:40:11', budgetUnits: '34560000', raiseTarget: 1 });
    assert.equal(interfereEntry({ StartTime: 'a', EndTime: 'b', Budget: '500' }, 'x').raiseTarget, null, 'a missing target is null');
    assert.equal(interfereEntry({ StartTime: 'a', EndTime: 'b', Budget: '500', RaiseTarget: 0 }, 'x').raiseTarget, 0, 'a real 0 stays 0');
    const bad = (v, pattern) => assert.throws(() => interfereEntry(v, 'x'), (err) => err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), JSON.stringify(v));
    bad(null, /not an object/);
    bad({ EndTime: 'b', Budget: 1 }, /"StartTime" is missing or not text/);
    bad({ StartTime: 'a', EndTime: '', Budget: 1 }, /"EndTime" is missing or not text/);
    bad({ StartTime: 'a', EndTime: 'b', Budget: 'lots' }, /"Budget" is missing or not digits/);
    bad({ StartTime: 'a', EndTime: 'b' }, /"Budget" is missing/);
    bad({ StartTime: 'a', EndTime: 'b', Budget: 1.5 }, /"Budget"/);
    bad({ StartTime: 'a', EndTime: 'b', Budget: 1, RaiseTarget: 'buy' }, /"RaiseTarget" is not a whole number/);
    const ok = (data) => ({ status_code: 0, message: 'success', data });
    assert.deepEqual(interfereAnswer(ok({ InterfereInfos: [], Pagination: { TotalPage: 0 } }), 'x'), { entries: [], totalPage: 0 });
    assert.deepEqual(interfereAnswer(ok({ Pagination: {} }), 'x'), { entries: [], totalPage: 0 }, 'no list and no page: the page reads it as none');
    assert.deepEqual(interfereAnswer(ok({ InterfereInfos: null, Pagination: { TotalPage: 0 } }), 'x'), { entries: [], totalPage: 0 });
    assert.equal(interfereAnswer(ok({ InterfereInfos: [{ StartTime: 'a', EndTime: 'b', Budget: '5' }], Pagination: { TotalPage: 2 } }), 'x').totalPage, 2);
    const answerBad = (json, pattern) => assert.throws(() => interfereAnswer(json, 'x'), (err) => err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), JSON.stringify(json));
    answerBad({}, /"data" is missing or not an object/);
    answerBad({ data: [] }, /"data" is missing or not an object/);
    answerBad(ok({ InterfereInfos: [] }), /"Pagination" is missing or not an object/);
    answerBad(ok({ InterfereInfos: [], Pagination: [] }), /"Pagination" is missing or not an object/);
    answerBad(ok({ InterfereInfos: [], Pagination: { TotalPage: '1' } }), /"Pagination.TotalPage" is not a whole number/);
    answerBad(ok({ InterfereInfos: [], Pagination: { TotalPage: -1 } }), /TotalPage/);
    answerBad(ok({ Pagination: { TotalPage: 2 } }), /"InterfereInfos" is missing although the platform reports 2 page/);
    answerBad(ok({ InterfereInfos: {}, Pagination: { TotalPage: 1 } }), /"InterfereInfos" is not a list/);
    answerBad(ok({ InterfereInfos: 'none', Pagination: { TotalPage: 1 } }), /not a list/);
    answerBad(ok({ InterfereInfos: [null], Pagination: { TotalPage: 1 } }), /entry 0.*not an object/);
    answerBad(ok({ InterfereInfos: [{}], Pagination: { TotalPage: 1 } }), /entry 0.*StartTime/);
});

test('interfereBody is the data panel\'s request: the plan as AdID (text), InterfereType 1, newest first; PageSize 1 without a range asks for the newest task, a day adds the page\'s range', () => {
    assert.deepEqual(interfereBody('1000000000000000001', { pageSize: 1 }), {
        AdID: '1000000000000000001', InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 1 },
    });
    assert.deepEqual(interfereBody('1000000000000000001', { page: 2, pageSize: 100, day: '2026-09-20' }), {
        AdID: '1000000000000000001', InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 2, PageSize: 100 },
        StartTimeRange: { StartTime: '2026-09-20 00:00:00', EndTime: '2026-09-20 23:59:59' },
    });
    assert.deepEqual(Object.keys(interfereBody('1', { day: '2026-01-01' })), ['AdID', 'InterfereType', 'OrderBy', 'PageParams', 'StartTimeRange']);
});

test('unitsYuan is exact; secondsBetween only reads the plain "YYYY-MM-DD HH:mm:ss" form; windowContains says null where the form is unknown; beijingNowText is UTC+8', () => {
    for (const [units, yuan] of [['0', '0'], ['1', '0.00001'], ['100000', '1'], ['12345000', '123.45'], ['10000000', '100'], ['99999999999000', '999999999.99'], ['007', '0.00007']]) assert.equal(unitsYuan(units), yuan, units);
    for (const bad of ['', '-1', '1.5', 12, null, undefined]) assert.throws(() => unitsYuan(bad), /takes a string of digits/, String(bad));
    assert.equal(secondsBetween('2026-09-20 09:10:11', '2026-09-20 10:40:11'), 5400);
    assert.equal(secondsBetween('2026-09-20 23:00:00', '2026-09-21 00:30:00'), 5400, 'across midnight');
    assert.equal(secondsBetween('2026-09-20T09:10:11', '2026-09-20T09:10:12'), 1, 'a T separator reads the same');
    assert.equal(secondsBetween('2026-09-20 10:00:00', '2026-09-20 09:00:00'), null, 'an end before the start is no duration');
    assert.equal(secondsBetween('soon', '2026-09-20 09:00:00'), null);
    assert.equal(secondsBetween('1790000000', '1790005400'), null, 'epoch numbers are another form: not read');
    assert.equal(beijingNowText(0), '1970-01-01 08:00:00');
    assert.equal(beijingNowText(Date.UTC(2026, 8, 30, 16, 30, 5)), '2026-10-01 00:30:05');
    const entry = { startTime: '2026-09-30 10:00:00', endTime: '2026-09-30 11:00:00' };
    assert.equal(windowContains(entry, '2026-09-30 10:30:00'), true);
    assert.equal(windowContains(entry, '2026-09-30 10:00:00'), true, 'the start is inside');
    assert.equal(windowContains(entry, '2026-09-30 11:00:00'), true, 'the end is inside');
    assert.equal(windowContains(entry, '2026-09-30 11:00:01'), false);
    assert.equal(windowContains(entry, '2026-09-30 09:59:59'), false);
    assert.equal(windowContains({ startTime: '2026-09-30T10:00:00+08:00', endTime: '2026-09-30 11:00:00' }, '2026-09-30 10:30:00'), null, 'a form that was never seen is not compared');
    assert.equal(windowContains(entry, 'now'), null);
});

test('parseListTime is the ONE reader of the list\'s times: only the plain "YYYY-MM-DD HH:mm:ss" (also with a T and a fraction); any other form, an impossible date or an unset zero time is null — and secondsBetween and windowContains read exactly the same forms', () => {
    const ms = parseListTime;
    assert.equal(ms('2026-09-30 10:00:00') - ms('2026-09-30 09:00:00'), 3600000);
    assert.equal(ms('2026-09-30T10:00:00'), ms('2026-09-30 10:00:00'), 'a T for the space');
    assert.equal(ms('2026-09-30 10:00:00.123'), ms('2026-09-30 10:00:00'), 'a fraction of a second is dropped');
    assert.equal(ms('2028-02-29 00:00:00') - ms('2028-02-28 00:00:00'), 86400000, 'a leap day exists');
    assert.equal(typeof ms('2026-09-30 10:00:00'), 'number');
    const unread = [
        '', 'soon', undefined, null, 1790000000, {}, [], '1790000000', '1790000000000', // epoch seconds / milliseconds, as text or as a number
        '2026-09-30T10:00:00+08:00', '2026-09-30T10:00:00Z', '2026-09-30 10:00:00+08:00', '2026-09-30 10:00:00 UTC', // an offset or a Z is never ignored
        '2026/09/30 10:00:00', '2026-09-30', '2026-09-30 10:00', ' 2026-09-30 10:00:00', '2026-09-30 10:00:00 ', '2026-09-30  10:00:00', '20260930100000',
        '2026-02-30 10:00:00', '2027-02-29 00:00:00', '2026-13-01 00:00:00', '2026-00-10 00:00:00', '2026-09-00 00:00:00', '2026-09-31 00:00:00', // dates that do not exist
        '2026-09-30 24:00:00', '2026-09-30 10:60:00', '2026-09-30 10:00:60', // times that do not exist
        '0001-01-01 00:00:00', '0000-00-00 00:00:00', '1999-12-31 23:59:59', '2201-01-01 00:00:00', // an unset (zero) time or a year no task has
    ];
    for (const bad of unread) assert.equal(ms(bad), null, JSON.stringify(bad));
    // the two readers agree about what is readable, and the gate is null — never "not running" — for a form that is not
    for (const form of [...unread, '2026-09-30 10:00:00', '2026-09-30T10:00:00', '2026-09-30 10:00:00.5']) {
        const readable = ms(form) !== null;
        assert.equal(secondsBetween(form, form) !== null, readable, `secondsBetween: ${JSON.stringify(form)}`);
        assert.equal(windowContains({ startTime: form, endTime: form }, '2026-09-30 10:00:00') !== null, readable, `windowContains: ${JSON.stringify(form)}`);
    }
    // the review finding: an offset used to be ignored by secondsBetween (two different offsets read as a 1 second task) and is now not a time
    assert.equal(secondsBetween('2026-09-20T09:10:11+08:00', '2026-09-20T09:10:12+00:00'), null);
    assert.equal(secondsBetween('2026-09-20 09:10:11.250', '2026-09-20 10:40:11.250'), 5400, 'a fraction is still dropped, as before');
    assert.equal(windowContains({ startTime: '2026-09-30T10:00:00', endTime: '2026-09-30T11:00:00' }, '2026-09-30 10:30:00'), true, 'the T form is placed against the present moment as well');
    assert.equal(windowContains({ startTime: '1790000000', endTime: '1790005400' }, '2026-09-30 10:30:00'), null, 'epoch numbers: cannot be placed — NOT "not running"');
    assert.equal(windowContains({ startTime: '0001-01-01 00:00:00', endTime: '0001-01-01 00:00:00' }, '2026-09-30 10:30:00'), null, 'an unset time is not a window that ended');
    assert.equal(windowContains({ startTime: '2026-09-30 11:00:00', endTime: '2026-09-30 10:00:00' }, '2026-09-30 10:30:00'), false, 'an inverted window holds no moment');
});

test('the header says where the task is seen, honestly: the page\'s cell reads it from the plan-table ROW; that the plan DETAIL lists it is an inference, with what follows from it — stated in boost-common and in the help of boost-start and boost-stop', async () => {
    const source = fs.readFileSync(new URL('../src/commands/qianchuan/boost-common.mjs', import.meta.url), 'utf8');
    const header = source.slice(0, source.indexOf("import { usageError }"));
    assert.match(header, /reads the task from the plan-table ROW, not from the plan\s+\/\/\s+detail/);
    assert.match(header, /index~161\.faf99eb4\.js @72365/, 'the row\'s primaryAdInfo carries assistTaskInfoMap');
    assert.match(header, /TRUTHINESS only/, 'the detail\'s map is read for truthiness by the page');
    assert.match(header, /is an inference/);
    assert.match(header, /WHERE THE TASK'S ID AND OPERATIONS ARE SEEN/, 'under WHAT IS NOT KNOWN');
    assert.match(header, /SENDS NOTHING/, 'the consequence for boost-stop');
    assert.match(header, /carry\s+\/\/\s+`assistTaskAggInfo`, not `assistTaskInfoMap`/, 'what the captured rows carry');
    const stop = await import('../src/commands/qianchuan/boost-stop.mjs');
    const start = await import('../src/commands/qianchuan/boost-start.mjs');
    assert.match(stop.help, /is an inference: the plan table's own cell reads the task from the\nplan table's row/);
    assert.match(stop.help, /this command finds no task and sends nothing \(end it in the page\)/);
    assert.match(start.help, /an inference: the plan table's own cell reads the task from the plan table's row/);
});

test('boostShape shows key names from the fixed list, types and list lengths — never a value; any other key is <key>', () => {
    const shape = boostShape({
        status_code: 0, message: '操作成功 1000000000000000001', data: { results: [{ flag: true, object: { objectId: '1000000000000000001' } }], 1000000000000000001: { secret: 'x' }, taskId: '0' },
    });
    assert.deepEqual(shape, {
        status_code: 'int', message: 'text(24)', data: { results: { list: 1, of: { flag: 'boolean', object: 'object(1 keys)' } }, '<key>': { '<key>': 'text(1)' }, taskId: 'text(1)' },
    });
    assert.ok(!JSON.stringify(shape).includes('1000000000000000001'), 'an id never travels in a shape');
    assert.equal(boostShape(null), 'null');
    assert.equal(boostShape([]), 'list(0)');
    assert.equal(boostShape(1.5), 'number');
    assert.equal(boostShape(undefined), 'undefined');
    assert.ok(BOOST_SHAPE_KEYS.has('failedReason') && !BOOST_SHAPE_KEYS.has('Name'), 'a name field is never echoed as a key');
    const wide = boostShape(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`k${i}`, i])));
    assert.equal(wide['…'], '3 more keys');
    const deep = boostShape({ data: { data: { data: { data: { data: { x: 1 } } } } } });
    assert.match(JSON.stringify(deep), /object\(1 keys\)/);
});

test('assistShape shows which fields a task entry carries and its operation names, never a value', () => {
    const shape = assistShape(assistOf({ assistTaskInfoMap: { 1: taskEntry(), 2: {} } }, 'x'));
    assert.deepEqual(shape, {
        mapSeen: true, scenes: ['1', '2'],
        raise: { id: true, name: true, budget: true, startTime: true, endTime: true, showStatus: 2, operations: ['pause', 'finish', 'statistics'] },
        raiseState: null,
    });
    assert.ok(!JSON.stringify(shape).includes('2000000000000000101'));
    assert.deepEqual(assistShape(assistOf({}, 'x')), { mapSeen: false, scenes: [], raise: null, raiseState: null });
    const state = assistShape(assistOf({ assistTaskInfoMap: { 1: { showStatus: 1, operation: { create: { visible: true } } } } }, 'x'));
    assert.deepEqual(state.raiseState, { showStatus: 1, operations: ['create'] });
});

test('liveRaiseListBody and liveRaisePage: captured 调控 → 一键调速 request shape, pagination, metrics parsing and schema checks', () => {
    assert.equal(LIVE_RAISE_MODULE_ID, '7493424502594420774');
    assert.equal(LIVE_RAISE_DATASET, 'live_roi2_onekeyspeed');
    assert.equal(LIVE_RAISE_PAGE_SIZE, 10);
    assert.equal(LIVE_RAISE_METRICS.length, 14);
    assert.equal(LIVE_RAISE_METRIC_META.length, 14);
    const body = liveRaiseListBody({ aavid: '9300000000000001', planId: '1000000000000000004', day: '2026-12-07' });
    assert.deepEqual(body.Params.PageParams, { Page: 1, PageSize: 10 });
    assert.deepEqual(liveRaiseListBody({ aavid: '9300000000000001', planId: '1000000000000000004', day: '2026-12-07', page: 2, pageSize: 20 }).Params.PageParams, { Page: 2, PageSize: 20 });
    assert.throws(() => liveRaiseListBody({ aavid: '9300000000000001', planId: '1000000000000000004', day: '2026-12-07', page: 0 }), TypeError);
    assert.throws(() => liveRaiseListBody({ aavid: '9300000000000001', planId: '1000000000000000004', day: '2026-12-07', pageSize: 101 }), TypeError);

    const row = endedRaiseRow({ id: '2000000000000000101' });
    const parsed = liveRaisePage({
        status_code: 0, message: 'success',
        data: {
            adInfos: [row], adStatsMap: { '2000000000000000101': raiseStats() }, moduleErrors: {},
            pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '1' },
        },
    }, '1000000000000000004', 'test', { strictStats: true });
    assert.equal(parsed.total, 1);
    assert.equal(parsed.totalPage, 1);
    assert.equal(parsed.moduleErrors, null);
    assert.equal(parsed.tasks.length, 1);
    assert.equal(parsed.tasks[0].ended, true);
    assert.equal(parsed.tasks[0].running, false);
    assert.equal(parsed.tasks[0].stats.statsSent, true);
    assert.equal(parsed.tasks[0].stats.missing.length, 0);
    assert.equal(parsed.tasks[0].stats.metrics.stat_cost_for_roi2_assist.value, 123.45);
    assert.throws(() => liveRaisePage({ data: { adInfos: [endedRaiseRow({ id: '1000000000000000004' })] } }, '1000000000000000004', 'test'), /AssistTaskFilter/);
    assert.throws(() => liveRaisePage({ data: { adInfos: [row], adStatsMap: { '2000000000000000101': { metrics: { oddKey: { value: 1, valueStr: '1', controlType: 1 } } } } } }, '1000000000000000004', 'test', { strictStats: true }), /SCHEMA_MISMATCH/);
});

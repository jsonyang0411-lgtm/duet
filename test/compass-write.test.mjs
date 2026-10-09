import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as followProduct from '../src/commands/compass/follow-product.mjs';
import * as unfollowProduct from '../src/commands/compass/unfollow-product.mjs';
import * as trackCompetitor from '../src/commands/compass/track-competitor.mjs';
import * as competitorFeature from '../src/commands/compass/competitor-feature.mjs';
import * as productThresholdsSet from '../src/commands/compass/product-thresholds-set.mjs';
import * as indexConfigSet from '../src/commands/compass/index-config-set.mjs';
import * as homepageModulesSet from '../src/commands/compass/homepage-modules-set.mjs';
import { SITES } from '../src/sites.mjs';
import { APP_HEADERS, JSON_CONTENT_TYPE, compassWriteRequest, parseBusinessSuccess, parseSuccessFlag, parseTruthyData } from '../src/commands/compass/write-common.mjs';
import { P1, S1, run, stage } from './compass-write-harness.mjs';

// What the 罗盘 write commands share (write-common.mjs) and what must hold for every one of them. The behaviour of each command is in
// compass-follow.test.mjs (follow-product, unfollow-product), compass-competitor.test.mjs (track-competitor, competitor-feature) and
// compass-thresholds-write.test.mjs (product-thresholds-set) compass-index-config-write.test.mjs (index-config-set) and compass-homepage-modules-write.test.mjs (homepage-modules-set).

const COMMANDS_DIR = path.resolve(import.meta.dirname, '../src/commands/compass');
const WRITE_COMMANDS = {
    'follow-product': followProduct, 'unfollow-product': unfollowProduct, 'track-competitor': trackCompetitor, 'competitor-feature': competitorFeature,
    'product-thresholds-set': productThresholdsSet, 'index-config-set': indexConfigSet,
    'homepage-modules-set': homepageModulesSet,
};
const MIN_ARGS = {
    'follow-product': ['--id', P1], 'unfollow-product': ['--id', P1], 'track-competitor': ['--type', 'shop', '--id', S1], 'competitor-feature': ['--to', 'on'],
    'product-thresholds-set': ['--kind', 'pay', '--mode', 'default'], 'index-config-set': ['--scene', 'shop_product_list_index_with_ad', '--indexes', 'pay_amt'],
    'homepage-modules-set': ['--indexes', 'view_traffic'],
};

test('parseSuccessFlag: true acknowledges the target, false refuses it with the platform\'s words, anything else is an anomaly', () => {
    const o = { expectedIds: [P1], idKind: 'product_id', endpointName: 'add_focus_product' };
    const yes = parseSuccessFlag({ success: true }, o);
    assert.deepEqual([...yes.acknowledgedIds], [P1]);
    assert.equal(yes.failuresById.size, 0);
    assert.deepEqual(yes.anomalies, []);
    assert.equal(yes.trustworthy, true);
    const no = parseSuccessFlag({ success: false, msg: '测试原因' }, o);
    assert.equal(no.failuresById.get(P1), '测试原因');
    assert.equal(no.acknowledgedIds.size, 0);
    assert.equal(no.hasExplicitFailure, true);
    const silent = parseSuccessFlag({ success: false }, o);
    assert.equal(silent.failuresById.get(P1), 'unspecified platform error', 'a refusal without words is still a refusal');
    for (const data of [{}, { success: 'true' }, { success: 1 }, { success: null }, null, 'x', [], { msg: 'only words' }]) {
        const p = parseSuccessFlag(data, o);
        assert.equal(p.acknowledgedIds.size, 0, JSON.stringify(data));
        assert.equal(p.failuresById.size, 0, JSON.stringify(data));
        assert.equal(p.anomalies.length, 1, JSON.stringify(data));
        assert.equal(p.trustworthy, false, JSON.stringify(data));
    }
});

test('parseTruthyData: a truthy `data` (read from the envelope, whatever its type) acknowledges the target; a missing or falsy one does not', () => {
    const o = { expectedIds: [S1], idKind: 'target_id', endpointName: 'set_competition_item_status' };
    for (const data of [true, {}, { anything: 1 }, 1, 'ok', [0]]) {
        const p = parseTruthyData({}, { ...o, envelope: { st: 0, msg: '', data } });
        assert.deepEqual([...p.acknowledgedIds], [S1], JSON.stringify(data));
        assert.deepEqual(p.anomalies, [], JSON.stringify(data));
    }
    for (const envelope of [{ st: 0, msg: '' }, { st: 0, msg: '', data: null }, { st: 0, msg: '', data: false }, { st: 0, msg: '', data: 0 }, { st: 0, msg: '', data: '' }, null]) {
        const p = parseTruthyData({}, { ...o, envelope });
        assert.equal(p.acknowledgedIds.size, 0, JSON.stringify(envelope));
        assert.equal(p.anomalies.length, 1, JSON.stringify(envelope));
        assert.equal(p.trustworthy, false, JSON.stringify(envelope));
    }
});

test('parseBusinessSuccess: a business success (the only thing sendWrite lets through) acknowledges the one target, whatever `data` holds; nothing is read from it', () => {
    const o = { expectedIds: ['pay'], idKind: 'threshold', endpointName: 'set_abnormal_threshold' };
    for (const data of [{}, { anything: 1 }, { success: false }, { list: [] }, null, 'x', [], 7]) {
        const p = parseBusinessSuccess(data, o);
        assert.deepEqual([...p.acknowledgedIds], ['pay'], JSON.stringify(data));
        assert.equal(p.failuresById.size, 0, JSON.stringify(data));
        assert.deepEqual(p.anomalies, [], JSON.stringify(data));
        assert.equal(p.trustworthy, true, JSON.stringify(data));
    }
    // several ids are all acknowledged, none invented
    assert.deepEqual([...parseBusinessSuccess({}, { ...o, expectedIds: ['a', 'b'] }).acknowledgedIds], ['a', 'b']);
});

test('compassWriteRequest: POST, a JSON object body, Content-Type application/json, and the app\'s two headers only where the endpoint carries them', () => {
    const site = SITES.compass;
    const withApp = compassWriteRequest(site, '/compass_api/x/y', { a: '1' });
    assert.equal(withApp.method, 'POST');
    assert.equal(withApp.body, '{"a":"1"}');
    assert.equal(withApp.bodyType, 'json');
    assert.deepEqual(withApp.headers, [['Content-Type', 'application/json'], ['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(JSON_CONTENT_TYPE, 'application/json', 'no charset: the axios 0.21.4 default, not buildRequest\'s ";charset=UTF-8"');
    const bare = compassWriteRequest(site, '/compass_api/x/y', { a: '1' }, { appHeaders: false });
    assert.deepEqual(bare.headers, [['Content-Type', 'application/json']]);
    const conv = compassWriteRequest(site, '/compass_api/x/y', { a: '1' }, { appHeaders: 'conv' });
    assert.deepEqual(conv.headers, [['Content-Type', 'application/json'], ['Agw-Js-Conv', 'str']], 'the settings endpoints: Agw-Js-Conv without x-e2e-platform');
    for (const bad of ['both', 'CONV', 'true', 1, 0, null, {}]) {
        assert.throws(() => compassWriteRequest(site, '/compass_api/x/y', { a: '1' }, { appHeaders: bad }), /appHeaders is true, false or 'conv'/);
    }
    assert.deepEqual(APP_HEADERS, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(new URL(withApp.url).search, '', 'no query field: the page adds its signature');
    // the frozen constant is never handed out to be changed
    assert.throws(() => { APP_HEADERS.push(['x', 'y']); }, TypeError);
    withApp.headers.push(['x', 'y']);
    assert.equal(compassWriteRequest(site, '/compass_api/x/y', { a: '1' }).headers.length, 3);
});

test('every 罗盘 write command: first help line is the WRITE form, --transport http is a usage error before any request, and nothing of it is left in a staged directory', async () => {
    assert.equal(fs.existsSync(path.join(COMMANDS_DIR, 'staged')), false, 'the write commands live in the normal directory, registration-ready');
    for (const [name, mod] of Object.entries(WRITE_COMMANDS)) {
        assert.match(mod.help.split('\n')[0], new RegExp(`^dy compass ${name} — .* \\(WRITE: a preview unless --execute\\)$`), name);
        assert.equal(typeof mod.run, 'function', name);
        assert.equal(Object.hasOwn(mod.options, 'execute'), true, name);
        assert.equal(Object.hasOwn(mod.options, 'transport'), true, name);
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', name, ...MIN_ARGS[name], '--execute', '--transport', 'http', '--session-file', 'x'], platform);
        assert.equal(r.code, 2, name);
        assert.match(r.err, /--transport http is not available for this write command/, name);
        assert.deepEqual(platform.sent, [], name);
        assert.equal(platform.box.made, 0, name);
    }
});

test('every 罗盘 write command states, in its header and its help, the four levels of availability honestly: registered and previewable, offline-verified, NOT authorized, NOT executed — and grade B', () => {
    for (const name of Object.keys(WRITE_COMMANDS)) {
        const own = fs.readFileSync(path.join(COMMANDS_DIR, `${name}.mjs`), 'utf8');
        const head = own.slice(0, own.indexOf('\nimport ')).replace(/\n\/\/ ?/g, ' ');
        assert.match(head, /PLATFORM FUNCTION:/, name);
        assert.match(head, /AVAILABILITY \(four separate levels\)/, name);
        assert.match(head, /real execution authorized: no/, name);
        assert.match(head, /really executed and independently read back: no/, name);
        assert.match(head, /EVIDENCE GRADE of the request: B/, name);
        assert.match(head, /RESTORE:/, name);
        assert.doesNotMatch(head, /capture --block-writes/, `${name}: that flag does not exist (finding F4)`);
        assert.doesNotMatch(own, /new (Http|Page)Transport\(/, name);
        const help = WRITE_COMMANDS[name].help;
        assert.match(help, /grade B/, name);
        assert.match(help, /never done|never executed|were never seen|never seen/, name);
    }
});

test('the commands write to exactly these paths and no other — no message, invitation, payment or authorization change is among them', () => {
    assert.deepEqual([followProduct.ADD_PATH, unfollowProduct.DELETE_PATH, trackCompetitor.SET_PATH, competitorFeature.MODIFY_PATH, productThresholdsSet.SET_PATH, indexConfigSet.SET_PATH, homepageModulesSet.SET_PATH], [
        '/compass_api/shop/product_card/common/add_focus_product',
        '/compass_api/shop/product_card/common/delete_focus_product',
        '/compass_api/shop/common/competition/set_competition_item_status',
        '/compass_api/shop/mall/competitor_management/modify_shop_status',
        '/compass_api/shop/product_card/common/set_abnormal_threshold',
        '/compass_api/config_center/shop/modify_index',
        '/compass_api/shop/common/homepage/modify_module_list',
    ]);
    for (const name of Object.keys(WRITE_COMMANDS)) {
        const own = fs.readFileSync(path.join(COMMANDS_DIR, `${name}.mjs`), 'utf8');
        const code = own.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        assert.doesNotMatch(code, /recharge|withdraw|send_sms|invite|coupon|red_?packet|\bauthorize\b/i, name);
    }
});

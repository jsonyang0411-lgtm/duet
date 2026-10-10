import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import { AWEME, NICK, P1, P2, PLAN, fresh, item, makeGo, overallPlan, pair, updatesOf } from './qianchuan-edit-overall-helpers.mjs';

// F1 of the fidelity review: on the LIVE shape every creative entry STORES createCreativeInfo.creativeSetting.creativeSource = the nickname of its 抖音号, while the multi page's entry builder sends ''
// (index~98 @25166: TS({}) gives nickName ''), on every save of every plan. That is the page's serialisation, not a change the tool invents: a stored nickname that EQUALS the name of THAT pair's 抖音号
// (the edit page's own lookup row; plan-edit-detail has the boundUser row) is not a drift — the result carries ONE note, without the nickname — any other non-empty text still blocks (the reason names the
// path, never the text), '' is as before, and the read-back compares the stored text of every pair (and the plan's) like any other field. The fake's default plan looks like the live shape. Every id, name
// and number here is made up.

const go = makeGo(planEditQcpx, 'plan-edit-qcpx');
const planWith = (source) => fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME, { creativeSource: source })] }) } });
const SOURCE_PATH = `adDetailInfo.createMultiProductsCreative[pair=${P1}:<抖音号#1>].createCreativeInfo.creativeSetting.creativeSource`;

test('a stored nickname that is the name of the pair\'s own 抖音号 is not a drift: the preview is not blocked, carries ONE note without the nickname, and the run sends an empty text and finds the nickname still stored', async () => {
    const p = await go(['--id', PLAN, '--to', 'off'], fresh());
    assert.equal(p.code, 0, p.err);
    assert.equal(item(p).blocked, false, JSON.stringify(item(p).detail));
    assert.deepEqual(p.json().roundTripDrift, []);
    const notes = p.json().notes.filter((n) => /creativeSource/.test(n));
    assert.equal(notes.length, 1, 'ONE note');
    assert.match(notes[0], /^1 creative entry stores the 抖音号's nickname as creativeSetting\.creativeSource; the multi edit page sends an empty text there on every save \(entry builder `W`, index~98 @25166: TS\(\{\}\) gives nickName ''\) and so does this request; whether the platform keeps it is what the read-back shows/);
    assert.doesNotMatch(p.out + p.err, new RegExp(NICK), 'the nickname is not printed');
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(updatesOf(r)[0].body).orderInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting.creativeSource, '');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().readBack.unexpected, []);
    assert.doesNotMatch(r.out + r.err, new RegExp(NICK));
});

test('a stored text that is NOT the name of the pair\'s 抖音号 still blocks, the reason names the path and never the text; an empty text is as before: no drift, no note', async () => {
    const foreign = '别人的昵称';
    const p = await go(['--id', PLAN, '--to', 'off'], planWith(foreign));
    assert.equal(item(p).blocked, true);
    assert.match(item(p).detail, /creativeSetting\.creativeSource/);
    assert.doesNotMatch(p.out + p.err, new RegExp(foreign));
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], planWith(foreign));
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.deepEqual(updatesOf(r), []);
    const empty = await go(['--id', PLAN, '--to', 'off'], planWith(''));
    assert.equal(item(empty).blocked, false);
    assert.deepEqual(empty.json().roundTripDrift, []);
    assert.equal(empty.json().notes.filter((n) => /creativeSource/.test(n)).length, 0, 'nothing stored, nothing to say');
    // two pairs, one with the nickname and one with a foreign text: the foreign one blocks, naming its pair
    const mixed = await go(['--id', PLAN, '--to', 'off'], fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME), pair(P2, AWEME, { creativeSource: foreign })] }) } }));
    assert.equal(item(mixed).blocked, true);
    assert.match(mixed.json().roundTripDrift.join(' | '), /createMultiProductsCreative\[pair=\d+:\d+\]: creativeSetting\.creativeSource/);
});

test('the read-back compares the stored text of every pair and of the plan like any other field: a platform that clears the nickname is CHANGED_WITH_SIDE_EFFECT naming the paths, never the text; one that keeps it is verified', async () => {
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'sourcecleared' }));
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(r.json().readBack.unexpected.sort(), ['adDetailInfo.creativeSetting.creativeSource', SOURCE_PATH].sort());
    assert.equal(updatesOf(r).length, 1);
    assert.doesNotMatch(r.out + r.err, new RegExp(NICK));
    const kept = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh());
    assert.equal(item(kept).outcome, 'VERIFIED_SUCCESS');
});

test('plan-edit-detail judges the three shapes from the detail alone: the nickname of the bound 抖音号 and an empty text are rebuildable, any other text is not (the reason names the path, never the text)', async () => {
    const d = makeGo(planEditDetail, 'plan-edit-detail');
    for (const [label, source, rebuildable] of [['the nickname', NICK, true], ['empty', '', true], ['foreign', '别人的昵称', false]]) {
        const r = await d(['--id', PLAN], planWith(source));
        assert.equal(r.json().editForm.rebuildable, rebuildable, `${label}: ${JSON.stringify(r.json().editForm.reasons)}`);
        if (!rebuildable) assert.match(r.json().editForm.reasons.join(' | '), /creativeSetting\.creativeSource/);
        assert.doesNotMatch(r.out, /别人的昵称/);
    }
});

test('the nickname is printed by none of the six commands: not on stdout, not on stderr, preview or execute', async () => {
    const RUNS = [
        [planEditQcpx, 'plan-edit-qcpx', ['--id', PLAN, '--to', 'off']], [planEditFormAigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'on']], [planEditStart, 'plan-edit-start', ['--id', PLAN, '--to', '2026-10-12']],
        [planEditProducts, 'plan-edit-products', ['--id', PLAN, '--add', P2]], [planEditSchedule, 'plan-edit-schedule', ['--id', PLAN, '--to', '2026-11-05']], [planEditDetail, 'plan-edit-detail', ['--id', PLAN, '--raw']],
    ];
    for (const [module, name, argv] of RUNS) {
        for (const execute of name === 'plan-edit-detail' ? [false] : [false, true]) {
            const r = await makeGo(module, name)(execute ? [...argv, '--execute'] : argv, fresh());
            if (name === 'plan-edit-detail') continue; // (--raw prints the platform's whole answer on purpose: the nickname is in it; the other five must not)
            assert.equal(r.code, 0, `${name}: ${r.err}`);
            assert.doesNotMatch(r.out + r.err, new RegExp(NICK), `${name} ${execute ? 'execute' : 'preview'}`);
        }
    }
    const plain = await makeGo(planEditDetail, 'plan-edit-detail')(['--id', PLAN], fresh());
    assert.doesNotMatch(plain.out + plain.err, new RegExp(NICK), 'plan-edit-detail without --raw');
});

test('F2: the body shown in a preview and in a result is the body that is sent — creativeSource is printed as it is (an empty text), not as the 全域 form\'s placeholder for the nickname', async () => {
    for (const execute of [false, true]) {
        const r = await go(execute ? ['--id', PLAN, '--to', 'off', '--execute'] : ['--id', PLAN, '--to', 'off'], fresh());
        const shown = r.json().request.body.orderInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting;
        assert.equal(shown.creativeSource, '', execute ? 'result' : 'preview');
        assert.doesNotMatch(r.out, /not printed: the 抖音号/);
        if (execute) assert.equal(JSON.parse(updatesOf(r)[0].body).orderInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting.creativeSource, shown.creativeSource);
    }
});

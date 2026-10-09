import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import { AUTH_ACTIONS, GRAY_OUT_TEXTS, PAGE_TEXTS, PLAN_TEXTS, SHOP_PLAN_NOTICE } from '../src/commands/qianchuan/product-picker.mjs';
import { PRECHECK_EVIDENCE } from '../src/commands/qianchuan/product-precheck.mjs';
import {
    AAVID, AWEME, BLOCKS, DETAIL, FORM_READS, GFVERSION, P, P1, P2, P3, P4, P5, P6, PICK, PLAN, SHOP, UPDATE, awemeInfo, creative, formPlan, fresh, item, makeGo, noSecrets, pickerRow, raw, updatesOf,
} from './qianchuan-edit-form-helpers.mjs';

// The product picker's check in `qianchuan plan-edit-products` (QC-09): for the products being ADDED — and only those — the command reads the picker as the page's 「添加商品」 drawer does, before the verdict
// and again immediately before the send; a product the picker marks unavailable is not added (the page's own words), one held by the shop's 全店托管 plan is added and said, a product it does not list or
// an answer of another shape stops the run. A run that adds nothing asks the picker nothing. The fake platform answers list-products in the shape the page's code reads; every id, name and number is made up.

const go = makeGo(planEditProducts, 'plan-edit-products');
const C = '1000000000000000301';
const N = '1000000000000000302';
const pick = (id, row) => ({ picker: { [id]: row } });
const asked = (r, path) => r.factory.sent.filter((s) => s.path === path);
const picksOf = (r) => asked(r, P.listProducts);
const twoProducts = (over = {}) => fresh({ plans: { [PLAN]: formPlan({ products: [P1, P2], creatives: { [P1]: creative(P1), [P2]: creative(P2) } }) }, ...over });
const list = (data) => ({ status_code: 0, message: 'success', data });

// ---------------------------------------------------------------------------------------------------------------------
// The requests and their count

test('a lookup is the drawer\'s own request for each product being ADDED, with the plan\'s 抖音号: GET list-products, the product id as the keyword, 「只看未投放商品」 off — none for a product the plan holds already', async () => {
    const r = await go(['--id', PLAN, '--add', `${P2},${P3}`], fresh());
    assert.equal(r.code, 0, r.err);
    const lookups = picksOf(r);
    assert.deepEqual(lookups.map((s) => s.query.keyword), [P2, P3], 'the added products, in the order given; the plan\'s own P1 is not asked');
    for (const s of lookups) {
        assert.equal(s.method, 'GET');
        assert.equal(s.body, null);
        assert.deepEqual([...new URL(s.url).searchParams.entries()].filter(([k]) => k !== 'keyword').map(([k, v]) => `${k}=${v}`), [
            'sortField=audit_time', 'sortType=desc', 'page=1', 'pageSize=30', `awemeId=${AWEME}`, 'tab=1', 'isAwemeSingleVideoAuth=0', 'createRoi2LimitProduct=false', 'filterNotDeliveryProduct=false',
            'needRoi2ShopAuthInitStatus=false', 'needCosRatio=false', 'needUniPromShopInfo=true', 'isNeedImageAggregateProduct=true', 'useProductListInfo=true', 'needUnadvertisedDays=false',
            'campaignTypeView=1', 'campaignScene=0', 'needRoi2LimitStatus=false', 'needCreateRoi2LimitStatus=true', 'adlabMode=1', 'needShopLimitStatus=true', 'needRelatedStarTask=false',
            'needDrivenUsers=false', 'needCanDeliveryVerticalImage=true', `aavid=${AAVID}`, `gfversion=${GFVERSION}`,
        ]);
    }
    assert.deepEqual(r.seen, [...FORM_READS, `POST ${P.productDetail}`, PICK, PICK], 'after get-product-detail');
    assert.equal(asked(r, P.userInfo).length, 1, 'the start-up answers are asked once');
    assert.equal(asked(r, P.whitelist).length, 1);
    assert.deepEqual(r.json().reads.picker.products.map((x) => x.id), [P2, P3]);
    noSecrets(r);
});

test('THE REQUEST COUNT: one lookup per product being added before the verdict (a preview stops there), the same again just before the send — N and 2N; a removal, a list that adds nothing and a product the plan holds already make none', async () => {
    for (const [argv, n] of [[[P2], 1], [[`${P2},${P3}`], 2], [[`${P2},${P3},${P5}`], 3]]) {
        const preview = await go(['--id', PLAN, '--add', ...argv], fresh());
        assert.equal(picksOf(preview).length, n, `${n} product(s): a preview asks once each`);
        assert.equal(preview.json().reads.picker.beforeSend, null);
        const run = await go(['--id', PLAN, '--add', ...argv, '--execute'], fresh());
        assert.equal(run.code, 0, run.err);
        assert.equal(picksOf(run).length, 2 * n, `${n} product(s): 2N for a run that sends`);
        assert.equal(run.json().reads.picker.listProducts, n);
        assert.equal(run.json().reads.picker.beforeSend.listProducts, n);
        assert.equal(run.seen.at(-(2 * n + 5)), `POST ${P.productDetail}`);
        assert.deepEqual(run.seen.slice(-(2 * n + 4)), [...Array(n).fill(PICK), ...Array(n).fill(PICK), DETAIL, BLOCKS, UPDATE, DETAIL],
            'the lookups follow the product read; the second round comes BEFORE the pre-send re-reads of the plan and its excluded materials, which are the last two reads before the write');
    }
    // --to adds the products the plan does not hold and removes the others: only the added are asked
    const to = await go(['--id', PLAN, '--to', `${P3},${P2}`, '--execute'], twoProducts());
    assert.deepEqual(picksOf(to).map((s) => s.query.keyword), [P3, P3]);
    // a removal: no lookup, and nothing about the picker in the result
    const remove = await go(['--id', PLAN, '--remove', P1], twoProducts());
    assert.equal(picksOf(remove).length, 0);
    assert.equal(Object.hasOwn(remove.json().reads, 'picker'), false);
    // a product the plan holds already: nothing to add, only the plan is read
    const already = await go(['--id', PLAN, '--add', P1, '--execute'], fresh());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [DETAIL]);
    // a blocked run makes the first round only
    const blocked = await go(['--id', PLAN, '--add', P2, '--execute'], fresh(pick(P2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } })));
    assert.equal(picksOf(blocked).length, 1);
});

test('a run that adds nothing is the run it was: no account type is needed, no picker is asked, the result has no picker — an account without ecpAccountType still removes a product', async () => {
    const r = await go(['--id', PLAN, '--remove', P1, '--execute'], twoProducts({ accountInfo: { ecpAccountType: undefined } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(picksOf(r).length, 0);
    assert.equal(Object.hasOwn(r.json().reads, 'picker'), false);
});

test('a product get-product-detail does not know is not asked (it is blocked anyway); one it knows but marks undeliverable is asked, and both reasons stand', async () => {
    const unknown = await go(['--id', PLAN, '--add', `${P2},${P6}`], fresh());
    assert.deepEqual(picksOf(unknown).map((s) => s.query.keyword), [P2]);
    assert.match(item(unknown).detail, /商品详情里没有这些商品：<digits>/);
    const none = await go(['--id', PLAN, '--add', P6], fresh());
    assert.equal(picksOf(none).length, 0);
    assert.deepEqual(none.json().reads.picker, { asked: false, why: 'get-product-detail found none of the products being added' });
    const both = await go(['--id', PLAN, '--add', P4], fresh(pick(P4, { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N } })));
    assert.equal(picksOf(both).length, 1);
    assert.match(item(both).detail, /当前存在1个商品暂不支持投放.*商品选择器不可选 <digits>：当前商品在该抖音号下已存在全域推商品-放量投放计划/);
});

// ---------------------------------------------------------------------------------------------------------------------
// What the picker marks unavailable: the product is not added

const REASONS = [
    ['an existing 控成本 plan', { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } }, PLAN_TEXTS.custom, ['existing-plan'], `控成本 ${C}`],
    ['an existing 放量 plan', { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N } }, PLAN_TEXTS.nobid, ['existing-plan'], `放量 ${N}`],
    ['a 控成本 and a 放量 plan', { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N } }, PLAN_TEXTS.customAndNobid, ['existing-plan'], `控成本 ${C}, 放量 ${N}`],
    ['gray-out, the page\'s words (23)', { row: { grayOutCheckResults: [{ type: 23 }] } }, GRAY_OUT_TEXTS[23], ['gray-out'], ''],
    ['gray-out, the platform\'s desc', { row: { grayOutCheckResults: [{ type: 10, desc: '平台的原话甲' }] } }, '平台的原话甲', ['gray-out'], ''],
    ['the shop\'s authorization is missing', { info: { roi2ShopAuthStatus: -1, roi2ShopAuthInitStatus: 3 } }, AUTH_ACTIONS.Apply.text, ['shop-authorization'], ''],
    ['isRoi2Limit (the page writes nothing)', { info: { isRoi2Limit: true } }, null, ['roi2-limit'], ''],
    ['a 渠道品 that is unavailable (the page writes nothing)', { row: { channel: { putStatus: '1' } } }, null, ['channel-unavailable'], ''],
];

test('each reason the picker gives for an unavailable product keeps it out of the plan, with the page\'s own words — a preview (exit 0, no request to show) and a run (FAILED, no update sent)', async () => {
    for (const [why, row, words, because, plans] of REASONS) {
        const tail = `${because.join(' / ')}${plans ? `；已有计划 ${plans}` : ''}`;
        const expected = words === null ? `商品选择器不可选 <digits>：选择器把这一行置灰，页面没有在行下写原因（${tail.replace(/\d{6,}/g, '<digits>')}）` : `商品选择器不可选 <digits>：${words}（${tail.replace(/\d{6,}/g, '<digits>')}）`;
        const pre = await go(['--id', PLAN, '--add', P2], fresh(pick(P2, row)));
        assert.equal(pre.code, 0, `${why}: ${pre.err}`);
        assert.equal(item(pre).outcome, 'PREVIEW', why);
        assert.ok(item(pre).detail.includes(expected), `${why}: ${item(pre).detail}`);
        assert.equal(pre.json().request, undefined, `${why}: nothing would be sent`);
        assert.equal(pre.json().bodyDiff, null, why);
        const run = await go(['--id', PLAN, '--add', P2, '--execute'], fresh(pick(P2, row)));
        assert.equal(run.code, 1, why);
        assert.equal(item(run).outcome, 'FAILED', why);
        assert.equal(item(run).notSent, true, why);
        assert.ok(item(run).detail.includes(expected), why);
        assert.deepEqual(updatesOf(run), [], why);
        assert.equal(run.json().platformWrites, 0, why);
        assert.deepEqual(run.state.plans[PLAN].products, [P1], `${why}: the plan is as it was`);
        const shown = run.json().reads.picker.products[0];
        assert.deepEqual([shown.id, shown.available, shown.unavailableBecause], [P2, false, because], why);
    }
});

test('one product out of two is unavailable: the edit is refused as a whole (one form, one request), the available one is not added either, and only the unavailable one is named', async () => {
    const r = await go(['--id', PLAN, '--add', `${P2},${P3}`, '--execute'], fresh(pick(P3, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } })));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /商品选择器不可选 <digits>：/);
    assert.equal((item(r).detail.match(/商品选择器不可选/g) ?? []).length, 1);
    assert.deepEqual(r.state.plans[PLAN].products, [P1]);
    assert.deepEqual(updatesOf(r), []);
});

test('the restore entry of an edit puts a removed product back through the same check: a product another plan has taken meanwhile is refused with the page\'s words', async () => {
    const r = await go(['--id', PLAN, '--to', `${P1},${P2}`, '--from', P1, '--execute'], fresh(pick(P2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } })));
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /商品选择器不可选 <digits>：当前商品在该抖音号下已存在全域推商品-控成本投放计划/);
    assert.deepEqual(updatesOf(r), []);
});

// ---------------------------------------------------------------------------------------------------------------------
// A product the shop's 全店托管 plan holds, a sentence that does not gray the row

test('a product held by the shop\'s 全店托管 plan is added (not blocked) and said — in platformEffects and on stderr before the send; the result names it; one that is not held says that none is', async () => {
    const held = (...ids) => fresh({ picker: Object.fromEntries(ids.map((id) => [id, { info: { isInUniPromShop: true } }])) });
    const r = await go(['--id', PLAN, '--add', `${P2},${P3}`, '--execute'], held(P2, P3));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(r.json().platformEffects.join('\n'), new RegExp(`The picker marks ${P2}, ${P3} as held by the shop's 全店托管 plan.*takes them over.*stops delivering them`, 's'));
    assert.match(r.err, new RegExp(`note: The picker marks ${P2}, ${P3} as held`));
    assert.ok(r.err.indexOf('as held by the shop') < r.err.indexOf('page not seen'), 'before the result');
    assert.deepEqual(r.state.plans[PLAN].products, [P1, P2, P3]);
    const some = await go(['--id', PLAN, '--add', `${P2},${P3}`], held(P3));
    assert.match(some.json().platformEffects.join('\n'), new RegExp(`The picker marks ${P3} as held by`));
    assert.doesNotMatch(some.json().platformEffects.join('\n'), new RegExp(`The picker marks ${P2}`));
    const none = await go(['--id', PLAN, '--add', P2], fresh());
    assert.match(none.json().platformEffects.join('\n'), /The picker marks none of the products as held by the shop's 全店托管 plan/);
});

test('an available product under which the page writes a sentence without graying it is added and said in the notes; a row without isCreateRoi2Limit too', async () => {
    const r = await go(['--id', PLAN, '--add', `${P2},${P3}`], fresh({ picker: { [P2]: { info: { roi2ShopAuthStatus: 0 } }, [P3]: { info: { isCreateRoi2Limit: undefined } } } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'PREVIEW');
    const notes = r.json().notes.filter((x) => x.startsWith('product picker:'));
    assert.equal(notes.length, 2);
    assert.match(notes[0], new RegExp(`商品 ${P2}：页面在行下写了「${AUTH_ACTIONS.Apply.text}」`), 'the fixture\'s 抖音号 is 自运营, not 官方: no init status, so 「点此申请」');
    assert.match(notes[1], new RegExp(`商品 ${P3}：选品器的行里没有 isCreateRoi2Limit`));
});

// ---------------------------------------------------------------------------------------------------------------------
// What stops the run

const STOPS = [
    ['a product the picker does not list', pick(P2, null), 1, /\[PRODUCT_NOT_FOUND\].*list-products 商品 3600000000000000012: the picker does not list this product/],
    ['the product listed twice', { pickerRows: (kw) => [pickerRow(kw), pickerRow(kw)] }, 1, /\[SCHEMA_MISMATCH\].*listed 2 times/],
    ['no data', { pickerAnswer: { status_code: 0 } }, 1, /\[SCHEMA_MISMATCH\].*"data" is missing/],
    ['no total', { pickerAnswer: list({ productListInfos: [], pagination: {} }) }, 1, /\[SCHEMA_MISMATCH\].*"totalNum" is missing/],
    ['isCreateRoi2Limit as text', pick(P2, { info: { isCreateRoi2Limit: 'true' } }), 1, /\[SCHEMA_MISMATCH\].*"isCreateRoi2Limit" is "true"/],
    ['the platform refuses', { pickerAnswer: { status_code: 40001, message: '参数错误甲' } }, 1, /\[PLATFORM_ERROR\].*参数错误甲/],
    ['a wall', { pickerAnswer: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }, 76, /\[RISK_CONTROL\]/],
    ['an account that is not a 抖店 account', { accountInfo: { ecpAccountType: 2 } }, 1, /\[NOT_MODELLED\].*ecpAccountType 2 BuyinEcDaren.*no write was sent/],
    ['a 抖音号 that is only a 联盟达人', { aweme: awemeInfo({ authTypes: [4], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } }) }, 1, /\[NOT_MODELLED\].*联盟达人/],
    ['no account type', { accountInfo: { ecpAccountType: undefined } }, 1, /\[SCHEMA_MISMATCH\].*"accountInfo\.ecpAccountType" is missing, not an integer/],
    ['a whitelist flag the drawer reads as text', { whitelist: { ...fresh().whitelist, inStarWhiteList: 'true' } }, 1, /\[SCHEMA_MISMATCH\].*"inStarWhiteList" is "true", not true\/false/],
];

test('a product the picker does not list, an answer of another shape, a refusal, a wall, an account or 抖音号 whose drawer is another request: the edit STOPS — in a preview and in a run, nothing is sent', async () => {
    for (const [why, over, code, words] of STOPS) {
        for (const execute of [false, true]) {
            const label = `${why}${execute ? ' (run)' : ' (preview)'}`;
            const r = await go(['--id', PLAN, '--add', P2, ...(execute ? ['--execute'] : [])], fresh(over));
            assert.equal(r.code, code, `${label}: ${r.err}`);
            assert.match(r.err, words, label);
            assert.equal(r.out, '', `${label}: no result`);
            assert.deepEqual(updatesOf(r), [], label);
            assert.ok(!r.err.includes(AWEME), `${label}: the 抖音号 is not repeated`);
        }
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// Immediately before the send

/** A picker whose rows for a product change with the round: round 1 = the lookups of the verdict, round 2 = the ones just before the send. */
const rounds = (n, byRound) => {
    let calls = 0;
    return (keyword) => {
        calls += 1;
        return [pickerRow(keyword, byRound(calls <= n ? 1 : 2, keyword) ?? {})];
    };
};

test('just before the send the picker is read again, AHEAD of the plan and its excluded materials: a product that has become unavailable stops the run with the page\'s words — STATE_CONFLICT, nothing sent, and nothing else is read', async () => {
    const row = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } };
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ pickerRows: rounds(1, (round) => (round === 2 ? row : {})) }));
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the product picker, read again immediately before the send, marks a product unavailable: 商品选择器不可选 <digits>：当前商品在该抖音号下已存在全域推商品-控成本投放计划.*nothing was sent/);
    assert.deepEqual(updatesOf(r), []);
    assert.deepEqual(r.state.plans[PLAN].products, [P1]);
    assert.deepEqual(r.seen.slice(-3), [`POST ${P.productDetail}`, PICK, PICK], 'both lookups, then nothing: the refusal ends the check, so the plan and its excluded materials are not read again; no update');
});

test('just before the send a product newly held by the 全店托管 plan stops the run too; a lookup that cannot be read, a wall (76) and the login gone (77) stop it with nothing sent', async () => {
    const held = { info: { isInUniPromShop: true } };
    const newly = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ pickerRows: rounds(1, (round) => (round === 2 ? held : {})) }));
    assert.equal(item(newly).outcome, 'STATE_CONFLICT');
    assert.match(item(newly).detail, /now marks <digits> as held by the shop's 全店托管 plan, which it did not when the plan was prepared/);
    assert.deepEqual(updatesOf(newly), []);
    const same = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ pickerRows: rounds(1, () => held) }));
    assert.equal(same.code, 0, same.err);
    const second = (answer) => {
        let calls = 0;
        return (kw, q, n) => {
            calls += 1;
            return calls <= 1 ? list({ productListInfos: [pickerRow(kw)], pagination: { totalNum: '1' } }) : answer;
        };
    };
    for (const [why, answer, code, words] of [
        ['no longer listed', list({ productListInfos: [], pagination: { totalNum: '0' } }), 1, /the pre-send check could not complete: \[PRODUCT_NOT_FOUND\]/],
        ['another shape', list({ productListInfos: {}, pagination: { totalNum: '0' } }), 1, /the pre-send check could not complete: \[SCHEMA_MISMATCH\]/],
        ['the login words', { status_code: 40101, message: '登录信息已失效，请重新登录' }, 77, /./],
    ]) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ pickerAnswer: second(answer) }));
        assert.equal(r.code, code, `${why}: ${r.err}`);
        assert.deepEqual(updatesOf(r), [], why);
        assert.equal(r.seen.at(-1), PICK, `${why}: the lookup was the last read — the check ended there, the plan and its excluded materials were not read after it`);
        if (code === 1) assert.match(item(r).detail, words, why);
    }
});

test('the form\'s own re-reads come LAST: the picker\'s second round is asked ahead of them, so the plan and its excluded materials are read by the requests nearest the write — a plan that moved, or excluded materials added, are found after both rounds', async () => {
    const moved = fresh();
    moved.onDetail = (id, n) => { if (n === 2) moved.plans[PLAN].budget = '45600000'; };
    const m = await go(['--id', PLAN, '--add', P2, '--execute'], moved);
    assert.equal(item(m).outcome, 'STATE_CONFLICT');
    assert.equal(picksOf(m).length, 2, 'both rounds were made: the picker comes first');
    assert.equal(m.seen.at(-1), DETAIL, 'the plan\'s re-read is the last read, and the materials are not read after a plan that moved');
    const excluded = fresh();
    excluded.onBlocks = (n) => { if (n === 2) excluded.blocks = { ...excluded.blocks, blockVideoMaterial: [{ videoId: 'v', productId: P1 }] }; };
    const e = await go(['--id', PLAN, '--add', P2, '--execute'], excluded);
    assert.equal(item(e).outcome, 'STATE_CONFLICT');
    assert.equal(picksOf(e).length, 2, 'both rounds were made');
    assert.deepEqual(e.seen.slice(-3), [PICK, DETAIL, BLOCKS], 'the excluded materials are the last read');
    assert.deepEqual(updatesOf(e), []);
    // a run that goes on: nothing but the write stands between the two re-reads and it — however many products were looked up
    const run = await go(['--id', PLAN, '--add', `${P2},${P3},${P5}`, '--execute'], fresh());
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(run.seen.slice(-4), [DETAIL, BLOCKS, UPDATE, DETAIL], 'the plan, its excluded materials, the write, the read-back');
});

test('the other whole-form commands ask the picker nothing: their reads are the ones they always made', async () => {
    // plan-edit-products is the only one with a product field; this one, with nothing to add, is the same run it was
    const r = await go(['--id', PLAN, '--remove', P1], twoProducts());
    assert.deepEqual(r.seen, [...FORM_READS]);
});

// ---------------------------------------------------------------------------------------------------------------------
// The result and the help

test('the result shows what the picker said about each product added and nothing of the product itself', async () => {
    const r = await go(['--id', PLAN, '--add', P2], fresh({ picker: { [P2]: { info: { name: '测试金丝雀商品名', shopName: '测试金丝雀店铺', priceLower: 987654, sellNum: 7654, purchasableStockNum: 4321, categoryDetail: { firstCname: '金丝雀类目' } } } } }));
    const text = r.out + r.err;
    for (const canary of ['测试金丝雀商品名', '测试金丝雀店铺', '987654', '7654', '4321', '金丝雀类目', AWEME, AAVID, SHOP]) assert.ok(!text.includes(canary), `the result does not print ${canary}`);
    assert.deepEqual(Object.keys(r.json().reads.picker.products[0]).sort(), ['available', 'existingPlans', 'flags', 'grayOut', 'id', 'inShopPlan', 'reason', 'shopAuthorization', 'unavailableBecause']);
    assert.match(r.json().reads.picker.evidence, /^B — /);
    assert.equal(r.json().reads.picker.evidence, PRECHECK_EVIDENCE, 'the result carries the module\'s evidence sentence');
});

test('the help says what the check reads for the products being added, how many requests, what it blocks and what it stops on — and no longer says the picker\'s flags are not read', () => {
    const flat = planEditProducts.help.replace(/\s+/g, ' ');
    for (const words of [
        /reads that mark for every product being ADDED \(the ones the plan holds already are not looked at; a run that adds nothing makes none of these reads\): ONE GET list-products per product/,
        /That is N requests before it decides \(a preview makes them too\) and the same N again immediately before the send, ahead of the last re-reads of the plan and of its excluded materials \(those two stay the last reads before the send\): 2N extra requests/,
        /2N extra requests for a run that sends/,
        /nothing is let through as unknown \(a preview stops the same way, with the error and no result\)/,
        /The one exception is the second round: a product it finds held that the first round did not mark \(so the takeover announced before the send would not cover it\) stops the run with STATE_CONFLICT, nothing sent/,
        /BLOCKS the plan with the page's own words and the plans that hold it by kind/,
        /nothing is let through as unknown/,
        new RegExp(`is NOT blocked \\(the page lets the operator pick it\\): the page's sentence 「${SHOP_PLAN_NOTICE}」 is in platformEffects and on stderr before a real write`),
        /Adding a product that the shop's 全店托管 plan holds/,
    ]) assert.match(flat, words);
    assert.doesNotMatch(flat, /does not read those flags|does not read that mark/);
    assert.ok(PAGE_TEXTS.undeliveredOnly.length > 0 && flat.includes(PAGE_TEXTS.undeliveredOnly), 'the help names the box that is off');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import * as products from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as aigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as qcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as start from '../src/commands/qianchuan/plan-edit-start.mjs';
import {
    AAVID, AWEME, NICK, NOW, OTHER_SHOP, P, P1, P2, P3, P4, P6, PLAN, SHOP, USER, adDetailOf, awemeInfo, creative, formPlan, fresh, pageFactory, platform, raw,
} from './qianchuan-edit-form-helpers.mjs';

// The refusals of the four whole-form write commands, watched at the lowest level the fake page transport offers (the requests that would reach the page): every refusal
// sends no write, in a preview and in a run, for every command; a run that is sent is sent ONCE and is the only request that is not a read; nothing is registered for
// the interrupt snapshot until the write is in flight; nothing a result prints names the account, the shop, the 抖音号 or a product. Every id, name and number here is made up.

const READS = new Set([P.adDetail, P.userInfo, P.whitelist, P.preCheck, P.shopLimit, P.risk, P.aweme, P.blocks, P.checkText, P.productDetail, P.listProducts, P.brother]);
const READ_POSTS = new Set([P.preCheck, P.productDetail, P.brother]);

async function run(module, name, argv, state, { env = {}, tabs = null, csrf = null } = {}) {
    const factory = pageFactory(platform(state), { csrf, tabs });
    const out = [];
    const err = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, now: () => NOW, sleep: async () => {},
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
    });
    let json = null;
    try { json = JSON.parse(out.join('')); } catch { /* not JSON */ }
    return { code, out: out.join(''), err: err.join(''), json, factory };
}

function assertNothingWritten(r, label) {
    const sent = r.factory.sent;
    assert.equal(sent.filter((s) => s.path === P.update).length, 0, `${label}: no update`);
    for (const s of sent) {
        assert.ok(READS.has(s.path), `${label}: unexpected path ${s.method} ${s.path}`);
        if (s.method !== 'GET') assert.ok(READ_POSTS.has(s.path), `${label}: unexpected POST ${s.path}`);
    }
    if (r.json) assert.equal(r.json.platformWrites ?? 0, 0, `${label}: platformWrites`);
    assert.equal(r.factory.closed, r.factory.made, `${label}: closed`);
}

const COMMANDS = [
    { name: 'plan-edit-products', module: products, argv: ['--id', PLAN, '--add', P2] },
    { name: 'plan-edit-form-aigc', module: aigc, argv: ['--id', PLAN, '--to', 'off'] },
    { name: 'plan-edit-qcpx', module: qcpx, argv: ['--id', PLAN, '--to', 'off'] },
    { name: 'plan-edit-start', module: start, argv: ['--id', PLAN, '--to', '2026-10-12'] },
];

const withCreative = (mutate) => { const c = creative(P1); mutate(c); return { creatives: { [P1]: c } }; };
const planWith = (over) => () => fresh({ plans: { [PLAN]: formPlan(over) } });
const brokenDetail = (edit) => () => {
    const s = fresh();
    s.detailBroken = (id) => { const j = adDetailOf(id, s.plans[id], s.catalog); edit(j.data); return j; };
    return s;
};
const blocks = (over) => () => fresh({ blocks: { blockVideoMaterial: [], blockImageMaterials: [], grayBlockVideoMaterial: [], grayBlockImageMaterial: [], ...over } });

// [label, state factory, exit code of a run]
const SHARED_REFUSALS = [
    ['deleted', planWith({ adDeliveryType: 4, adDeliveryName: '已删除' }), 1],
    ['放量', planWith({ smartBidType: 7 }), 1],
    // (a plan whose first read says 乘方, adlabScene 1, is no longer refused here: it takes the multi 乘方 edit form's own read and run — test/qianchuan-edit-overall-*.test.mjs hold its refusals)
    ['推直播间', planWith({ marGoal: 2 }), 1],
    ['全店托管 (autoManageCmd.isUniPromShop)', brokenDetail((d) => { d.adDetailInfo.autoManageCmd.isUniPromShop = true; }), 1],
    ['全店托管 (adDetailInfo.uniPromShopId)', brokenDetail((d) => { d.adDetailInfo.uniPromShopId = '7000000000000000001'; }), 1],
    ['schedule 3', planWith({ scheduleType: 3 }), 1],
    ['cost items', planWith({ costItems: [1] }), 1],
    ['video material', planWith(withCreative((c) => { c.createCreativeInfo.proceduralCreative = { videoMaterial: [{ videoId: 'v' }] }; })), 1],
    ['image material', planWith(withCreative((c) => { c.createCreativeInfo.proceduralCreative = { imageMaterial: [{ imageId: 'i' }] }; })), 1],
    ['title material', planWith(withCreative((c) => { c.createCreativeInfo.proceduralCreative = { titleMaterial: [{ title: 't' }] }; })), 1],
    ['two 抖音号', planWith({ boundUsers: [AWEME, '9200000000000012'] }), 1],
    ['no 抖音号', planWith({ boundUsers: [] }), 1],
    ['no ROI goal', planWith({ ecpRoi2Goal: undefined }), 1],
    ['locked', planWith({ editable: false, editMsg: '计划审核中' }), 1],
    ['empty name', planWith({ name: '' }), 1],
    ['over-long name', planWith({ name: '计'.repeat(51) }), 1],
    ['emoji in the name', planWith({ name: '测试😀' }), 1],
    ['budget below the lowest', planWith({ budget: '29900000' }), 1],
    ['budget with five decimals', planWith({ budget: '30012345' }), 1],
    ['ROI goal out of range', planWith({ ecpRoi2Goal: 10001 }), 1],
    ['ROI goal with three decimals', planWith({ ecpRoi2Goal: 2.505 }), 1],
    ['precheck fail', () => fresh({ preCheck: { availableType: 2, optUnavailableReason: '不可编辑' } }), 1],
    ['precheck partial', () => fresh({ preCheck: { availableType: 3 } }), 1],
    ['precheck garbled', () => fresh({ preCheck: { availableType: 9 } }), 1],
    ['precheck without availableType', () => fresh({ preCheck: {} }), 1],
    ['shop forbid', () => fresh({ shopLimit: { shopLimitStatus: 2, reason: '' } }), 1],
    ['risk reject', () => fresh({ risk: { decision: { reject: true, rejectShowMsg: '账户存在风险' } } }), 76],
    ['aweme no permission', () => fresh({ aweme: awemeInfo({ hasShopPermission: false }) }), 1],
    ['aweme other id', () => fresh({ aweme: awemeInfo({ userId: '9200000000000099' }) }), 1],
    ['aweme gray flag of another type', () => fresh({ aweme: awemeInfo({ authorPureBlockHitGray: 'yes' }) }), 1],
    ['excluded video', blocks({ blockVideoMaterial: [{ videoId: 'v', productId: P1 }] }), 1],
    ['excluded atlas', blocks({ blockImageMaterials: [{ awemeItemId: 'a', productId: P1 }] }), 1],
    ['gray video', blocks({ grayBlockVideoMaterial: [{ videoId: 'g' }] }), 1],
    ['gray image', blocks({ grayBlockImageMaterial: [{ awemeItemId: 'g' }] }), 1],
    ['excluded list of another shape', blocks({ blockVideoMaterial: { [P1]: [{ videoId: 'v' }] } }), 1],
    ['danger word', () => fresh({ dangerWords: ['最'] }), 1],
    ['star drift', planWith({ star: true }), 1],
    ['name drift', planWith({ name: ' 测试计划A ' }), 1],
    ['nickname drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeSetting.creativeSource = '旧昵称'; })), 1],
    ['hideInAweme drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeSetting.hideInAweme = false; })), 1],
    ['isUserEdit drift', planWith(withCreative((c) => { c.isUserEdit = true; })), 1],
    ['creativeType drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeType = 1; })), 1],
    ['creative iesCoreUserId drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeSetting.iesCoreUserId = '9200000000000077'; })), 1],
    ['plan creative user drift', planWith({ planCreativeUser: '9200000000000077' }), 1],
    ['creative of a product not listed', planWith({ extraCreatives: [creative(P3)] }), 1],
    ['listed product without creative', planWith({ products: [P1, P3], creatives: { [P1]: creative(P1) } }), 1],
    ['aigc authorization changed', () => fresh({ preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }), 1],
    ['整体支付ROI without the 抖音号 gray flag', () => fresh({
        plans: { [PLAN]: formPlan({ deepExternalAction: 326, extraInfo: { authorPureBlockHitGray: true } }) }, whitelist: { ...fresh().whitelist, pureroi_full_cut_switch: true },
    }), 1],
    ['detail wall', () => { const s = fresh(); s.detailBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }); return s; }, 76],
    ['detail login', () => { const s = fresh(); s.detailBroken = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }); return s; }, 77],
    ['detail another plan', () => { const s = fresh(); s.detailBroken = (id) => adDetailOf('1000000000000000009', s.plans[id], s.catalog); return s; }, 1],
    ['detail time no date can show', planWith({ modifyTime: '99999999999999' }), 1],
    ['start after end drift', planWith({ startTime: '0' }), 1],
];

for (const cmd of COMMANDS) {
    test(`${cmd.name}: every shared refusal sends no write, in a preview and in a run`, async () => {
        for (const [label, make, code] of SHARED_REFUSALS) {
            const p = await run(cmd.module, cmd.name, cmd.argv, make());
            assertNothingWritten(p, `${cmd.name} preview ${label}`);
            assert.ok([0, 1, 76, 77].includes(p.code), `${cmd.name} preview ${label}: code ${p.code}`);
            const r = await run(cmd.module, cmd.name, [...cmd.argv, '--execute'], make());
            assertNothingWritten(r, `${cmd.name} run ${label}`);
            assert.equal(r.code, code, `${cmd.name} run ${label}: code ${r.code} ${r.err.slice(0, 300)}`);
            if (r.json) {
                const it = r.json.items[0];
                assert.ok(it.notSent === true || it.outcome === 'NO_CHANGE_NEEDED' || it.outcome === 'STATE_CONFLICT', `${cmd.name} run ${label}: ${it.outcome}`);
            }
        }
    });

    test(`${cmd.name}: a plan that moves before the send, another login, HTTP, several tabs, usage errors — nothing written`, async () => {
        // the plan moves between the form's read and the send (the 2nd adDetail read is the pre-send one); its excluded materials too (the 2nd blocks read)
        for (const [label, mut] of [['budget', (pl) => { pl.budget = '45600000'; }], ['modifyTime', (pl) => { pl.modifyTime = '1789500777'; }], ['lock', (pl) => { pl.editable = false; }],
            ['product added elsewhere', (pl) => { pl.products = [...pl.products, P3]; pl.creatives[P3] = creative(P3); }], ['name', (pl) => { pl.name = '测试计划改'; }]]) {
            const s = fresh();
            s.onDetail = (id, n) => { if (n === 2 && id === PLAN) mut(s.plans[PLAN]); };
            const r = await run(cmd.module, cmd.name, [...cmd.argv, '--execute'], s);
            assertNothingWritten(r, `${cmd.name} moved ${label}`);
            assert.equal(r.json.items[0].outcome, 'STATE_CONFLICT', `${cmd.name} moved ${label}`);
            assert.equal(r.code, 1);
        }
        for (const [label, added] of [['video', { blockVideoMaterial: [{ videoId: 'v', productId: P1 }] }], ['image set', { blockImageMaterials: [{ awemeItemId: 'a', productId: P1 }] }]]) {
            const s = fresh();
            s.onBlocks = (n) => { if (n === 2) s.blocks = { ...s.blocks, ...added }; };
            const r = await run(cmd.module, cmd.name, [...cmd.argv, '--execute'], s);
            assertNothingWritten(r, `${cmd.name} excluded ${label} added`);
            assert.equal(r.json.items[0].outcome, 'STATE_CONFLICT', `${cmd.name} excluded ${label} added`);
        }
        // another shop: exit 79 with only the identity read
        const id = await run(cmd.module, cmd.name, [...cmd.argv, '--execute', '--expect-shop-id', SHOP], fresh({ shop: OTHER_SHOP }));
        assert.equal(id.code, 79, id.err);
        assert.deepEqual(id.factory.sent.map((s) => s.path), [P.userInfo]);
        // --transport http: a usage error, no transport made
        for (const extra of [['--transport', 'http'], ['--transport', 'http', '--execute']]) {
            const h = await run(cmd.module, cmd.name, [...cmd.argv, ...extra], fresh());
            assert.equal(h.code, 2, `${cmd.name} ${extra.join(' ')}`);
            assert.equal(h.factory.made, 0);
            assert.deepEqual(h.factory.sent, []);
        }
        // DY_TRANSPORT=http never makes it an HTTP write
        const env = await run(cmd.module, cmd.name, [...cmd.argv], fresh(), { env: { DY_TRANSPORT: 'http' } });
        assert.equal(env.factory.transports[0].kind, 'page');
        // several 千川 tabs on two accounts without --aavid: refused, preview too, nothing sent
        for (const extra of [[], ['--execute']]) {
            const m = await run(cmd.module, cmd.name, [...cmd.argv, ...extra], fresh(), { tabs: { candidates: 2, accounts: 2 } });
            assert.equal(m.code, 2, `${cmd.name} multi-tab ${extra.join(' ')}: ${m.err.slice(0, 200)}`);
            assert.deepEqual(m.factory.sent, []);
        }
        // a malformed --aavid before anything
        const a = await run(cmd.module, cmd.name, [...cmd.argv, '--aavid', '12x', '--execute'], fresh());
        assert.equal(a.code, 2);
        assert.equal(a.factory.made, 0);
        // a preview of a valid change sends no update
        const pv = await run(cmd.module, cmd.name, cmd.argv, fresh());
        assertNothingWritten(pv, `${cmd.name} preview`);
        assert.equal(pv.code, 0, pv.err);
        assert.equal(pv.json.items[0].outcome, 'PREVIEW');
        // an existing --out is refused before anything
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-refusals-'));
        const outFile = path.join(dir, 'r.json');
        fs.writeFileSync(outFile, '{}');
        const o = await run(cmd.module, cmd.name, [...cmd.argv, '--execute', '--out', outFile], fresh());
        assert.equal(o.code, 2);
        assert.equal(o.factory.made, 0);
    });

    test(`${cmd.name}: a preview and a run print nothing that names the account, the shop, the 抖音号 or a product`, async () => {
        const csrf = 'ceshi-csrf-token-zz';
        for (const extra of [[], ['--execute']]) {
            const r = await run(cmd.module, cmd.name, [...cmd.argv, ...extra], fresh(), { csrf });
            assert.equal(r.code, 0, r.err);
            const all = r.out + r.err;
            for (const secret of [AAVID, SHOP, OTHER_SHOP, USER, AWEME, NICK, csrf, 'ceshi_unique_a', 'ceshi_show_a', 'ceshi_short_a', '测试店铺', 'example.invalid', 'tos-ceshi', '测试商品1']) {
                assert.ok(!all.includes(secret), `${cmd.name} ${extra.join(' ') || 'preview'}: prints ${secret}`);
            }
        }
    });
}

// The flags of get-whitelist the form consults, as `window.whiteList.x` (edit-form-reads.mjs readEditAccountFacts): absent and null are false, a boolean is itself, anything else
// is a changed answer the page's code would read by its JavaScript truthiness — which this tool does not guess at.
const WHITELIST_FLAGS = ['uni_material_unlimited', 'gray_block_material_cancel', 'uni_modify_delivery_date', 'hitProductNobidAllowList', 'inFrozenStarWhiteList',
    'inFrozenStarOrAllianceWhiteList', 'pureroi_full_cut_switch', 'qcpx_default_open_offline', 'uni_live_migration'];
// The fields of user/info the form reads (the submit gate's account type, the A/B parameters), each with the words of its refusal.
const USER_INFO_SHAPES = [
    ['accountInfo a list', (d) => { d.accountInfo = []; }, /"accountInfo" is a list, not an object/],
    ['advertiserRole text', (d) => { d.accountInfo.advertiserRole = 'x'; }, /"accountInfo\.advertiserRole" is a string, not an integer/],
    ['advertiserRole with a fraction', (d) => { d.accountInfo.advertiserRole = 1.5; }, /"accountInfo\.advertiserRole" is a number, not an integer/],
    ['isDouyinRetail text', (d) => { d.accountInfo.isDouyinRetail = 'yes'; }, /"accountInfo\.isDouyinRetail" is a string, not a boolean/],
    ['abInfo a list', (d) => { d.abInfo = []; }, /"abInfo" is a list, not an object/],
    ['abInfo.parameters an object', (d) => { d.abInfo.parameters = {}; }, /"abInfo\.parameters" is an object, not a JSON text/],
    ['abInfo.parameters not JSON', (d) => { d.abInfo.parameters = '{'; }, /"abInfo\.parameters" is not valid JSON/],
    ['abInfo.parameters a list', (d) => { d.abInfo.parameters = '[]'; }, /"abInfo\.parameters" is not a JSON object/],
];

for (const cmd of COMMANDS) {
    test(`${cmd.name}: the account's start-up answers fail closed — a whitelist flag or a user/info field of another type than the page reads is SCHEMA_MISMATCH naming it, nothing sent; absent and null read as the page reads them`, async () => {
        const refuses = async (label, state, words, extras = [[], ['--execute']]) => {
            for (const extra of extras) {
                const r = await run(cmd.module, cmd.name, [...cmd.argv, ...extra], state());
                const what = `${cmd.name} ${label} ${extra.join(' ') || 'preview'}`;
                assertNothingWritten(r, what);
                assert.notEqual(r.code, 0, what);
                assert.match(r.err, words, `${what}: ${r.err.slice(0, 300)}`);
                assert.equal(r.json, null, `${what}: no result is printed for an answer that cannot be read`);
            }
        };
        for (const flag of WHITELIST_FLAGS) {
            const words = new RegExp(`SCHEMA_MISMATCH.*"${flag}" is (a string|a number|an object|a list), not a boolean`);
            await refuses(`${flag} 'yes'`, () => fresh({ whitelist: { ...fresh().whitelist, [flag]: 'yes' } }), words);
            for (const bad of [1, 0, {}, []]) await refuses(`${flag} ${JSON.stringify(bad)}`, () => fresh({ whitelist: { ...fresh().whitelist, [flag]: bad } }), words, [['--execute']]);
        }
        for (const [label, patch, words] of USER_INFO_SHAPES) {
            await refuses(label, () => fresh({ userInfoPatch: patch }), new RegExp(`SCHEMA_MISMATCH.*${words.source}`));
        }
        // absent and null are what the page reads as "not set": no refusal for them (a command's own rule may still stop the plan, but never as a changed answer); a preview, so nothing is written
        for (const make of [() => fresh({ whitelist: {} }), () => fresh({ whitelist: Object.fromEntries(WHITELIST_FLAGS.map((f) => [f, null])) }),
            () => fresh({ userInfoPatch: (d) => { d.abInfo = null; d.accountInfo.advertiserRole = null; d.accountInfo.isDouyinRetail = null; } }),
            () => fresh({ userInfoPatch: (d) => { delete d.abInfo; delete d.accountInfo.advertiserRole; } }),
            () => fresh({ userInfoPatch: (d) => { d.abInfo.parameters = null; } })]) {
            const r = await run(cmd.module, cmd.name, cmd.argv, make());
            assertNothingWritten(r, `${cmd.name} unset`);
            assert.doesNotMatch(r.err, /SCHEMA_MISMATCH/, `${cmd.name}: ${r.err.slice(0, 300)}`);
            assert.notEqual(r.json, null, `${cmd.name}: a result is printed`);
        }
    });
}

test('plan-edit-products: its own limits send nothing', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `37000000000000000${String(i).padStart(2, '0')}`);
    const full = () => {
        const s = fresh({ plans: { [PLAN]: formPlan({ products: many, creatives: Object.fromEntries(many.map((x) => [x, creative(x)])) }) } });
        for (const x of many) s.catalog[x] = { name: '测试商品', tags: undefined, channel: undefined, desc: undefined };
        return s;
    };
    for (const [label, argv, make] of [
        ['remove the last', ['--id', PLAN, '--remove', P1], () => fresh()],
        ['31 products', ['--id', PLAN, '--add', P2], full],
        ['not found', ['--id', PLAN, '--add', P6], () => fresh()],
        ['undeliverable', ['--id', PLAN, '--add', P4], () => fresh()],
        ['--from mismatch', ['--id', PLAN, '--add', P2, '--from', P3], () => fresh()],
    ]) {
        for (const extra of [[], ['--execute']]) {
            const r = await run(products, 'plan-edit-products', [...argv, ...extra], make());
            assertNothingWritten(r, `products ${label} ${extra.join(' ')}`);
        }
    }
});

test('plan-edit-form-aigc, plan-edit-qcpx and plan-edit-start: their own rules send nothing', async () => {
    const cases = [
        [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'off'], () => fresh({ abParams: {} })],
        [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'off'], () => fresh({ aweme: awemeInfo({ authTypes: [4] }) })],
        [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'off'], () => fresh({ aweme: awemeInfo({ authTypes: [1], highestAuthType: 2 }) })],
        [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'off'], () => fresh({ aweme: awemeInfo({ authTypes: [5], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } }) })],
        [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'off'], () => fresh({ plans: { [PLAN]: formPlan({ aigcEditable: false }) } })],
        [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'off', '--from', 'off'], () => fresh()],
        [qcpx, 'plan-edit-qcpx', ['--id', PLAN, '--to', 'on'], () => fresh({ plans: { [PLAN]: formPlan({ qcpxMode: 0 }) } })],
        [qcpx, 'plan-edit-qcpx', ['--id', PLAN, '--to', 'on'], () => fresh({ plans: { [PLAN]: formPlan({ qcpxMode: 3 }) } })],
        [qcpx, 'plan-edit-qcpx', ['--id', PLAN, '--to', 'off'], () => fresh({ plans: { [PLAN]: formPlan({ qcpxAllowed: false }) } })],
        [start, 'plan-edit-start', ['--id', PLAN, '--to', '2026-10-12'], () => fresh({ whitelist: { ...fresh().whitelist, uni_modify_delivery_date: false } })],
        [start, 'plan-edit-start', ['--id', PLAN, '--to', '2026-10-12'], () => fresh({ plans: { [PLAN]: formPlan({ scheduleType: 1 }) } })],
        [start, 'plan-edit-start', ['--id', PLAN, '--to', '2026-10-31'], () => fresh()],
    ];
    for (const [module, name, argv, make] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await run(module, name, [...argv, ...extra], make());
            assertNothingWritten(r, `${name} ${argv.join(' ')} ${extra.join(' ')}`);
            if (extra.length) assert.notEqual(r.code, 0, `${name} ${argv.join(' ')}`);
        }
    }
    // usage errors: nothing is made
    for (const [module, name, argv] of [
        [start, 'plan-edit-start', ['--id', PLAN, '--to', '2026-09-30', '--execute']], [start, 'plan-edit-start', ['--id', PLAN, '--to', '2038-01-02']],
        [start, 'plan-edit-start', ['--id', PLAN, '--to', '2026-02-30']], [qcpx, 'plan-edit-qcpx', ['--id', PLAN, '--to', '2']], [aigc, 'plan-edit-form-aigc', ['--id', PLAN, '--to', 'true']],
        [products, 'plan-edit-products', ['--id', PLAN, '--to', '']],
    ]) {
        const r = await run(module, name, argv, fresh());
        assert.equal(r.code, 2, `${name} ${argv.join(' ')}`);
        assert.equal(r.factory.made, 0);
    }
});

test('a run that is sent is sent ONCE, is the only request that is not a read, and a lost answer is never re-sent: after it only one read-back of the plan', async () => {
    for (const cmd of COMMANDS) {
        for (const mode of ['ok', 'lost', 'empty', 'refuse', 'wall', 'login', 'nodata', 'stranger', 'ignored']) {
            const r = await run(cmd.module, cmd.name, [...cmd.argv, '--execute'], fresh({ write: mode }));
            const updates = r.factory.sent.filter((s) => s.path === P.update);
            assert.equal(updates.length, 1, `${cmd.name} ${mode}`);
            assert.deepEqual(r.factory.sent.filter((s) => !READS.has(s.path)).map((s) => s.path), [P.update], `${cmd.name} ${mode}`);
            if (mode !== 'ok') assert.notEqual(r.code, 0, `${cmd.name} ${mode}`);
            const after = r.factory.sent.slice(r.factory.sent.indexOf(updates[0]) + 1);
            assert.ok(after.every((s) => s.path === P.adDetail && s.method === 'GET'), `${cmd.name} ${mode}: after the write only adDetail reads (${after.map((s) => s.path).join(',')})`);
            assert.ok(after.length <= 1, `${cmd.name} ${mode}: one read-back at most`);
        }
    }
});

test('the interrupt snapshot: while ad/update is in flight it names the endpoint and the plan and nothing else; while the plan is read (or re-read) nothing is registered', async () => {
    for (const cmd of COMMANDS) {
        const state = fresh();
        const lines = [];
        const hooksDuringReads = [];
        const inner = platform(state);
        const handler = async (req) => {
            if (req.url.pathname !== P.update) {
                hooksDuringReads.push(interruptRegistry().hooks.length);
                return inner(req);
            }
            await runInterruptHooks(200, (text) => lines.push(text));
            return inner(req);
        };
        const factory = pageFactory(handler, {});
        const out = [];
        const err = [];
        const code = await main(['qianchuan', cmd.name, ...cmd.argv, '--execute'], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, now: () => NOW, sleep: async () => {},
            makeTransport: factory.make, commands: { qianchuan: { [cmd.name]: cmd.module } },
        });
        assert.equal(code, 0, err.join(''));
        const said = lines.join('');
        assert.match(said, /^\[INTERRUPTED\] a write request of this run was in flight \(endpoint: ad\/update\)/, cmd.name);
        assert.ok(said.includes(PLAN), `${cmd.name}: names the plan`);
        assert.ok(!said.includes(AAVID) && !said.includes(AWEME) && !said.includes(NICK), `${cmd.name}: nothing else`);
        assert.ok(hooksDuringReads.every((n) => n === 0), `${cmd.name}: no hook while reading (${hooksDuringReads.join(',')})`);
        assert.equal(interruptRegistry().hooks.length, 0, `${cmd.name}: the hook is taken off after the write`);
    }
});

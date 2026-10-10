// Shared by the differential test of the 乘方 EDIT work (not a test file: no ".test." in the name): the scenarios in which the six form-level edit commands of 千川 — `plan-edit-detail`,
// `plan-edit-qcpx`, `plan-edit-form-aigc`, `plan-edit-start`, `plan-edit-products` and `plan-edit-schedule` — are run against the fake platforms of test/qianchuan-edit-form-helpers.mjs (the
// whole-form commands and the detail) and test/qianchuan-plan-edit-helpers.mjs (`plan-edit-schedule`'s batch request) for plans that are NOT 乘方 plans — a 全域 plan (adlabScene 0), a plan whose
// detail says no scene at all and one that says a scene the tool does not know (2) — and the digests of what each run sent and said.
//
// The digests in test/qianchuan-edit-overall-differential.fixture.json were recorded from the commands as they were at main e26b090, BEFORE the 乘方 edit work (the source tree of that commit and
// this directory's harness: only `src/` differs; the helpers are the ones of e26b090, which this work did not touch). The test that compares them
// (qianchuan-edit-overall-differential.test.mjs) is the proof that for every plan that is not a 乘方 plan the six commands are what they were: every request that left (method, URL with its query,
// headers, body, order), the result they printed, what they said on stderr, the exit code, the number of transports made and closed and the waits the run asked for are byte-identical, in every
// scenario — a preview, a verified run, each way the platform can answer a write, each refusal of the form, a plan that moves before the send, the identity check, the approved baseline, a usage error.
//
// NOTHING is set aside: the words of every 全域 result and error are what they were. (The `--help` of the six commands changed on purpose — they now say what they do for a 乘方 plan — and a help text is
// not a run; the digests are of runs.) The scenarios that moved on purpose are listed in KNOWN_MOVES below, each with the fields that moved and a line that says why: the test holds that exactly those
// fields differ and no other (the 19: one pair list given to a 全域 plan, and the plans whose detail names scene 2 or -1, which the whole-form commands refuse since the safety review's S5).
// A detail whose `autoManageCmd.adlabScene` is 0 but whose `adDetailInfo.adlabScene` is 1 is not in the set: by the page's own kind test (the first non-zero of the places) that is a 乘方 plan, which the
// edit commands now take through their 乘方 branch (qianchuan-edit-overall-detail.test.mjs holds the rule).
//
// To record again (after a change that legitimately alters what these commands do for a plan that is not a 乘方 plan): check out the source to compare with into a scratch tree, put this directory's
// `test/qianchuan-edit-overall-differential.mjs` into its `test/`, and run
//   node --import ./test/hermetic.mjs test/qianchuan-edit-overall-differential.mjs > test/qianchuan-edit-overall-differential.fixture.json
// What makes a run reproducible: the clock (Date.now: the request signature's qc-date) and Math.random (the signature's qc-key) are fixed for the length of a scenario, the commands run on the
// pinned clock of the helpers (2026-10-01 12:00 Beijing) and the waits they ask for are recorded, never waited; everything else on the fake platforms is made up and deterministic. Every id, name
// and number here is made up.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import * as F from './qianchuan-edit-form-helpers.mjs';
import * as E from './qianchuan-plan-edit-helpers.mjs';

/** The made-up instant every scenario runs at (ms): the helpers' pinned clock, 2026-10-01 04:00:00 UTC, i.e. 12:00:00 in Beijing. */
export const FIXED_NOW = F.NOW;

// SHA-256 as base64url (43 characters): a long run of decimal digits, which a leak scan of the repository would flag, is practically impossible in it (it is common in hex)
const sha = (text) => crypto.createHash('sha256').update(text).digest('base64url');

/** Runs `fn` with Date.now and Math.random fixed (a counter-driven draw), and puts them back. */
async function reproducibly(fn) {
    const realNow = Date.now;
    const realRandom = Math.random;
    let n = 0;
    Date.now = () => FIXED_NOW;
    Math.random = () => { n += 1; return ((n * 0.6180339887498949) % 1) || 0.5; };
    try {
        return await fn();
    } finally {
        Date.now = realNow;
        Math.random = realRandom;
    }
}

const { PLAN, OTHER_PLAN, BROTHER, P1, P2, P3, P4, P5, P6, AWEME, SHOP, OTHER_SHOP, AAVID, CHANNEL } = F;
const { A, B, C } = E;

const MODULES = {
    detail: [planEditDetail, 'plan-edit-detail'], qcpx: [planEditQcpx, 'plan-edit-qcpx'], aigc: [planEditFormAigc, 'plan-edit-form-aigc'], start: [planEditStart, 'plan-edit-start'],
    products: [planEditProducts, 'plan-edit-products'], schedule: [planEditSchedule, 'plan-edit-schedule'],
};

/** A run of a whole-form command (or the detail) against the form family's fake platform. */
async function runForm(command, argv, state, { env = {}, now = F.NOW, csrf } = {}) {
    const [module, name] = MODULES[command];
    const factory = F.pageFactory(F.platform(state), csrf === undefined ? {} : { csrf });
    const r = await F.runAt(argv, module, name, factory, { env, now });
    return { ...r, factory };
}

/** A run of `plan-edit-schedule` against the batch family's fake platform. */
async function runBatch(command, argv, state, { env = {}, now = E.NOW } = {}) {
    const [module, name] = MODULES[command];
    const factory = E.pageFactory(E.platform(state));
    const r = await E.runAt(argv, module, name, factory, { env, now });
    return { ...r, factory, waits: [] };
}

/** The scenarios: id -> { family, command, run() }. Each run() makes a fresh fake platform and goes through the real dispatch. */
export const SCENARIOS = {};
const add = (id, family, command, argv, state, options = {}) => {
    SCENARIOS[id] = { family, command, run: () => (family === 'form' ? runForm : runBatch)(command, argv, state(), options) };
};

// ---- the form family: states -----------------------------------------------------------------------------------------------------------------
const planWith = (over) => () => F.fresh({ plans: { [PLAN]: F.formPlan(over) } });
const withCreative = (mutate) => { const c = F.creative(P1); mutate(c); return { creatives: { [P1]: c } }; };
const brokenDetail = (edit) => () => {
    const s = F.fresh();
    s.detailBroken = (id) => { const j = F.adDetailOf(id, s.plans[id], s.catalog); edit(j.data); return j; };
    return s;
};
const blocksWith = (over) => () => F.fresh({ blocks: { blockVideoMaterial: [], blockImageMaterials: [], grayBlockVideoMaterial: [], grayBlockImageMaterial: [], ...over } });
const twoProducts = () => F.fresh({ plans: { [PLAN]: F.formPlan({ products: [P1, P2], creatives: { [P1]: F.creative(P1), [P2]: F.creative(P2) }, goodsChannel: { [P2]: CHANNEL } }) } });
const oneAweme = () => F.fresh();

/**
 * The scenarios whose digests moved on purpose: id -> { fields (sorted: what moved), why (one line) }.
 * (1) `plan-edit-products --to <product>:<抖音号>,…` is the form of a 乘方 plan's pair list: for a 全域 plan it was a usage error before any transport was made (the list must be product ids), and it is one
 * now too — but the plan's kind is only known from its detail, so the plan is read first (one transport, the account context and the GET adDetail: `requests` 0 → 2, `made` and `closed` 0 → 1) and the
 * words say that a pair is for 乘方 plans. The exit code (2) and every other field are what they were.
 * (2) A detail that names a scene that is neither 0 nor 1 (2, -1): the four whole-form commands wrote such a plan through the 全域 form, and refuse it now before any write, naming the key and the number;
 * plan-edit-detail lists it as a reason. A detail with NO scene key, a text or no autoManageCmd is NOT in this list: those scenarios stay byte-identical.
 */
const SCENE_MOVES = {};
for (const command of ['qcpx', 'aigc', 'start', 'products']) {
    for (const [label, n] of [['two', '2'], ['negative', '-1']]) {
        SCENE_MOVES[`${command}/scene/${label}`] = Object.freeze({
            fields: Object.freeze(['code', 'errDigest', 'outDigest', 'overall', 'requests', 'requestsDigest', 'writes']),
            why: `${command}: a plan whose detail names scene ${n} was written through the 全域 form (VERIFIED, one update); it is refused now before any write (FAILED, notSent, exit 1), naming autoManageCmd.adlabScene and the number`,
        });
        SCENE_MOVES[`${command}/scene-preview/${label}`] = Object.freeze({
            fields: Object.freeze(['errDigest', 'outDigest', 'requests', 'requestsDigest']),
            why: `${command}: the preview of a plan whose detail names scene ${n} is blocked now, with the reason, and makes none of the account reads a buildable plan gets (exit 0, no write, as before)`,
        });
    }
}
for (const [label, n] of [['two', '2'], ['negative', '-1']]) {
    SCENE_MOVES[`detail/scene/${label}`] = Object.freeze({
        fields: Object.freeze(['outDigest']),
        why: `plan-edit-detail lists the scene ${n} as a reason of editForm.reasons and says rebuildable false for it (the request and the exit code are what they were)`,
    });
}
export const KNOWN_MOVES = Object.freeze({
    'products/usage/pair-form-to': Object.freeze({
        fields: Object.freeze(['closed', 'errDigest', 'made', 'requests', 'requestsDigest']),
        why: 'a pair list given to a 全域 plan is a usage error after its detail is read (one transport, two requests), where it was one before any transport',
    }),
    ...SCENE_MOVES,
});

/** The refusals every whole-form command shares (test/qianchuan-edit-form-refusals.test.mjs): [id, state factory]. */
const REFUSALS = [
    ['deleted', planWith({ adDeliveryType: 4, adDeliveryName: '已删除' })],
    ['nobid', planWith({ smartBidType: 7 })],
    ['live-room', planWith({ marGoal: 2 })],
    ['shop-plan-flag', brokenDetail((d) => { d.adDetailInfo.autoManageCmd.isUniPromShop = true; })],
    ['shop-plan-id', brokenDetail((d) => { d.adDetailInfo.uniPromShopId = '7000000000000000001'; })],
    ['schedule-3', planWith({ scheduleType: 3 })],
    ['cost-items', planWith({ costItems: [1] })],
    ['video-material', planWith(withCreative((c) => { c.createCreativeInfo.proceduralCreative = { videoMaterial: [{ videoId: 'v' }] }; }))],
    ['image-material', planWith(withCreative((c) => { c.createCreativeInfo.proceduralCreative = { imageMaterial: [{ imageId: 'i' }] }; }))],
    ['title-material', planWith(withCreative((c) => { c.createCreativeInfo.proceduralCreative = { titleMaterial: [{ title: 't' }] }; }))],
    ['two-aweme', planWith({ boundUsers: [AWEME, '9200000000000012'] })],
    ['no-aweme', planWith({ boundUsers: [] })],
    ['no-roi', planWith({ ecpRoi2Goal: undefined })],
    ['locked', planWith({ editable: false, editMsg: '计划审核中' })],
    ['empty-name', planWith({ name: '' })],
    ['long-name', planWith({ name: '计'.repeat(51) })],
    ['emoji-name', planWith({ name: '测试😀' })],
    ['budget-low', planWith({ budget: '29900000' })],
    ['budget-decimals', planWith({ budget: '30012345' })],
    ['roi-high', planWith({ ecpRoi2Goal: 10001 })],
    ['roi-decimals', planWith({ ecpRoi2Goal: 2.505 })],
    ['precheck-fail', () => F.fresh({ preCheck: { availableType: 2, optUnavailableReason: '不可编辑' } })],
    ['precheck-partial', () => F.fresh({ preCheck: { availableType: 3 } })],
    ['precheck-garbled', () => F.fresh({ preCheck: { availableType: 9 } })],
    ['precheck-empty', () => F.fresh({ preCheck: {} })],
    ['shop-forbid', () => F.fresh({ shopLimit: { shopLimitStatus: 2, reason: '' } })],
    ['risk-reject', () => F.fresh({ risk: { decision: { reject: true, rejectShowMsg: '账户存在风险' } } })],
    ['aweme-no-permission', () => F.fresh({ aweme: F.awemeInfo({ hasShopPermission: false }) })],
    ['aweme-other-id', () => F.fresh({ aweme: F.awemeInfo({ userId: '9200000000000099' }) })],
    ['aweme-gray-flag', () => F.fresh({ aweme: F.awemeInfo({ authorPureBlockHitGray: 'yes' }) })],
    ['excluded-video', blocksWith({ blockVideoMaterial: [{ videoId: 'v', productId: P1 }] })],
    ['excluded-atlas', blocksWith({ blockImageMaterials: [{ awemeItemId: 'a', productId: P1 }] })],
    ['gray-video', blocksWith({ grayBlockVideoMaterial: [{ videoId: 'g' }] })],
    ['gray-image', blocksWith({ grayBlockImageMaterial: [{ awemeItemId: 'g' }] })],
    ['excluded-shape', blocksWith({ blockVideoMaterial: { [P1]: [{ videoId: 'v' }] } })],
    ['danger-word', () => F.fresh({ dangerWords: ['最'] })],
    ['star-drift', planWith({ star: true })],
    ['name-drift', planWith({ name: ' 测试计划A ' })],
    ['nickname-drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeSetting.creativeSource = '旧昵称'; }))],
    ['hide-drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeSetting.hideInAweme = false; }))],
    ['user-edit-drift', planWith(withCreative((c) => { c.isUserEdit = true; }))],
    ['creative-type-drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeType = 1; }))],
    ['creative-user-drift', planWith(withCreative((c) => { c.createCreativeInfo.creativeSetting.iesCoreUserId = '9200000000000077'; }))],
    ['plan-creative-user-drift', planWith({ planCreativeUser: '9200000000000077' })],
    ['creative-of-unlisted-product', planWith({ extraCreatives: [F.creative(P3)] })],
    ['listed-product-without-creative', planWith({ products: [P1, P3], creatives: { [P1]: F.creative(P1) } })],
    ['aigc-authorization-changed', () => F.fresh({ preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } })],
    ['pure-roi-without-gray-flag', () => F.fresh({
        plans: { [PLAN]: F.formPlan({ deepExternalAction: 326, extraInfo: { authorPureBlockHitGray: true } }) }, whitelist: { ...F.fresh().whitelist, pureroi_full_cut_switch: true },
    })],
    ['detail-wall', () => { const s = F.fresh(); s.detailBroken = () => F.raw({ sent: true, status: 429, text: '{}', headerNames: [] }); return s; }],
    ['detail-login', () => { const s = F.fresh(); s.detailBroken = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }); return s; }],
    ['detail-another-plan', () => { const s = F.fresh(); s.detailBroken = (id) => F.adDetailOf('1000000000000000009', s.plans[id], s.catalog); return s; }],
    ['detail-unshowable-time', planWith({ modifyTime: '99999999999999' })],
    ['start-after-end', planWith({ startTime: '0' })],
];

/**
 * The scene of the plan's detail when it is not 0 and not 1: none at all, a number the tool does not know, a text, no autoManageCmd. None of these is a 乘方 plan (the edit commands take a plan
 * through their 乘方 branch only when the scene reads exactly 1). What the four whole-form commands did with them at e26b090 they still do: a scene that is absent, 2 or -1 is written through the 全域
 * form like a 全域 plan (the form commands have never refused a detail that places the plan nowhere; `plan-edit-schedule` has), a text or a missing autoManageCmd is a SCHEMA_MISMATCH.
 */
const SCENES = [
    ['two', brokenDetail((d) => { d.adDetailInfo.autoManageCmd.adlabScene = 2; })],
    ['absent', brokenDetail((d) => { delete d.adDetailInfo.autoManageCmd.adlabScene; })],
    ['text', brokenDetail((d) => { d.adDetailInfo.autoManageCmd.adlabScene = '1'; })],
    ['negative', brokenDetail((d) => { d.adDetailInfo.autoManageCmd.adlabScene = -1; })],
    ['no-auto-manage', brokenDetail((d) => { delete d.adDetailInfo.autoManageCmd; })],
];
export const SCENE_LABELS = Object.freeze(SCENES.map(([label]) => label));

/** The labels of the refusals above (a scenario id is `<command>/refusal/<label>`, `<command>/preview-refusal/<label>` for qcpx and `detail/state/<label>` for the detail). */
export const REFUSAL_LABELS = Object.freeze(REFUSALS.map(([label]) => label));

/** Every way the form family's fake platform can answer the update. */
export const FORM_MODES = ['ok', 'nodata', 'stranger', 'refuse', 'login', 'wall', 'lost', 'empty', 'ignored', 'sideeffect', 'selfchange', 'normalize', 'nocreative', 'yuntu', 'derived', 'startshift', 'endshift'];

/** The four whole-form commands: their argv for the plan, and one value the plan is approved to hold now, that it does not hold, and that it is already at. */
const FORM = {
    qcpx: { argv: ['--id', PLAN, '--to', 'off'], fromOk: ['--from', 'on'], fromDrift: ['--from', 'off'], noop: ['--id', PLAN, '--to', 'on'] },
    aigc: { argv: ['--id', PLAN, '--to', 'off'], fromOk: ['--from', 'on'], fromDrift: ['--from', 'off'], noop: ['--id', PLAN, '--to', 'on'] },
    start: { argv: ['--id', PLAN, '--to', '2026-10-12'], fromOk: ['--from', '2026-10-10'], fromDrift: ['--from', '2026-10-11'], noop: ['--id', PLAN, '--to', '2026-10-10'] },
    products: { argv: ['--id', PLAN, '--add', P2], fromOk: ['--from', P1], fromDrift: ['--from', P3], noop: ['--id', PLAN, '--add', P1] },
};
/** The four whole-form commands (the keys of FORM), in the order their scenarios are made. */
export const FORM_COMMANDS = Object.freeze(Object.keys(FORM));
const EXPECT = ['--expect-shop-id', SHOP, '--expect-aavid', AAVID];

for (const [command, spec] of Object.entries(FORM)) {
    const id = (rest) => `${command}/${rest}`;
    add(id('preview'), 'form', command, spec.argv, () => F.fresh());
    add(id('ok'), 'form', command, [...spec.argv, '--execute'], () => F.fresh());
    for (const mode of FORM_MODES) add(id(`mode/${mode}`), 'form', command, [...spec.argv, '--execute'], () => F.fresh({ write: mode }));
    for (const [label, make] of REFUSALS) add(id(`refusal/${label}`), 'form', command, [...spec.argv, '--execute'], make);
    for (const [label, make] of SCENES) add(id(`scene/${label}`), 'form', command, [...spec.argv, '--execute'], make);
    for (const [label, make] of SCENES) add(id(`scene-preview/${label}`), 'form', command, spec.argv, make);
    // the refusals in a preview, for the command whose argv is the shortest to read (the preview path of runFormEdit is the same for the four)
    if (command === 'qcpx') for (const [label, make] of REFUSALS) add(id(`preview-refusal/${label}`), 'form', command, spec.argv, make);
    add(id('from-ok'), 'form', command, [...spec.argv, ...spec.fromOk, '--execute'], () => F.fresh());
    add(id('from-drift'), 'form', command, [...spec.argv, ...spec.fromDrift, '--execute'], () => F.fresh());
    add(id('from-drift-preview'), 'form', command, [...spec.argv, ...spec.fromDrift], () => F.fresh());
    add(id('noop'), 'form', command, [...spec.noop, '--execute'], () => F.fresh());
    add(id('noop-preview'), 'form', command, spec.noop, () => F.fresh());
    // the identity check: the right login, another login (exit 79, nothing else sent), an expectation the platform cannot check against (no shop id given)
    add(id('identity-match'), 'form', command, [...spec.argv, '--execute', ...EXPECT], () => F.fresh());
    add(id('identity-other'), 'form', command, [...spec.argv, '--execute', '--expect-shop-id', SHOP], () => F.fresh({ shop: OTHER_SHOP }));
    add(id('identity-aavid-only'), 'form', command, [...spec.argv, '--execute', '--expect-aavid', AAVID], () => F.fresh());
    // the plan moves between the form's read and the send (the 2nd adDetail read is the pre-send one); its excluded materials too (the 2nd blocks read)
    for (const [label, mut] of [['budget', (pl) => { pl.budget = '45600000'; }], ['modifyTime', (pl) => { pl.modifyTime = '1789500777'; }], ['lock', (pl) => { pl.editable = false; pl.editMsg = '计划审核中'; }],
        ['product-added', (pl) => { pl.products = [...pl.products, P3]; pl.creatives[P3] = F.creative(P3); }], ['name', (pl) => { pl.name = '测试计划改'; }],
        ['delivery-state', (pl) => { Object.assign(pl, { adDeliveryType: 2, adDeliveryName: '审核中' }); }]]) {
        add(id(`moved/${label}`), 'form', command, [...spec.argv, '--execute'], () => {
            const s = F.fresh();
            s.onDetail = (planId, n) => { if (n === 2 && planId === PLAN) mut(s.plans[PLAN]); };
            return s;
        });
    }
    for (const [label, added] of [['video', { blockVideoMaterial: [{ videoId: 'v', productId: P1 }] }], ['image-set', { blockImageMaterials: [{ awemeItemId: 'a', productId: P1 }] }]]) {
        add(id(`blocks-added/${label}`), 'form', command, [...spec.argv, '--execute'], () => {
            const s = F.fresh();
            s.onBlocks = (n) => { if (n === 2) Object.assign(s.blocks, added); };
            return s;
        });
    }
    // the read-back: a late appearance of the keys the platform adds by itself, a wall or a login during it, a read that fails
    add(id('readback/derived-late'), 'form', command, [...spec.argv, '--execute'], () => F.fresh({ write: 'derived' }));
    add(id('readback/wall'), 'form', command, [...spec.argv, '--execute'], () => {
        const s = F.fresh();
        s.detailBroken = (planId, n) => (n >= 3 ? F.raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined);
        return s;
    });
    add(id('readback/login'), 'form', command, [...spec.argv, '--execute'], () => {
        const s = F.fresh();
        s.detailBroken = (planId, n) => (n >= 3 ? { status_code: 40101, message: '登录信息已失效，请重新登录' } : undefined);
        return s;
    });
    add(id('readback/broken-shape'), 'form', command, [...spec.argv, '--execute'], () => {
        const s = F.fresh();
        s.detailBroken = (planId, n) => { if (n >= 3) { const j = F.adDetailOf(planId, s.plans[planId], s.catalog); delete j.data.goodsInfos; return j; } return undefined; };
        return s;
    });
    // usage errors and the refusals before a transport exists (nothing is opened)
    add(id('usage/none'), 'form', command, [], () => F.fresh(), { });
    add(id('usage/bad-id'), 'form', command, ['--id', 'x', ...spec.argv.slice(2)], () => F.fresh());
    add(id('usage/two-ids'), 'form', command, ['--id', `${PLAN},${OTHER_PLAN}`, ...spec.argv.slice(2)], () => F.fresh());
    add(id('usage/agreement-and-flags'), 'form', command, ['--agreement', 'no-such-file.json', ...spec.argv], () => F.fresh());
    add(id('usage/http'), 'form', command, [...spec.argv, '--execute', '--transport', 'http'], () => F.fresh(), { env: { DY_TRANSPORT: 'http' } });
    add(id('usage/http-env'), 'form', command, [...spec.argv, '--execute'], () => F.fresh(), { env: { DY_TRANSPORT: 'http' } });
    add(id('usage/aavid-option'), 'form', command, [...spec.argv, '--execute', '--aavid', 'x'], () => F.fresh());
    // the second plan of the fake platform (the plan the commands are not asked about is untouched), and an id the platform does not know
    add(id('other-plan'), 'form', command, [...spec.argv.map((v) => (v === PLAN ? OTHER_PLAN : v)), '--execute'], () => F.fresh());
    add(id('unknown-plan'), 'form', command, [...spec.argv.map((v) => (v === PLAN ? '1000000000000000077' : v)), '--execute'], () => F.fresh());
    // an account that does not stay in the uni-creation app: said, not blocked
    add(id('outside-uni-creation'), 'form', command, [...spec.argv, '--execute'], () => F.fresh({ whitelist: { ...F.fresh().whitelist, inFrozenStarWhiteList: false } }));
    add(id('outside-uni-creation-preview'), 'form', command, spec.argv, () => F.fresh({ whitelist: { ...F.fresh().whitelist, inFrozenStarWhiteList: false } }));
}

// ---- plan-edit-qcpx -----------------------------------------------------------------------------------------------------------------------------
add('qcpx/on', 'form', 'qcpx', ['--id', PLAN, '--to', 'on', '--execute'], planWith({ qcpxMode: 1 }));
add('qcpx/on-preview', 'form', 'qcpx', ['--id', PLAN, '--to', 'on'], planWith({ qcpxMode: 1 }));
add('qcpx/odd-mode', 'form', 'qcpx', ['--id', PLAN, '--to', 'on', '--execute'], planWith({ qcpxMode: 0 }));
add('qcpx/odd-mode-preview', 'form', 'qcpx', ['--id', PLAN, '--to', 'off'], planWith({ qcpxMode: 0 }));
add('qcpx/not-allowed', 'form', 'qcpx', ['--id', PLAN, '--to', 'off', '--execute'], planWith({ qcpxAllowed: false }));
add('qcpx/default-open-off', 'form', 'qcpx', ['--id', PLAN, '--to', 'off'], () => F.fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } } }));
add('qcpx/default-open-on', 'form', 'qcpx', ['--id', PLAN, '--to', 'on'], () => F.fresh({
    plans: { [PLAN]: F.formPlan({ qcpxMode: 1 }) }, abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } },
}));
add('qcpx/default-open-run', 'form', 'qcpx', ['--id', PLAN, '--to', 'off', '--execute'], () => F.fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } } }));
add('qcpx/usage/bad-value', 'form', 'qcpx', ['--id', PLAN, '--to', 'maybe'], () => F.fresh());
add('qcpx/usage/no-value', 'form', 'qcpx', ['--id', PLAN], () => F.fresh());

// ---- plan-edit-form-aigc ------------------------------------------------------------------------------------------------------------------------------
add('aigc/on', 'form', 'aigc', ['--id', PLAN, '--to', 'on', '--execute'], planWith({ aigc: false }));
add('aigc/on-preview', 'form', 'aigc', ['--id', PLAN, '--to', 'on'], planWith({ aigc: false }));
add('aigc/hidden', 'form', 'aigc', ['--id', PLAN, '--to', 'off', '--execute'], () => F.fresh({ abParams: {} }));
add('aigc/version-two', 'form', 'aigc', ['--id', PLAN, '--to', 'off', '--execute'], () => F.fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 2 } } }));
add('aigc/cooperator', 'form', 'aigc', ['--id', PLAN, '--to', 'off', '--execute'], () => F.fresh({ aweme: F.awemeInfo({ authTypes: [3] }) }));
add('aigc/not-editable', 'form', 'aigc', ['--id', PLAN, '--to', 'off', '--execute'], planWith({ aigcEditable: false }));
add('aigc/auth-changed-off', 'form', 'aigc', ['--id', PLAN, '--to', 'off', '--execute'], () => F.fresh({ preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }));
add('aigc/auth-changed-on', 'form', 'aigc', ['--id', PLAN, '--to', 'on', '--execute'], () => F.fresh({ plans: { [PLAN]: F.formPlan({ aigc: false }) }, preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }));
add('aigc/auth-garbled', 'form', 'aigc', ['--id', PLAN, '--to', 'off', '--execute'], () => F.fresh({ preCheck: { availableType: 1, authTypeChange: { hasChanged: 'yes' } } }));
add('aigc/default-on-note', 'form', 'aigc', ['--id', PLAN, '--to', 'off'], () => F.fresh({ plans: { [PLAN]: F.formPlan({ aigc: false }) } }));
add('aigc/usage/bad-value', 'form', 'aigc', ['--id', PLAN, '--to', 'maybe'], () => F.fresh());

// ---- plan-edit-start -------------------------------------------------------------------------------------------------------------------------------------
add('start/back', 'form', 'start', ['--id', PLAN, '--to', '2026-10-10', '--from', '2026-10-12', '--execute'], planWith({ startTime: String(F.bj('2026-10-12')) }));
add('start/locked-whitelist', 'form', 'start', ['--id', PLAN, '--to', '2026-10-12', '--execute'], () => F.fresh({ whitelist: { ...F.fresh().whitelist, uni_modify_delivery_date: false } }));
add('start/long-term', 'form', 'start', ['--id', PLAN, '--to', '2026-10-12', '--execute'], planWith({ scheduleType: 1 }));
add('start/long-term-no-dates', 'form', 'start', ['--id', PLAN, '--to', '2026-10-12', '--execute'], planWith({ scheduleType: 1, startTime: '', endTime: '' }));
add('start/after-end', 'form', 'start', ['--id', PLAN, '--to', '2026-10-31', '--execute'], () => F.fresh());
add('start/on-the-end-day', 'form', 'start', ['--id', PLAN, '--to', '2026-10-30', '--execute'], () => F.fresh());
add('start/future', 'form', 'start', ['--id', PLAN, '--to', '2026-10-05', '--execute'], () => F.fresh());
add('start/today', 'form', 'start', ['--id', PLAN, '--to', '2026-10-01', '--execute'], () => F.fresh());
add('start/past', 'form', 'start', ['--id', PLAN, '--to', '2026-09-30'], () => F.fresh());
add('start/bad-date', 'form', 'start', ['--id', PLAN, '--to', '2026-02-30'], () => F.fresh());
add('start/no-date', 'form', 'start', ['--id', PLAN], () => F.fresh());
add('start/started-plan', 'form', 'start', ['--id', PLAN, '--to', '2026-10-05', '--execute'], planWith({ startTime: String(F.bj('2026-09-25')) }));
add('start/late-clock', 'form', 'start', ['--id', PLAN, '--to', '2026-10-12', '--execute'], () => F.fresh(), { now: Date.UTC(2026, 9, 11, 4, 0, 0) });

// ---- plan-edit-products ------------------------------------------------------------------------------------------------------------------------------------
const many = Array.from({ length: 30 }, (_, i) => `37000000000000000${String(i).padStart(2, '0')}`);
const bigPlan = (ids) => {
    const s = F.fresh({ plans: { [PLAN]: F.formPlan({ products: ids, creatives: Object.fromEntries(ids.map((id) => [id, F.creative(id)])) }) } });
    for (const id of ids) s.catalog[id] = { name: '测试商品', tags: undefined, channel: undefined, desc: undefined };
    return s;
};
add('products/remove', 'form', 'products', ['--id', PLAN, '--remove', P1, '--execute'], twoProducts);
add('products/remove-preview', 'form', 'products', ['--id', PLAN, '--remove', P2], twoProducts);
add('products/remove-last', 'form', 'products', ['--id', PLAN, '--remove', P1, '--execute'], () => F.fresh());
add('products/remove-absent', 'form', 'products', ['--id', PLAN, '--remove', P6, '--execute'], () => F.fresh());
add('products/add-two', 'form', 'products', ['--id', PLAN, '--add', `${P2},${P3}`, '--execute'], () => F.fresh());
add('products/add-partly-present', 'form', 'products', ['--id', PLAN, '--add', `${P1},${P2}`], () => F.fresh());
add('products/to', 'form', 'products', ['--id', PLAN, '--to', `${P3},${P2}`, '--from', P1, '--execute'], () => F.fresh());
add('products/to-same', 'form', 'products', ['--id', PLAN, '--to', `${P1},${P2}`, '--execute'], twoProducts);
add('products/to-preview', 'form', 'products', ['--id', PLAN, '--to', `${P3},${P2}`], twoProducts);
add('products/to-reorder', 'form', 'products', ['--id', PLAN, '--to', `${P2},${P1}`, '--execute'], twoProducts);
add('products/over-thirty', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => bigPlan(many));
add('products/thirty', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => bigPlan(many.slice(0, 29)));
add('products/unknown', 'form', 'products', ['--id', PLAN, '--add', P6, '--execute'], () => F.fresh());
add('products/undeliverable', 'form', 'products', ['--id', PLAN, '--add', `${P4},${P5}`, '--execute'], () => F.fresh());
add('products/plain-no-channel-no-tags', 'form', 'products', ['--id', PLAN, '--add', P5, '--execute'], () => F.fresh());
add('products/channel-integer', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => { const s = F.fresh(); s.catalog[P2].channel = 5; return s; });
add('products/channel-bad', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => { const s = F.fresh(); s.catalog[P2].channel = 'x'; return s; });
add('products/brother', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ brother: BROTHER, whitelist: { ...F.fresh().whitelist, hitProductNobidAllowList: true } }));
add('products/brother-preview', 'form', 'products', ['--id', PLAN, '--add', P2], () => F.fresh({ brother: BROTHER, whitelist: { ...F.fresh().whitelist, hitProductNobidAllowList: true } }));
add('products/brother-no-flag', 'form', 'products', ['--id', PLAN, '--add', P2], () => F.fresh({ brother: BROTHER }));
add('products/brother-remove', 'form', 'products', ['--id', PLAN, '--remove', P2, '--execute'], () => {
    const s = twoProducts();
    s.brother = BROTHER;
    s.whitelist = { ...s.whitelist, hitProductNobidAllowList: true };
    return s;
});
add('products/shop-plan-held', 'form', 'products', ['--id', PLAN, '--add', P2], () => F.fresh({ picker: { [P2]: { info: { isInUniPromShop: true } } } }));
add('products/shop-plan-held-run', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ picker: { [P2]: { info: { isInUniPromShop: true } } } }));
add('products/picker-existing-plan', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ picker: { [P2]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000099' } } } }));
add('products/picker-gray-out', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ picker: { [P2]: { row: { grayOutCheckResults: [{ type: 23, desc: '平台另说' }] } } } }));
add('products/picker-not-listed', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ picker: { [P2]: null } }));
add('products/picker-garbled', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ pickerAnswer: { status_code: 0, message: 'success', data: { productListInfos: 'x' } } }));
add('products/picker-second-round', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => {
    const s = F.fresh();
    s.pickerRows = (keyword) => [F.pickerRow(keyword, s.pickerQueries.length >= 2 ? { info: { isInUniPromShop: true } } : {})];
    return s;
});
add('products/picker-second-round-plan', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => {
    const s = F.fresh();
    s.pickerRows = (keyword) => [F.pickerRow(keyword, s.pickerQueries.length >= 2 ? { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000099' } } : {})];
    return s;
});
add('products/material-unlimited', 'form', 'products', ['--id', PLAN, '--add', P2, '--execute'], () => F.fresh({ whitelist: { ...F.fresh().whitelist, uni_material_unlimited: true } }));
add('products/usage/none-given', 'form', 'products', ['--id', PLAN], () => F.fresh());
add('products/usage/two-given', 'form', 'products', ['--id', PLAN, '--add', P2, '--remove', P1], () => F.fresh());
add('products/usage/bad-list', 'form', 'products', ['--id', PLAN, '--add', 'x'], () => F.fresh());
add('products/usage/too-many', 'form', 'products', ['--id', PLAN, '--add', Array.from({ length: 31 }, (_, i) => `37000000000000001${String(i).padStart(2, '0')}`).join(',')], () => F.fresh());
add('products/usage/from-bad', 'form', 'products', ['--id', PLAN, '--add', P2, '--from', 'y'], () => F.fresh());
add('products/usage/pair-form-to', 'form', 'products', ['--id', PLAN, '--to', `${P1}:${AWEME}`], () => F.fresh());
add('products/usage/pair-form-add', 'form', 'products', ['--id', PLAN, '--add', `${P1}:${AWEME}`], () => F.fresh());

// ---- plan-edit-detail ---------------------------------------------------------------------------------------------------------------------------------------
add('detail/ok', 'form', 'detail', ['--id', PLAN], () => F.fresh());
add('detail/raw', 'form', 'detail', ['--id', PLAN, '--raw'], () => F.fresh());
add('detail/other-plan', 'form', 'detail', ['--id', OTHER_PLAN], () => F.fresh());
add('detail/unknown', 'form', 'detail', ['--id', '1000000000000000077'], () => F.fresh());
add('detail/channel-long-term', 'form', 'detail', ['--id', PLAN], planWith({ goodsChannel: { [P1]: CHANNEL }, scheduleType: 1, startTime: '', endTime: '' }));
add('detail/two-products', 'form', 'detail', ['--id', PLAN], twoProducts);
add('detail/identity-match', 'form', 'detail', ['--id', PLAN, ...EXPECT], () => F.fresh());
add('detail/identity-other', 'form', 'detail', ['--id', PLAN, '--expect-shop-id', SHOP], () => F.fresh({ shop: OTHER_SHOP }));
add('detail/usage/none', 'form', 'detail', [], () => F.fresh());
add('detail/usage/bad-id', 'form', 'detail', ['--id', 'x'], () => F.fresh());
add('detail/usage/leading-zero', 'form', 'detail', ['--id', '0012'], () => F.fresh());
for (const [label, make] of REFUSALS) add(`detail/state/${label}`, 'form', 'detail', ['--id', PLAN], make);
for (const [label, make] of SCENES) add(`detail/scene/${label}`, 'form', 'detail', ['--id', PLAN], make);
for (const [label, mutate] of [
    ['no-goods-infos', (d) => { delete d.goodsInfos; }], ['budget-fraction', (d) => { d.adDetailInfo.budget = 300.5; }], ['creatives-object', (d) => { d.adDetailInfo.createMultiProductsCreative = {}; }],
    ['no-operation', (d) => { delete d.adDetailInfo.operation; }], ['no-bound-user', (d) => { delete d.boundUser; }],
]) {
    add(`detail/broken/${label}`, 'form', 'detail', ['--id', PLAN], brokenDetail(mutate));
}

// ---- plan-edit-schedule (the batch family) ------------------------------------------------------------------------------------------------------------------
const D1 = '2026-10-12';
const D2 = '2026-11-03';
const idsOf = (n) => Array.from({ length: n }, (_, i) => `20000000000000000${String(i).padStart(2, '0')}`);
const manyPlans = (n) => Object.fromEntries(idsOf(n).map((id) => [id, E.editPlan()]));
const scheduleAdd = (id, argv, state, options) => add(`schedule/${id}`, 'batch', 'schedule', argv, state, options);
const unplaced = (edit) => () => {
    const s = E.fresh();
    s.readBroken = (id) => { const d = E.editDetailOf(id, s.plans[id]); edit(d.data.adDetailInfo); return d; };
    return s;
};
scheduleAdd('preview', ['--id', A, '--to', D1], () => E.fresh());
scheduleAdd('preview-two', ['--id', `${A},${B}`, '--to', D1], () => E.fresh());
scheduleAdd('ok', ['--id', A, '--to', D1, '--execute'], () => E.fresh());
scheduleAdd('two', ['--id', `${A},${B}`, '--to', D1, '--execute'], () => E.fresh());
scheduleAdd('ten', ['--id', idsOf(10).join(','), '--to', D1, '--execute'], () => E.fresh('ok', manyPlans(10)));
scheduleAdd('eleven', ['--id', idsOf(11).join(','), '--to', D1], () => E.fresh('ok', manyPlans(11)));
scheduleAdd('three-partial', ['--id', `${A},${B},${C}`, '--to', D1, '--execute'], () => E.fresh('partial', { [A]: E.editPlan(), [B]: E.editPlan({ name: '测试计划B' }), [C]: E.editPlan({ name: '测试计划C' }) }));
scheduleAdd('long-term', ['--id', A, '--to', 'long-term', '--execute'], () => E.fresh());
scheduleAdd('long-term-preview', ['--id', A, '--to', 'long-term'], () => E.fresh());
scheduleAdd('long-term-two', ['--id', `${A},${B}`, '--to', 'long-term', '--execute'], () => E.fresh());
scheduleAdd('back-to-date', ['--id', A, '--to', D2, '--execute'], () => E.fresh('ok', { [A]: E.editPlan({ scheduleType: 1, endTime: E.FAR_END }) }));
scheduleAdd('same-date', ['--id', A, '--to', '2026-10-20', '--execute'], () => E.fresh());
scheduleAdd('same-date-preview', ['--id', A, '--to', '2026-10-20'], () => E.fresh());
scheduleAdd('same-long-term', ['--id', A, '--to', 'long-term', '--execute'], () => E.fresh('ok', { [A]: E.editPlan({ scheduleType: 1, endTime: E.FAR_END }) }));
scheduleAdd('same-long-term-fixed-duration', ['--id', A, '--to', 'long-term', '--execute'], () => E.fresh('ok', { [A]: E.editPlan({ scheduleType: 1, endTime: E.FAR_END, deliverySeconds: '3600' }) }));
scheduleAdd('from-ok', ['--id', A, '--to', D1, '--from', '2026-10-20', '--execute'], () => E.fresh());
scheduleAdd('from-drift', ['--id', A, '--to', D1, '--from', '2026-10-19', '--execute'], () => E.fresh());
scheduleAdd('from-drift-preview', ['--id', A, '--to', D1, '--from', '2026-10-19'], () => E.fresh());
scheduleAdd('from-long-term', ['--id', A, '--to', D1, '--from', 'long-term', '--execute'], () => E.fresh());
scheduleAdd('identity-match', ['--id', A, '--to', D1, '--execute', '--expect-shop-id', E.SHOP, '--expect-aavid', E.AAVID], () => E.fresh());
scheduleAdd('identity-other', ['--id', A, '--to', D1, '--execute', '--expect-shop-id', E.SHOP], () => E.fresh('ok', { [A]: E.editPlan() }, { shop: E.OTHER_SHOP }));
scheduleAdd('identity-none', ['--id', A, '--to', D1, '--execute'], () => E.fresh());
scheduleAdd('account-option', ['--id', A, '--to', D1, '--execute', '--aavid', E.OTHER_AAVID], () => E.fresh());
scheduleAdd('past', ['--id', A, '--to', '2026-09-30', '--execute'], () => E.fresh());
scheduleAdd('bad-date', ['--id', A, '--to', '2026-02-30'], () => E.fresh());
scheduleAdd('usage/none', [], () => E.fresh());
scheduleAdd('usage/no-to', ['--id', A], () => E.fresh());
scheduleAdd('usage/no-id', ['--to', D1], () => E.fresh());
scheduleAdd('usage/agreement-and-flags', ['--agreement', 'no-such-file.json', '--id', A, '--to', D1], () => E.fresh());
scheduleAdd('usage/http', ['--id', A, '--to', D1, '--execute', '--transport', 'http'], () => E.fresh(), { env: { DY_TRANSPORT: 'http' } });
scheduleAdd('unknown-plan', ['--id', C, '--to', D1, '--execute'], () => E.fresh());
scheduleAdd('late-clock', ['--id', A, '--to', 'long-term', '--execute'], () => E.fresh(), { now: Date.UTC(2026, 9, 5, 4, 0, 0) });
scheduleAdd('late-clock-past', ['--id', A, '--to', '2026-10-04', '--execute'], () => E.fresh(), { now: Date.UTC(2026, 9, 5, 4, 0, 0) });
scheduleAdd('end-before-start', ['--id', A, '--to', '2026-09-20', '--execute'], () => E.fresh('ok', { [A]: E.editPlan({ startTime: String(E.bj('2026-09-20')) }) }), { now: Date.UTC(2026, 8, 1, 4, 0, 0) });
for (const [label, over] of [
    ['nobid', { smartBidType: 7 }], ['live-room', { marGoal: 2 }], ['deleted', { ...E.DELETED }], ['frozen', { adDeliveryType: 51, adDeliveryName: '已冻结' }], ['fixed-duration', { deliverySeconds: '3600' }],
    ['seven-day-budget', { budgetModeView: 1001 }], ['pure-roi', { deepExternalAction: 326 }], ['schedule-days', { scheduleType: 3 }], ['unreadable-end', { endTime: '0' }], ['unreadable-end-nobid', { endTime: '0', smartBidType: 7 }],
    ['locked', { editEditable: false, editMessage: '计划审核中' }],
]) {
    scheduleAdd(`block/${label}`, ['--id', `${A},${B}`, '--to', D1, '--execute'], () => E.fresh('ok', { [A]: E.editPlan(over), [B]: E.editPlan({ name: '测试计划B' }) }));
    scheduleAdd(`block-preview/${label}`, ['--id', A, '--to', D1], () => E.fresh('ok', { [A]: E.editPlan(over) }));
}
// the scene of the plan's detail: 全域 (adlabScene 0, the fake's default), none at all, one the tool does not know, a text
scheduleAdd('scene/absent', ['--id', A, '--to', D1, '--execute'], unplaced((info) => { delete info.autoManageCmd.adlabScene; }));
scheduleAdd('scene/absent-preview', ['--id', A, '--to', D1], unplaced((info) => { delete info.autoManageCmd.adlabScene; }));
scheduleAdd('scene/no-auto-manage', ['--id', A, '--to', D1, '--execute'], unplaced((info) => { delete info.autoManageCmd; }));
scheduleAdd('scene/two', ['--id', A, '--to', D1, '--execute'], unplaced((info) => { info.autoManageCmd.adlabScene = 2; }));
scheduleAdd('scene/text', ['--id', A, '--to', D1, '--execute'], unplaced((info) => { info.autoManageCmd.adlabScene = '1'; }));
scheduleAdd('scene/zero-explicit', ['--id', `${A},${B}`, '--to', D1, '--execute'], unplaced((info) => { info.autoManageCmd.adlabScene = 0; }));
// a plan that moves between the read and the write (the batch has its compare-and-set), a wall or a login on the read
scheduleAdd('read-wall', ['--id', A, '--to', D1, '--execute'], () => { const s = E.fresh(); s.readBroken = () => E.raw({ sent: true, status: 429, text: '{}', headerNames: [] }); return s; });
scheduleAdd('read-login', ['--id', A, '--to', D1, '--execute'], () => { const s = E.fresh(); s.readBroken = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }); return s; });
scheduleAdd('moved-before-send', ['--id', A, '--to', D1, '--execute'], () => {
    const s = E.fresh();
    let reads = 0;
    s.readBroken = (id) => {
        reads += 1;
        if (reads === 2) s.plans[A].endTime = String(E.bj('2026-10-25', '23:59:59'));
        return E.editDetailOf(id, s.plans[id]);
    };
    return s;
});
/** Every way the batch family's fake platform can answer the write. */
export const BATCH_MODES = [
    'ok', 'noresults', 'partial', 'failed', 'unnamed', 'refuse', 'lost', 'empty', 'wall', 'login', 'ignored', 'stranger', 'sideeffect', 'bignum', 'emptyresults', 'notlist', 'nullrow', 'badstatus',
    'status2error', 'async', 'asynctext',
];
for (const mode of BATCH_MODES) {
    scheduleAdd(`mode/${mode}`, ['--id', A, '--to', D1, '--execute'], () => E.fresh(mode));
    scheduleAdd(`mode-two/${mode}`, ['--id', `${A},${B}`, '--to', D1, '--execute'], () => E.fresh(mode));
}
scheduleAdd('mode-long-term/sideeffect', ['--id', A, '--to', 'long-term', '--execute'], () => E.fresh('sideeffect'));
scheduleAdd('mode-long-term/ok', ['--id', A, '--to', 'long-term', '--execute'], () => E.fresh('ok'));

/** The digest of exact bytes: the method, the URL with its query, the headers and the body of each request, in order. */
export const bytesOf = (list) => sha(JSON.stringify(list.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }))));

/** Every path a 千川 write command sends to (the whole-form update, the plan table's batch requests and the daily-hours / AIGC editors). */
const WRITE_PATHS = new Set([F.P.update, E.SCHEDULE_PATH, E.HOURS_PATH, E.AIGC_PATH, '/ad/api/pmc/v1/batch_update_operation', '/ad/api/data/v1/creation/batch_update_budget',
    '/ad/api/pmc/v1/ad/name/update', '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi']);

/**
 * The digest record of one scenario run: the readable parts and the digests of the exact bytes — of every request that left, and of what the run printed on stdout and on stderr — and the
 * number of transports made and closed and the waits the run asked for.
 */
export function digestOf(r) {
    let overall = null;
    try { overall = JSON.parse(r.out).overall ?? null; } catch { /* a usage error prints no result */ }
    const sent = r.factory.sent;
    return {
        code: r.code, overall, requests: sent.length, writes: sent.filter((s) => s.method === 'POST' && WRITE_PATHS.has(s.path)).length, made: r.factory.made, closed: r.factory.closed,
        waits: r.waits, requestsDigest: bytesOf(sent), outDigest: sha(r.out), errDigest: sha(r.err),
    };
}

/** Runs every scenario (or the ones named; or the ones whose id starts with `prefix`) and returns { id: record }; with `withRuns`, { id: { record, run } } so a test can look at the run itself. */
export async function recordAll(only = null, { withRuns = false, prefix = null } = {}) {
    const out = {};
    for (const [id, scenario] of Object.entries(SCENARIOS)) {
        if (only !== null && !only.includes(id)) continue;
        if (prefix !== null && !id.startsWith(prefix)) continue;
        const r = await reproducibly(() => scenario.run());
        const record = digestOf(r);
        out[id] = withRuns ? { record, run: r } : record;
    }
    return out;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = await recordAll(null, { prefix: process.argv[2] ?? null });
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}

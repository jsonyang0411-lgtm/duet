#!/usr/bin/env node
// tools/qc-overall-scene-differential.mjs — the scene work against the code it started from, request for request (offline: every run goes through the repository's own fake 千川 platform behind the
// real page transport; nothing leaves the process, nothing is opened).
//
//   git archive <the commit before the scene work> | tar -x -C <baseDir>
//   node tools/qc-overall-scene-differential.mjs <baseDir>              (the code root to compare is this repository; or give a second directory)
//
// It runs the same scenarios through the plan commands and `uni-campaigns` of BOTH code roots — each plan write (preview and run), `campaign-detail`, and six runs of `uni-campaigns` — for a plan whose
// detail says nothing about the scene (`none`: the scene is taken out of the detail in both roots), says 全域 (`auto0`), or says 乘方 (`auto1` nested, `top1` top-level), records what was sent (method,
// path, query, body, header names — the signature headers' values are time and a random key) and what came out, and compares. The claim it checks: for a plan whose detail says scene 0, and for every
// `uni-campaigns` run, the requests are the same and the results are the same once the added keys are taken out (`adlabScene`, `scene` and `sceneProblem` anywhere; `scenes` and `completeMeans` at the
// top; the notes about 乘方 plans) — and stderr too, except for the 乘方 notes. The lifecycle writes (switch, budget, ROI, rename, delete) of a plan that reads as 乘方 or says nothing send the same
// requests (with a note and the scene in their state, which the comparison takes out). Since the 乘方 work on the plan writes (overall-table.mjs) a lifecycle run that holds a 乘方 plan makes ONE more
// read, of the account's whitelist, to know the table whose body it builds, and — since the seven tests of the page's redirect (the A/B variable is the seventh) — a second one, of user/info, when no flag of the
// whitelist decides the table (the fake platform's has none) — the comparison takes those reads out of what was sent, and the `overallTable` block, the evidence text (`basis`) and the count of
// requests (`platformRequests`: what was sent is compared itself) out of the result; the
// bodies are the same on the fake platform's whitelist, which lacks pmc_overall_list_v2 (the Vue table: the bodies the commands always sent). The scenarios that are DIFFERENT on purpose are plan-edit-schedule, plan-edit-aigc and plan-edit-hours on a plan
// that reads as 乘方 or whose detail places it nowhere: they send no write. Exit 0 when every scenario that should be identical is.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await import(path.join(HERE, 'test/hermetic.mjs')); // only loopback is reachable, never the debugging port of Chrome

const VARIANTS = ['none', 'auto0', 'auto1', 'top1'];
const inject = (variant, detail) => {
    const info = detail.data.adDetailInfo;
    // `none` is a detail that says nothing about the scene: the edit fixture of the current code carries adlabScene 0 (a live 全域 detail does), so the place is taken out in both roots
    if (variant === 'none') {
        delete info.adlabScene;
        if (info.autoManageCmd && typeof info.autoManageCmd === 'object') delete info.autoManageCmd.adlabScene;
    }
    if (variant === 'auto0') info.autoManageCmd = { ...(info.autoManageCmd ?? {}), adlabScene: 0 };
    if (variant === 'auto1') info.autoManageCmd = { ...(info.autoManageCmd ?? {}), adlabScene: 1 };
    if (variant === 'top1') info.adlabScene = 1;
    return detail;
};

/** Every scenario of one code root: { '<command> <argv> | <variant> | <mode>': { code, sent, json, err } }. */
export async function record(root) {
    const imp = (rel) => import(path.join(root, rel));
    const W = await imp('test/qianchuan-write-helpers.mjs');
    const P = await imp('test/qianchuan-plan-helpers.mjs');
    const E = await imp('test/qianchuan-plan-edit-helpers.mjs');
    const uni = await imp('src/commands/qianchuan/uni-campaigns.mjs');
    const modules = {};
    for (const name of ['plan-switch', 'plan-budget', 'plan-roi', 'plan-rename', 'plan-delete', 'plan-edit-schedule', 'plan-edit-aigc', 'plan-edit-hours', 'campaign-detail']) modules[name] = await imp(`src/commands/qianchuan/${name}.mjs`);

    const sentOf = (factory) => factory.sent.map((s) => ({ method: s.method, path: s.path, query: s.query, body: s.body, headers: (s.headers ?? []).map(([k]) => k) }));
    async function runOne(name, argv, { variant, edit, plans, mode }) {
        const state = (edit ? E : P).fresh('ok', plans);
        const detailOf = edit ? E.editDetailOf : P.detailOf;
        state.readBroken = (id) => (Object.hasOwn(state.plans, id) ? inject(variant, detailOf(id, state.plans[id])) : { status_code: 40004, message: 'gone' });
        const factory = W.pageFactory((edit ? E : P).platform(state), {});
        const r = await W.runCommand([...argv, ...(mode === 'execute' ? ['--execute'] : [])], modules[name], name, factory, { env: {}, now: edit ? () => E.NOW : undefined });
        let json = null;
        try { json = r.json(); } catch { /* not JSON */ }
        return { code: r.code, sent: sentOf(factory), json, err: r.err };
    }

    const out = {};
    const A = P.A;
    const B = P.B;
    const editPlans = () => ({ [A]: E.editPlan(), [B]: E.editPlan({ name: '测试计划B' }) });
    const lifePlans = () => ({ [A]: P.plan({ smartBidType: 0 }), [B]: P.plan({ name: '测试计划B', smartBidType: 0, budget: '5500000' }) });
    const livePlans = () => ({ [A]: E.editPlan({ marGoal: 2, smartBidType: 7, dailyDeliverySeconds: '28800', deliverySeconds: '5400', ecpRoi2Goal: undefined }) });
    const scenarios = [
        ['plan-switch', ['--id', A, '--to', 'off'], {}],
        ['plan-switch', ['--id', `${A},${B}`, '--to', 'off'], {}],
        ['plan-budget', ['--id', A, '--to', '321'], {}],
        ['plan-roi', ['--id', A, '--to', '2.6'], {}],
        ['plan-rename', ['--id', A, '--to', '改名后的测试计划'], {}],
        ['plan-delete', ['--id', A], {}],
        ['plan-edit-schedule', ['--id', A, '--to', '2026-11-03'], { edit: true }],
        ['plan-edit-aigc', ['--id', A, '--to', 'on'], { edit: true }],
        ['plan-edit-hours', ['--id', A, '--to', '6'], { edit: true, plans: livePlans }],
        ['campaign-detail', ['--id', A], { edit: true, readonly: true }],
    ];
    for (const [name, argv, o] of scenarios) {
        for (const variant of VARIANTS) {
            for (const mode of (o.readonly ? ['read'] : ['preview', 'execute'])) {
                const key = `${name} ${argv.join(' ')} | ${variant} | ${mode}`;
                out[key] = await runOne(name, argv, { variant, edit: Boolean(o.edit), plans: (o.plans ?? (o.edit ? editPlans : lifePlans))(), mode });
            }
        }
    }

    // ---- uni-campaigns (the fixture platform of test/qianchuan-uni-campaigns-stats.test.mjs, in miniature)
    const REQUIRED = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
    const OPTIONAL = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
    const ad = (id, over = {}) => ({
        id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, externalActionName: 'x',
        adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } },
        createTime: '1700000', modifyTime: '1700001', ...over,
    });
    const answer = (ads, { total = ads.length, page = 1 } = {}) => ({
        status_code: 0, message: 'success',
        data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 'sess-1', pagination: { page, pageSize: 20, totalNum: String(total) } },
    });
    const lists = {
        '1/0': (body) => (body.page === 1 ? answer([ad('11', { adlabScene: 0 }), ad('12')], { total: 3 }) : answer([ad('13', { autoManageCmd: { adlabScene: 0 } })], { total: 3, page: 2 })),
        '1/7': answer([ad('21', { smartBidType: 7, adlabScene: 0 })]),
        '2/0': answer([ad('31', { adlabScene: 0 })]),
        '2/7': answer([]),
    };
    const platform = ({ url, body }) => {
        if (url.pathname === REQUIRED) { const l = lists[`${body.uniPromShopView}/${body.smartBidType}`]; return typeof l === 'function' ? l(body) : (l ?? answer([])); }
        if (url.pathname === OPTIONAL) return answer([ad('11', { roi2EffectiveDelivery: 1 })]);
        return { status_code: 999, message: `unexpected ${url.pathname}` };
    };
    for (const argv of [[], ['--no-optional'], ['--view', 'shop', '--bid', 'nobid'], ['--raw', '--no-optional'], ['--page-size', '2', '--max-pages', '2', '--no-optional'], ['--start', '2026-09-01', '--end', '2026-09-02', '--no-optional']]) {
        const factory = W.pageFactory(platform, {});
        const r = await W.runCommand(argv, uni, 'uni-campaigns', factory, { env: {} });
        let json = null;
        try { json = r.json(); } catch { /* not JSON */ }
        out[`uni-campaigns ${argv.join(' ')}`] = { code: r.code, sent: sentOf(factory), json, err: r.err };
    }
    return out;
}

const DROP_TOP = new Set(['scenes', 'completeMeans', 'overallTable']);
/** The read a run makes once it holds a 乘方 plan (overall-table.mjs): not a request of the scene work, and not of the base. */
const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
/** (and, when none of the six flags of the page's redirect is true — the fake platform's whitelist has none — user/info, for the A/B variable that is the seventh test: readOverallTable) */
const USER_INFO_PATH = '/ad/api/v1/account/user/info';
const withoutWhitelistRead = (sent) => sent.filter((s) => s.path !== WHITELIST_PATH && s.path !== USER_INFO_PATH);
/** The keys the scene work added to a plan's state or row, wherever they are — and, since the 乘方 work on the plan writes, the evidence text of a write and the count of requests (a 乘方 run reads the whitelist once more). */
const DROP_ANYWHERE = new Set(['adlabScene', 'scene', 'sceneProblem', 'platformRequests', 'basis']);
const SCENE_NOTE = /^plans? [\d, ]+ (?:is a|are) 乘方 plans?\b/;
/** A result without what the scene work added: the keys adlabScene / scene / sceneProblem anywhere, scenes / completeMeans at the top, the notes about 乘方 plans (a notes list left empty is absent). */
export function strip(v, top = true) {
    if (typeof v === 'string') return v.split('\n').filter((line) => !/^note: plans? [\d, ]+ (?:is a|are) 乘方 plans?\b/.test(line)).join('\n');
    if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : strip(x, false))).filter((x) => !(typeof x === 'string' && SCENE_NOTE.test(x)));
    if (v && typeof v === 'object') {
        const o = {};
        for (const [k, x] of Object.entries(v)) {
            if (DROP_ANYWHERE.has(k) || (top && DROP_TOP.has(k))) continue;
            const stripped = strip(x, false);
            if (k === 'notes' && Array.isArray(stripped) && stripped.length === 0) continue;
            o[k] = stripped;
        }
        return o;
    }
    return v;
}

/**
 * Compares two recordings. @returns {{ total: number, identical: string[], different: string[] }} the keys of the scenarios whose requests and (stripped) results agree, and the others.
 * `reference` is the variant of the base recording every scenario of `now` is compared with: `none` for the code the scene work started from (it ignores the scene, so its `none` run is every run); a
 * recording of the CURRENT code compared with itself names `auto0` instead — the variant the old code and the new one both write.
 */
export function compare(base, now, { reference = 'none' } = {}) {
    const identical = [];
    const different = [];
    for (const key of Object.keys(now)) {
        const [head, variant, mode] = key.split(' | ');
        // the old code ignores the scene, so compare with its reference run — except campaign-detail, whose raw autoManage block shows the injected field
        const baseKey = head.startsWith('campaign-detail') || variant === undefined ? key : `${head} | ${reference} | ${mode}`;
        const b = base[baseKey];
        const n = now[key];
        const same = b !== undefined && JSON.stringify(withoutWhitelistRead(b.sent)) === JSON.stringify(withoutWhitelistRead(n.sent)) && JSON.stringify(strip(b.json)) === JSON.stringify(strip(n.json))
            && b.code === n.code && strip(b.err) === strip(n.err);
        (same ? identical : different).push(key);
    }
    return { total: Object.keys(now).length, identical, different };
}

/**
 * What the different scenarios must be: only plan-edit-schedule, plan-edit-aigc and plan-edit-hours on a plan that reads as 乘方 (variants auto1 and top1) or whose detail says nothing (none) — they
 * send no write for it. Everything else is identical: a plan whose detail says scene 0 (auto0), every uni-campaigns run, and the lifecycle writes of a 乘方 plan or a plan with no scene (same requests,
 * same results once the added keys and the 乘方 note are taken out).
 */
export function unexpected(different) {
    return different.filter((key) => !/^plan-edit-(schedule|aigc|hours) .* \| (none|auto1|top1) \| /.test(key));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const baseDir = process.argv[2];
    if (!baseDir) { console.error('usage: node tools/qc-overall-scene-differential.mjs <baseDir> [<newDir>]'); process.exit(2); }
    const base = await record(path.resolve(baseDir));
    const now = await record(path.resolve(process.argv[3] ?? HERE));
    const { total, identical, different } = compare(base, now);
    const strangers = unexpected(different);
    const onOverall = (k) => / \| (auto1|top1) \| /.test(k);
    console.log(`compared ${total} scenarios: ${identical.length} identical to the base (requests; results without the added keys; stderr without the 乘方 notes), ${different.length} different`);
    console.log(`  identical: ${identical.filter((k) => !onOverall(k)).length} for a plan whose detail says scene 0 or nothing (the lifecycle writes) and for every uni-campaigns run, ${identical.filter(onOverall).length} lifecycle runs of a 乘方 plan (the same requests)`);
    console.log(`  different: ${different.length} runs of plan-edit-schedule / plan-edit-aigc / plan-edit-hours on a 乘方 plan or a plan whose detail says nothing (refused: no write request)`);
    if (strangers.length) { console.log('UNEXPECTED differences:'); for (const k of strangers) console.log(`  ${k}`); }
    process.exitCode = strangers.length ? 1 : 0;
}

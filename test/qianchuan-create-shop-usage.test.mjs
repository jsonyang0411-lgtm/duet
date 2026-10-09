import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cmd from '../src/commands/qianchuan/plan-create-shop.mjs';
import { PLAN_KEY, SUGGESTED, caveatsOf, help, options, requestOf } from '../src/commands/qianchuan/plan-create-shop.mjs';
import { TRANSPORT_OPTIONS } from '../src/transports.mjs';
import { WRITE_OPTIONS } from '../src/write-command.mjs';
import { ACCOUNT_OPTIONS } from '../src/commands/qianchuan/common.mjs';
import { PAUSE_OPTIONS } from '../src/commands/qianchuan/pause-after-create.mjs';
import { CREATE, OFFERED_READS, P, PRESEND_READS, closedAll, flags, fresh, item, makeGo, noSecrets, writesOf } from './qianchuan-create-shop-helpers.mjs';

// The arguments of `qianchuan plan-create-shop`: every problem is a usage error (exit 2) BEFORE a transport exists — nothing is opened, read or sent — the plan file is as strict as the
// other plan files, the two numbers are read exactly, and the words of the help say what the command does. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-shop');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-shop-'));
const planFile = (content, name = 'plan.json') => {
    const file = path.join(tmp(), name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};

/** A run that must be refused before anything is made: exit 2, no transport made (so none to close), nothing sent, and the platform's state untouched. */
async function refused(argv, why, state = fresh()) {
    const r = await go(argv, state);
    assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
    assert.equal(r.factory.made, 0, `${why}: a transport was made`);
    assert.deepEqual(r.seen, [], `${why}: something was sent`);
    assert.deepEqual(state.bodies, [], why);
    assert.equal(r.out, '', `${why}: a usage error prints no result`);
    closedAll(r);
    return r;
}

test('the flags: both are required, each is read exactly (a plain decimal, two decimals at most), and every refusal happens before any transport exists', async () => {
    const cases = [
        [[], 'no flags at all', /missing: --budget, --roi/],
        [['--budget', '300'], 'no --roi', /missing: --roi/],
        [['--roi', '2'], 'no --budget', /missing: --budget/],
        [['--budget', '', '--roi', '2'], 'an empty --budget is a missing one', /missing: --budget/],
        [['--budget', '300', '--roi', ''], 'an empty --roi is a missing one', /missing: --roi/],
        [['--budget', 'abc', '--roi', '2'], 'budget text', /budget/],
        [['--budget', '0', '--roi', '2'], 'budget zero', /budget must be more than 0/],
        [['--budget', '0.00', '--roi', '2'], 'budget 0.00', /budget must be more than 0/],
        [['--budget', '-5', '--roi', '2'], 'budget negative', /budget/],
        [['--budget', '1.005', '--roi', '2'], 'budget with three decimals', /budget/],
        [['--budget', '1e3', '--roi', '2'], 'budget in exponent form', /budget/],
        [['--budget', '1,000', '--roi', '2'], 'budget with a comma', /budget/],
        [['--budget', '+5', '--roi', '2'], 'budget with a sign', /budget/],
        [['--budget', '007', '--roi', '2'], 'budget with leading zeros (the page: 不能以0开头)', /budget/],
        [['--budget', '300', '--roi', '0'], 'roi zero', /ROI goal/],
        [['--budget', '300', '--roi', '0.009'], 'roi below the page\'s 0.01', /ROI goal/],
        [['--budget', '300', '--roi', '10000.01'], 'roi above the page\'s 10000', /ROI goal/],
        [['--budget', '300', '--roi', '2.555'], 'roi with three decimals', /ROI goal/],
        [['--budget', '300', '--roi', '-2'], 'roi negative', /ROI goal/],
        [['--budget', '300', '--roi', 'abc'], 'roi text', /ROI goal/],
        [['--budget', '300', '--roi', '1e3'], 'roi in exponent form', /ROI goal/],
        [['--budget', 'Suggested', '--roi', '2'], 'the keyword is lower case only', /budget/],
        [['--budget', '300', '--roi', '2', '--aavid', 'abc'], '--aavid that is not digits', /--aavid must be digits/],
        [['--budget', '300', '--roi', '2', '--aavid', '93 00'], '--aavid with a space', /--aavid must be digits/],
        [['--budget', '300', '--roi', '2', '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], '--out that cannot be written (the result of a real write would be lost)', /--out/],
        [['--budget', '300', '--roi', '2', '--bogus'], 'an option the command does not have', /bogus/],
        [['--budget', '300', '--roi', '2', 'extra'], 'a positional argument', /./],
    ];
    for (const [argv, why, message] of cases) {
        const r = await refused(argv, why);
        assert.match(r.err, message, why);
    }
});

test('the plan file: exactly one target, known keys only, budget and roi a number or text, the note text, no key twice — every refusal before any transport', async () => {
    const good = { budget: '400.5', roi: 2.5, note: 'a note' };
    const cases = [
        [planFile({ targets: [] }), 'no target', /exactly one target/],
        [planFile({ targets: [good, good] }), 'two targets', /exactly one target/],
        [planFile([good, good]), 'two targets as a bare list', /exactly one target/],
        [planFile({ targets: [null] }), 'a null target', /not an object/],
        [planFile({ targets: [[]] }), 'a list as the target', /not an object/],
        [planFile({ targets: [{ ...good, name: 'x' }] }), 'an unknown key (the page names the plan itself)', /unknown key\(s\): name \(allowed: budget, roi, note\)/],
        [planFile({ targets: [{ ...good, aweme: '9200000000000011' }] }), 'an aweme (the platform names it)', /unknown key\(s\): aweme/],
        [planFile({ targets: [good], extra: 1 }), 'an unknown top-level key', /unknown top-level key\(s\): extra/],
        [planFile({ targets: [{ ...good, note: 5 }] }), 'a note that is not text', /"note" must be text/],
        [planFile({ targets: [{ ...good, budget: true }] }), 'a boolean budget', /"budget" must be a number or text/],
        [planFile({ targets: [{ ...good, roi: {} }] }), 'an object roi', /"roi" must be a number or text/],
        [planFile({ targets: [{ ...good, roi: null }] }), 'a null roi', /"roi" must be a number or text/],
        [planFile('{"targets":[{"budget":"300","budget":"400","roi":2}]}'), 'a key twice', /names the key "budget" twice/],
        [planFile('{ not json'), 'invalid JSON', /not valid JSON/],
        [path.join(tmp(), 'missing.json'), 'a file that does not exist', /cannot read --agreement/],
        [tmp(), 'a directory', /not a regular file/],
        [planFile({ targets: [{ roi: 2 }] }), 'no budget in the file', /missing: --budget/],
        [planFile({ targets: [{ budget: '300' }] }), 'no roi in the file', /missing: --roi/],
        [planFile({ targets: [{ budget: '0', roi: 2 }] }), 'budget zero in the file', /budget must be more than 0/],
        [planFile({ targets: [{ budget: '300', roi: 10001 }] }), 'roi too high in the file', /ROI goal/],
    ];
    for (const [file, why, message] of cases) {
        const r = await refused(['--agreement', file], why);
        assert.match(r.err, message, why);
    }
    // the file and the flags are two ways to say the same thing: not both
    for (const clash of [['--budget', '300'], ['--roi', '2']]) {
        const r = await refused(['--agreement', planFile({ targets: [good] }), ...clash], 'the file and a flag');
        assert.match(r.err, /give --agreement or the plan flags, not both \(also given: --(budget|roi)\)/);
    }
});

test('the plan file says the same as the flags: the request on the wire is the same body, the note is the caller\'s and reaches the result; budget and roi may be numbers, text or "suggested"', async () => {
    const byFlags = await go([...flags(), '--execute'], fresh());
    assert.equal(byFlags.code, 0, byFlags.err);
    const fromFile = await go(['--agreement', planFile({ targets: [{ budget: '400.5', roi: 2.5, note: 'for the record' }] }), '--execute'], fresh());
    assert.equal(fromFile.code, 0, fromFile.err);
    const strip = (r) => JSON.stringify({ ...JSON.parse(writesOf(r)[0].body), orderName: 'N' });
    assert.equal(strip(fromFile), strip(byFlags), 'the body the page would merge is the same, whichever way the two numbers were given (the name carries the clock)');
    assert.equal(fromFile.json().plan.note, 'for the record');
    assert.equal(byFlags.json().plan.note, null);
    // numbers as JSON numbers
    const numbers = await go(['--agreement', planFile({ targets: [{ budget: 400.5, roi: 2.5 }] }), '--execute'], fresh());
    assert.equal(numbers.code, 0, numbers.err);
    assert.equal(JSON.parse(writesOf(numbers)[0].body).deliveryCmds[0].deliveryStrategyCmd.budget, '40050000');
    // a bare list is the same file
    const bare = await go(['--agreement', planFile([{ budget: '400.5', roi: '2.5' }]), '--execute'], fresh());
    assert.equal(bare.code, 0, bare.err);
    assert.equal(JSON.parse(writesOf(bare)[0].body).deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal, 2.5);
    // the keyword in the file
    const suggested = await go(['--agreement', planFile({ targets: [{ budget: 'suggested', roi: 'suggested' }] }), '--execute'], fresh());
    assert.equal(suggested.code, 0, suggested.err);
    assert.deepEqual(suggested.json().plan.budget.mode, 'suggested');
    assert.deepEqual(suggested.json().plan.roi.mode, 'suggested');
    for (const r of [byFlags, fromFile, numbers, bare, suggested]) { closedAll(r); noSecrets(r); }
});

test('requestOf: what the flags and the file mean, before anything is made — the two numbers as the page reads them, the keyword, the note', () => {
    assert.deepEqual(requestOf({ budget: '400.5', roi: '2.5' }), { budget: { mode: 'explicit', yuan: '400.5', units: '40050000' }, roi: { mode: 'explicit', value: 2.5 }, note: null });
    assert.deepEqual(requestOf({ budget: ' 12 ', roi: ' 3 ' }), { budget: { mode: 'explicit', yuan: '12', units: '1200000' }, roi: { mode: 'explicit', value: 3 }, note: null });
    assert.deepEqual(requestOf({ budget: SUGGESTED, roi: SUGGESTED }), { budget: { mode: 'suggested' }, roi: { mode: 'suggested' }, note: null });
    assert.equal(SUGGESTED, 'suggested');
    assert.deepEqual(requestOf({ budget: '999999999.99', roi: '10000' }).budget.units, '99999999999000');
    assert.equal(requestOf({ budget: '0.01', roi: '0.01' }).roi.value, 0.01);
    // the file
    const file = planFile({ targets: [{ budget: 300, roi: 'suggested', note: 'n' }] });
    assert.deepEqual(requestOf({ agreement: file }), { budget: { mode: 'explicit', yuan: '300', units: '30000000' }, roi: { mode: 'suggested' }, note: 'n' });
    assert.throws(() => requestOf({ agreement: file, budget: '1' }), (err) => err.exitCode === 2 && /not both/.test(err.message));
    assert.throws(() => requestOf({ budget: '1' }), (err) => err.exitCode === 2 && /missing: --roi/.test(err.message));
    assert.throws(() => requestOf({ budget: '0', roi: '1' }), (err) => err.exitCode === 2);
    // a thrown problem is always the usage error (exit 2), never a bare TypeError the dispatcher would print as a crash
    for (const bad of [{ budget: {}, roi: '2' }, { budget: '300', roi: [] }, { budget: null, roi: '2' }, { budget: '300', roi: 1e21 }]) {
        assert.throws(() => requestOf(bad), (err) => err.exitCode === 2, JSON.stringify(bad));
    }
});

test('the options and the help: the command takes exactly its flags and the shared ones; the help names the page function it drives, what it changes, its limits and the four levels', () => {
    assert.deepEqual(Object.keys(options).sort(), [...new Set(['agreement', 'budget', 'roi', 'no-open', 'out', ...Object.keys(ACCOUNT_OPTIONS), ...Object.keys(WRITE_OPTIONS), ...Object.keys(PAUSE_OPTIONS), ...Object.keys(TRANSPORT_OPTIONS)])].sort());
    const first = help.split('\n')[0];
    assert.equal(first, 'dy qianchuan plan-create-shop — create the shop\'s 全域推广 · 全店托管 plan (WRITE: a preview unless --execute)');
    for (const must of [
        '一键全店省心投放', // the button it drives
        'POST /ad/api/creation/v1/ad/create', 'ONE plan per run', 'it spends budget',
        'Not a delete, not a pause', 'qianchuan plan-switch --to off', 'qianchuan plan-delete',
        'roi2UpperBound', '最大不超过', // the cap
        'get-suggested-budget-v2', '300 ~ 999999999.99',
        'grade B', 'never done', 'real execution not authorized', 'registered and previewable', 'verified OFFLINE',
        'Restore: none', 'pcCreateInfoHint 2', 'multi-抖音号', 'INDETERMINATE',
        '--execute', '--agreement', '--transport',
    ]) assert.ok(help.replace(/\s+/g, ' ').includes(must), `the help says ${must}`);
});

test('the help says exactly which reads are asked again just before the send — the four the pre-send check makes — and which are read once, and the test of it is the real read sequence', async () => {
    const text = help.replace(/\s+/g, ' ');
    // review finding: "all are asked again just before the send" was wrong: user/info, get-whitelist and get-option are read once
    assert.doesNotMatch(text, /all are asked again just before the send|all asked again just before the send/);
    assert.match(text, /Just before the send get-config-v2 \(and the promotion flag, for a shop that deleted its plan\), the risk decision and the two suggestion reads are asked again; user\/info, get-whitelist and get-option are read once/);
    // the claim is what the command does: the reads of a run between the preview reads and the create POST are exactly PRESEND_READS, and none of the three "read once" paths is among them
    const r = await go([...flags(), '--execute'], fresh());
    const beforeSend = r.seen.slice(0, r.seen.indexOf(CREATE));
    assert.deepEqual(beforeSend.slice(OFFERED_READS.length), PRESEND_READS);
    for (const once of [P.userInfo, P.whitelist, P.option]) assert.equal(beforeSend.filter((x) => x.endsWith(once)).length, 1, `${once} is read once before the send`);
    for (const again of [P.config, P.riskDefense, P.budgetSuggestion, P.suggestion]) assert.equal(beforeSend.filter((x) => x.endsWith(again)).length, 2, `${again} is read twice before the send`);
    closedAll(r);
    // the allow-list of the tip, the promotion flag and the unit of the incentive are said in the help
    for (const must of [
        'ALLOW-LIST', 'hasUndeletedAd must be false in so many words', 'availableAdInfo must be absent', 'must be 1', '「全店计划暂不支持投放」', 'promotion period', 'IsHit520, IsHit618 or ThemeStage',
        '/ad/api/promotion/agw/IsAdvHitGrandPromotion', 'only for a shop that deleted its plan', '1/100000 yuan', 'amountYuan', 'rawAmount',
    ]) assert.ok(text.includes(must), `the help says ${must}`);
});

test('caveatsOf: each thing the caller should know has its own line, and a run where none applies has none', () => {
    const base = {
        facts: { flags: { Hit24PurPayROI: false, inOverallMarketingWhiteList: true }, graph: false }, req: { roi: { mode: 'explicit', value: 2 }, budget: { mode: 'explicit' } },
        budgetSuggestion: { available: true, reason: null }, roiSuggestion: { available: true, reason: null, roi2UpperBound: 8 }, roiWarnings: [], offered: true, aigc: true, config: { hasAd: false },
    };
    assert.deepEqual(caveatsOf(base), []);
    const one = (over, pattern) => { const l = caveatsOf({ ...base, ...over }); assert.equal(l.length, 1, JSON.stringify(l)); assert.match(l[0], pattern); };
    const flagsOf = (o) => ({ ...base.facts, flags: { ...base.facts.flags, ...o } });
    assert.match(caveatsOf({ ...base, offered: false, budgetSuggestion: { available: false, reason: 'x' }, roiSuggestion: { available: false, reason: 'x' } })[0], /would not offer the form.*the budget range and the ROI cap.*were not made/);
    assert.equal(caveatsOf({ ...base, offered: false })[0].includes('would not offer'), true);
    one({ budgetSuggestion: { available: false, reason: 'no budget' } }, /get-suggested-budget-v2 gave no suggestion \(no budget\).*300 ~ 999999999\.99/);
    one({ roiSuggestion: { available: false, reason: 'refused' } }, /roi2-goal\/batch-get-suggestion gave no suggestion \(refused\).*NOT checked/);
    one({ roiSuggestion: { available: true, reason: null, roi2UpperBound: null } }, /no roi2UpperBound.*applies no cap/);
    one({ roiWarnings: ['当前设置偏高'] }, /^ROI: 当前设置偏高$/);
    one({ facts: flagsOf({ Hit24PurPayROI: true }) }, /24小时 \/ 1小时.*default \(净成交ROI, 576\)/);
    one({ facts: { ...base.facts, graph: true } }, /suggestion-graph flag.*the baseline first, then the list of two inputs.*none of it has been seen on the wire/);
    one({ facts: flagsOf({ inOverallMarketingWhiteList: false }) }, /not in the 乘方 whitelist/);
    one({ aigc: null }, /hides the AIGC 动态创意 switch/);
    one({ req: { ...base.req, roi: { mode: 'suggested' } } }, /goal is the platform's suggestion/);
    one({ config: { hasAd: true } }, /deleted its plan.*hasUndeletedAd false.*QC_PC_OVERALL_SHOP_MAIN_TIP.*promotion period.*showGuideForTopPotentialProducts/);
    one({ config: { hasAd: false, incentive: { amountYuan: 50, rawAmount: 5000000, exposure: 1 } } }, /「50元推商品红包」.*incentiveAmount 5000000, which is in 1\/100000 yuan: the page divides it by 100000.*neither requests nor checks it/);
    assert.doesNotMatch(caveatsOf({ ...base, config: { hasAd: false, incentive: { amountYuan: 50, rawAmount: 5000000, exposure: 1 } } })[0], /5000000元/);
    assert.deepEqual(caveatsOf({ ...base, config: { hasAd: false, incentive: { amountYuan: 0, rawAmount: 0, exposure: 1 } } }), [], 'a zero amount labels nothing');
    assert.deepEqual(caveatsOf({ ...base, config: { hasAd: false, incentive: { amountYuan: null, rawAmount: null, exposure: 1 } } }), []);
    assert.deepEqual(caveatsOf({ ...base, config: { hasAd: false, incentive: null } }), []);
    assert.deepEqual(caveatsOf({ ...base, offered: false, config: { hasAd: false, incentive: { amountYuan: 50, rawAmount: 5000000, exposure: 1 } } }).filter((l) => /红包/.test(l)), [], 'no button, no label');
    // the promotion flag the platform refused: the page goes on without it, the caveat says the check was not made — only where the form is offered, and only for that
    const refused = { available: false, reason: 'PLATFORM_ERROR 40004', hit520: false, hit618: false, themeStage: null, active: false };
    one({ promotion: refused }, /promotion-period flag \(GET \/ad\/api\/promotion\/agw\/IsAdvHitGrandPromotion\) gave no answer \(PLATFORM_ERROR 40004\).*NOT checked/);
    assert.deepEqual(caveatsOf({ ...base, promotion: { available: true, reason: null, hit520: false, hit618: false, themeStage: null, active: false } }), []);
    assert.deepEqual(caveatsOf({ ...base, promotion: null }), []);
    assert.deepEqual(caveatsOf({ ...base, offered: false, promotion: refused }).filter((l) => /promotion-period/.test(l)), [], 'a form the page does not offer needs no promotion check');
    // the conditions that only matter when the form is offered are not said when it is not
    assert.equal(caveatsOf({ ...base, offered: false, aigc: null, facts: { ...base.facts, graph: true } }).some((l) => /AIGC|graph/.test(l)), false);
    assert.equal(caveatsOf({ ...base, offered: false, config: { hasAd: true } }).some((l) => /deleted its plan/.test(l)), false);
    // the caller may omit the config (an older call shape): nothing about a deleted plan
    const { config, ...withoutConfig } = base;
    assert.deepEqual(caveatsOf(withoutConfig), []);
});

test('PLAN_KEY is the one local key of the run: the create is the only target and its row is told by it', async () => {
    const r = await go([...flags(), '--execute'], fresh());
    assert.equal(PLAN_KEY, 'new-1');
    assert.equal(item(r).targetId, PLAN_KEY);
    assert.equal(r.json().items.length, 1);
    assert.deepEqual(r.seen.filter((s) => s === CREATE), [CREATE]);
    assert.ok(OFFERED_READS.length > 0);
    closedAll(r);
});

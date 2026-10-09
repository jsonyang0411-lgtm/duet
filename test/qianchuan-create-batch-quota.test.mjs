import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as quotaCommand from '../src/commands/qianchuan/quota.mjs';
import * as cmd from '../src/commands/qianchuan/plan-create-batch.mjs';
import { QUOTA_BASIS, QUOTA_CAMPAIGN_TYPE, QUOTA_PATHS, VERDICT, quotaVerdict, readQuota } from '../src/commands/qianchuan/create-batch-quota.mjs';
import { qianchuanContext } from '../src/commands/qianchuan/common.mjs';
import {
    checkAnswer, compactFlags, createsOf, diagnosisAnswer, freshBatch, makeGoBatch, seenPaths, writeRequests,
} from './qianchuan-create-batch-helpers.mjs';
import { pageFactory, runCommand } from './qianchuan-write-helpers.mjs';
import { SITES } from '../src/sites.mjs';

// The account's plan quota, against the number of targets (create-batch-quota.mjs). It blocks only when the read is UNAMBIGUOUS, and says what it read and what it did not establish.
// Every id, name and number here is made up.

const go = makeGoBatch(cmd);
const figures = (over = {}) => ({ totalQuota: 50, usedQuota: 5, feedMaxQuotaCount: 50, isNewAdv: false, ...over });
const asks = (needed, over, extra = {}) => quotaVerdict({ figures: figures(over), needed, ...extra });

test('the two paths and the campaign type are the ones `qianchuan quota` sends: the same requests, the same query, in the same order', async () => {
    const seen = [];
    const factory = pageFactory(async ({ method, url }) => {
        seen.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams) });
        return url.pathname === QUOTA_PATHS.diagnosis ? diagnosisAnswer() : checkAnswer();
    });
    const own = await runCommand([], quotaCommand, 'quota', factory);
    assert.equal(own.code, 0, own.err);
    assert.equal(seen.length, 2);
    const run = await go(compactFlags(), freshBatch());
    assert.equal(run.code, 0, run.err);
    const batchReads = run.factory.sent.filter((s) => [QUOTA_PATHS.diagnosis, QUOTA_PATHS.check].includes(s.path));
    assert.deepEqual(batchReads.map((s) => ({ method: s.method, path: s.path, query: s.query })), seen, 'the batch asks what qianchuan quota asks, in the same order');
    assert.deepEqual(seen.map((s) => s.path), [QUOTA_PATHS.diagnosis, QUOTA_PATHS.check]);
    assert.equal(seen[1].query.CampaignType, '1');
    assert.equal(QUOTA_CAMPAIGN_TYPE, 1);
    assert.ok(batchReads.every((s) => s.method === 'GET' && s.body === null), 'reads, no body');
});

test('the verdict: FITS up to what is left (the boundary included), EXCEEDS beyond it — remaining is total minus used and never below 0', () => {
    const fits = asks(45);
    assert.deepEqual([fits.verdict, fits.blocks, fits.remaining, fits.read, fits.needed], [VERDICT.FITS, false, 45, true, 45]);
    assert.match(fits.note, /^45 target\(s\) against 45 left \(5 of 50 used\)\./);
    const exceeds = asks(46);
    assert.deepEqual([exceeds.verdict, exceeds.blocks, exceeds.remaining], [VERDICT.EXCEEDS, true, 45]);
    assert.match(exceeds.note, /the batch has 46 target\(s\) and the quota has 45 left \(5 of 50 used\): refused before anything is created/);
    assert.equal(asks(1).verdict, VERDICT.FITS);
    assert.equal(asks(20, { usedQuota: 31 }).verdict, VERDICT.EXCEEDS, '50 - 31 = 19 left');
    assert.equal(asks(19, { usedQuota: 31 }).verdict, VERDICT.FITS);
    const over = asks(1, { usedQuota: 80 });
    assert.deepEqual([over.verdict, over.remaining, over.blocks], [VERDICT.EXCEEDS, 0, true], 'used above the total is 0 left, as the platform sent it');
    assert.equal(asks(1, { usedQuota: 50 }).verdict, VERDICT.EXCEEDS);
    assert.equal(asks(1, { usedQuota: 49 }).verdict, VERDICT.FITS);
});

test('what the verdict says is always the same basis: the 标准推广 quota, and that whether a 全域 plan counts against it is not established', () => {
    for (const v of [asks(1), asks(99), asks(1, { feedMaxQuotaCount: 7 }), asks(1, { totalQuota: 0, feedMaxQuotaCount: 0 }), quotaVerdict({ figures: null, failure: 'x', needed: 1 })]) {
        assert.equal(v.basis, QUOTA_BASIS);
        assert.equal(v.asked, true);
    }
    assert.match(QUOTA_BASIS, /标准推广 \(feed, CampaignType 1\)/);
    assert.match(QUOTA_BASIS, /whether a 全域 plan counts against it is not established/);
    assert.match(QUOTA_BASIS, /usedQuota read 0 on a day the account had 全域 plans/);
    assert.match(asks(99).note, /whether a 全域 plan counts against it is not established/);
});

test('an AMBIGUOUS read blocks nothing: the two reads disagree about the total, the total is 0, or a figure is too large to be read exactly — said in the note, with the figures', () => {
    const disagree = asks(30, { feedMaxQuotaCount: 20 });
    assert.deepEqual([disagree.verdict, disagree.blocks, disagree.read, disagree.totalQuota, disagree.feedMaxQuotaCount], [VERDICT.AMBIGUOUS, false, true, 50, 20]);
    assert.match(disagree.note, /the two quota reads disagree about the total \(50 and 20\); nothing is blocked on it/);
    assert.equal(Object.hasOwn(disagree, 'remaining'), false, 'no remaining is claimed from figures that disagree');
    const zero = asks(5, { totalQuota: 0, feedMaxQuotaCount: 0, usedQuota: 0 });
    assert.deepEqual([zero.verdict, zero.blocks], [VERDICT.AMBIGUOUS, false]);
    assert.match(zero.note, /the quota total is 0, which is not read as "no plan may be made"/);
    const huge = asks(5, { totalQuota: '9007199254740993', feedMaxQuotaCount: '9007199254740993' });
    assert.deepEqual([huge.verdict, huge.blocks], [VERDICT.AMBIGUOUS, false]);
    assert.match(huge.note, /too large to be read exactly/);
    assert.equal(asks(5, { usedQuota: '9007199254740993' }).verdict, VERDICT.AMBIGUOUS);
    const newAdv = asks(1, { isNewAdv: true });
    assert.equal(newAdv.isNewAdv, true);
    assert.equal(asks(1).isNewAdv, false);
});

test('a quota that could not be read is NOT_READ and blocks nothing: the platform decides, target by target', () => {
    const v = quotaVerdict({ figures: null, failure: 'the answer is not the shape', needed: 3 });
    assert.deepEqual([v.read, v.verdict, v.blocks, v.needed], [false, VERDICT.NOT_READ, false, 3]);
    assert.match(v.note, /the quota could not be read \(the answer is not the shape\); nothing is blocked on it, the platform decides target by target/);
    assert.match(quotaVerdict({ figures: undefined, needed: 1 }).note, /no reason given/);
});

test('readQuota reads the two answers through the transport and checks them as `qianchuan quota` does: a figure that is missing or not a whole number is SCHEMA_MISMATCH', async () => {
    const make = (diag, check) => pageFactory(async ({ url }) => (url.pathname === QUOTA_PATHS.diagnosis ? diag : check)).make(SITES.qianchuan);
    const read = async (diag, check) => {
        const t = make(diag, check);
        try { return await readQuota(t, await qianchuanContext(t, { aavid: '9300000000000001' })); } finally { t.close(); }
    };
    assert.deepEqual(await read(diagnosisAnswer(), checkAnswer()), { totalQuota: 50, usedQuota: 5, feedMaxQuotaCount: 50, isNewAdv: false });
    assert.equal((await read(diagnosisAnswer({ isNewAdv: true }), checkAnswer())).isNewAdv, true);
    assert.equal((await read(diagnosisAnswer({ maxQuotaCount: '9007199254740993' }), checkAnswer({ totalQuota: '9007199254740993', usedQuota: '1' }))).totalQuota, '9007199254740993');
    await assert.rejects(read(diagnosisAnswer(), checkAnswer({ totalQuota: '50' })), (err) => err.code === 'SCHEMA_MISMATCH' && /usedQuota/.test(err.message));
    await assert.rejects(read(diagnosisAnswer(), checkAnswer({ totalQuota: 'many', usedQuota: '1' })), (err) => err.code === 'SCHEMA_MISMATCH');
    await assert.rejects(read(diagnosisAnswer({ maxQuotaCount: undefined }), checkAnswer()), (err) => err.code === 'SCHEMA_MISMATCH' && /maxQuotaCount/.test(err.message));
    await assert.rejects(read({ status_code: 0, data: {} }, checkAnswer()), (err) => err.code === 'SCHEMA_MISMATCH');
});

// ---- through the command -------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a PREVIEW reads the quota once and shows it: the figures, the verdict and the basis — and a quota that refuses the batch is a loud line, not a failed preview', async () => {
    const fits = await go(compactFlags(), freshBatch());
    assert.equal(fits.code, 0, fits.err);
    const batch = fits.json().batch;
    assert.deepEqual([batch.quota.verdict, batch.quota.totalQuota, batch.quota.usedQuota, batch.quota.remaining, batch.quota.needed, batch.quota.blocks], ['FITS', 50, 5, 45, 3, false]);
    assert.equal(fits.state.quotaReads.length, 2, 'the two reads of qianchuan quota, once');
    assert.match(fits.err, /^note: quota: 3 target\(s\) against 45 left \(5 of 50 used\)\./m);
    assert.equal(fits.json().batchSummary.executable, true);

    const tight = freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '2' }), check: checkAnswer({ totalQuota: '2', usedQuota: '0' }) } });
    const r = await go(compactFlags(), tight);
    assert.equal(r.code, 0, 'a preview writes nothing, so it cannot fail: the quota is a warning, as a blocked target is');
    const q = r.json().batch.quota;
    assert.deepEqual([q.verdict, q.blocks, q.remaining], ['EXCEEDS', true, 2]);
    assert.match(r.err, /^\[PREVIEW_BLOCKED\] a run with --execute would send NOTHING: the quota refuses the batch \(see each target's blocked and the quota in batch.quota\)$/m);
    assert.equal(r.json().batchSummary.executable, false);
    assert.deepEqual(r.json().targets.map((t) => t.status), ['WOULD_CREATE', 'WOULD_CREATE', 'WOULD_CREATE'], 'each target alone would be created; it is the batch the quota refuses');
    assert.equal(createsOf(r).length, 0);
});

test('a RUN that the quota refuses sends nothing: every target is previewed, none is created, the rows are FAILED/notSent, the exit code is 1 and the line says why', async () => {
    const tight = freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '2' }), check: checkAnswer({ totalQuota: '2', usedQuota: '1' }) } });
    const r = await go([...compactFlags(), '--execute'], tight);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(writeRequests(r), [], 'not one write: the quota was read before anything was created');
    const res = r.json();
    assert.equal(res.executed, true);
    assert.equal(res.platformWrites, 0);
    assert.equal(res.overall, 'FAILED');
    assert.deepEqual(res.targets.map((t) => t.status), ['NOT_ATTEMPTED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.ok(res.items.every((i) => i.outcome === 'FAILED' && i.notSent === true));
    assert.match(res.targets[0].why, /the batch was refused before anything was sent \(the quota refuses it\)/);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: the batch cannot be created as it stands\. The quota refuses the batch: the batch has 3 target\(s\) and the quota has 1 left \(1 of 2 used\)/m);
    assert.equal(res.batchSummary.refusedUpFront, true);
    assert.equal(res.exists.length, 0);
    assert.equal(res.wayBack, null);
    assert.deepEqual(r.waits, [], 'no pause between targets that were not created');
});

test('the boundary: as many targets as plans left goes through; one more does not', async () => {
    const exactly = freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '10' }), check: checkAnswer({ totalQuota: '10', usedQuota: '7' }) } });
    const ok = await go([...compactFlags(), '--execute'], exactly);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(createsOf(ok).length, 3);
    const short = freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '10' }), check: checkAnswer({ totalQuota: '10', usedQuota: '8' }) } });
    const no = await go([...compactFlags(), '--execute'], short);
    assert.equal(no.code, 1);
    assert.equal(createsOf(no).length, 0);
});

test('a quota the two reads disagree about, or whose total is 0, does not block: the batch goes on and the result says what was read', async () => {
    for (const [why, answers] of Object.entries({
        'the reads disagree': { diagnosis: diagnosisAnswer({ maxQuotaCount: '1' }), check: checkAnswer({ totalQuota: '50', usedQuota: '49' }) },
        'a total of 0': { diagnosis: diagnosisAnswer({ maxQuotaCount: '0' }), check: checkAnswer({ totalQuota: '0', usedQuota: '0' }) },
    })) {
        const r = await go([...compactFlags(), '--execute'], freshBatch({ quotaAnswers: answers }));
        assert.equal(r.code, 0, `${why}: ${r.err}`);
        assert.equal(createsOf(r).length, 3, why);
        assert.equal(r.json().batch.quota.verdict, 'AMBIGUOUS', why);
        assert.equal(r.json().batch.quota.blocks, false, why);
    }
});

test('a quota that cannot be read (a changed shape, a refusal, an answer without data) is NOT_READ and blocks nothing; the batch goes on', async () => {
    for (const [why, answers] of Object.entries({
        'a changed shape': { diagnosis: diagnosisAnswer(), check: checkAnswer({ totalQuota: '50' }) },
        'a platform refusal': { diagnosis: { status_code: 40001, message: '没有权限' }, check: checkAnswer() },
        'no data': { diagnosis: { status_code: 0, message: 'success' }, check: checkAnswer() },
    })) {
        const r = await go([...compactFlags(), '--execute'], freshBatch({ quotaAnswers: answers }));
        assert.equal(r.code, 0, `${why}: ${r.err}`);
        assert.equal(createsOf(r).length, 3, why);
        const q = r.json().batch.quota;
        assert.deepEqual([q.read, q.verdict, q.blocks], [false, 'NOT_READ', false], why);
        assert.match(q.note, /the quota could not be read \(/, why);
        assert.match(r.err, /^note: quota: the quota could not be read/m, why);
    }
});

test('a wall or a lost login met by the quota read is not a failed read: the run stops there (76 / 77), with that one request sent', async () => {
    const wall = await go([...compactFlags(), '--execute'], freshBatch(), { override: ({ url }) => (url.pathname === QUOTA_PATHS.diagnosis ? { __raw: { sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] } } : undefined) });
    assert.equal(wall.code, 76, wall.err);
    assert.deepEqual(seenPaths(wall), [`GET ${QUOTA_PATHS.diagnosis}`]);
    assert.equal(wall.out, '', 'no result: the dispatcher prints the stop as it prints any other');
    const login = await go([...compactFlags(), '--execute'], freshBatch(), { override: ({ url }) => (url.pathname === QUOTA_PATHS.check ? { status_code: 40101, message: '登录信息已失效，请重新登录' } : undefined) });
    assert.equal(login.code, 77, login.err);
    assert.deepEqual(seenPaths(login), [`GET ${QUOTA_PATHS.diagnosis}`, `GET ${QUOTA_PATHS.check}`]);
});

test('the quota is read once per run, before the first target is touched, and by the batch\'s own transport — which is closed before the first target', async () => {
    const r = await go(compactFlags(), freshBatch());
    const paths = seenPaths(r);
    assert.deepEqual(paths.slice(0, 2), [`GET ${QUOTA_PATHS.diagnosis}`, `GET ${QUOTA_PATHS.check}`]);
    assert.equal(paths.filter((p) => p.includes('adv_quota_data') || p.includes('check-adv-quota-data')).length, 2);
    assert.equal(r.factory.made, 4, 'one transport for the batch and one per target (the factory also closes them all, checked by the runner)');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SCENARIOS, bytesOf, picksOf, recordAll, writesOf } from './qianchuan-precheck-differential.mjs';
import * as product from './qianchuan-create-helpers.mjs';

// THE DIFFERENTIAL of the product picker's check (src/commands/qianchuan/product-precheck.mjs): for products the picker marks available — or, for a product held by the shop's 全店托管 plan and one with a
// sentence under it that does not gray it, does not block — `qianchuan plan-create-uni-product` (also with --pause-after-create) and `qianchuan plan-edit-products` send exactly what they sent at main
// 5dcba61, before the check existed: every WRITE request (the create, the pause, the update of the edit form) is byte-identical — method, URL with its query, headers, body, order — and so is every other
// request except the picker's own lookups (GET list-products): the run is today's run with those reads added, nothing else changed in what is sent. Twenty-eight runs against the fake platforms: a
// preview, a verified create, one product, dates and switches, the identity check, 放量, the pause, a refusal, a lost answer, an answer without an id, a product held by the 全店托管 plan, a sentence that
// does not gray the row; an add, two adds, an add without channel, the whole list, a removal (no lookup at all), a brother plan, a refusal.
// The digests in test/qianchuan-precheck-differential.fixture.json were recorded from the source tree of main 5dcba61 with these tests' helpers (the header of qianchuan-precheck-differential.mjs says
// how). The clock and the random draw of the request signatures are fixed while a scenario runs, so the bytes are the same on every run. Every id, name and number here is made up.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./qianchuan-precheck-differential.fixture.json', import.meta.url), 'utf8'));

/** How many picker lookups each scenario makes: one per product being checked, in the first round and again just before the send (a preview has no second round). */
const LOOKUPS = {
    'product/preview': 2, 'product/ok': 4, 'product/one-product': 2, 'product/dates-switches': 4, 'product/identity': 4, 'product/nobid': 4, 'product/nobid-preview': 2,
    'product/ok-pause': 4, 'product/nobid-pause': 4, 'product/preview-pause': 2, 'product/refuse': 4, 'product/lost': 4, 'product/noid': 4,
    'product/held': 4, 'product/held-pause': 4, 'product/sentence': 4, 'product/held-nobid': 4,
    'edit/add-preview': 1, 'edit/add': 2, 'edit/add-two': 4, 'edit/add-nochannel': 2, 'edit/to': 2, 'edit/remove': 0, 'edit/remove-preview': 0, 'edit/add-brother': 2,
    'edit/add-held': 2, 'edit/add-sentence': 2, 'edit/refuse': 2,
};

test('the fixture and the scenarios are the same set, and they cover the create (also paused, 放量, refused, lost), the edit (add, remove) and the products the check does not block', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE).sort());
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(LOOKUPS).sort(), 'the expected number of lookups is stated for every scenario');
    assert.ok(Object.keys(SCENARIOS).length >= 28);
    for (const id of ['product/ok', 'product/nobid', 'product/ok-pause', 'product/nobid-pause', 'product/held', 'product/held-pause', 'product/sentence', 'product/identity', 'edit/add', 'edit/to', 'edit/add-held', 'edit/add-brother']) {
        assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall], [0, 'VERIFIED'], `${id}: the recorded run was a good one`);
    }
    for (const id of ['product/ok-pause', 'product/nobid-pause', 'product/held-pause']) assert.equal(FIXTURE[id].writes, 2, `${id}: the create and the pause`);
    for (const id of ['product/preview', 'edit/add-preview', 'edit/remove-preview', 'product/preview-pause']) assert.equal(FIXTURE[id].writes, 0, `${id}: a preview writes nothing`);
    assert.deepEqual([FIXTURE['product/refuse'].code, FIXTURE['product/lost'].overall, FIXTURE['edit/refuse'].code], [1, 'UNCERTAIN', 1]);
});

test('WITH the check every write is byte-identical to main 5dcba61, and so is every request except the picker\'s own lookups — in every scenario', async () => {
    const now = await recordAll();
    for (const [id, want] of Object.entries(FIXTURE)) {
        const got = now[id];
        assert.ok(got !== undefined, `${id} ran`);
        assert.equal(got.code, want.code, `${id}: exit code`);
        assert.equal(got.overall, want.overall, `${id}: overall verdict`);
        assert.equal(got.writes, want.writes, `${id}: number of write requests`);
        assert.equal(got.writesDigest, want.writesDigest, `${id}: the write requests (method, URL, headers, body, order)`);
        assert.equal(got.others, want.others, `${id}: number of requests but the picker's`);
        assert.equal(got.othersDigest, want.othersDigest, `${id}: every request but the picker's (method, URL, headers, body, order)`);
    }
});

test('the digests are not vacuous: they tell different plans and one changed byte apart, and the picker really was asked in the runs that are compared', async () => {
    // different requests, different digests
    assert.notEqual(FIXTURE['product/ok'].writesDigest, FIXTURE['product/one-product'].writesDigest);
    assert.notEqual(FIXTURE['product/ok'].writesDigest, FIXTURE['product/dates-switches'].writesDigest);
    assert.notEqual(FIXTURE['product/ok'].writesDigest, FIXTURE['product/nobid'].writesDigest);
    assert.notEqual(FIXTURE['product/ok'].writesDigest, FIXTURE['product/ok-pause'].writesDigest, 'with the pause there is a second write');
    assert.notEqual(FIXTURE['edit/add'].writesDigest, FIXTURE['edit/add-two'].writesDigest);
    assert.notEqual(FIXTURE['product/ok'].othersDigest, FIXTURE['product/preview'].othersDigest);
    const runs = await recordAll(null, { withRuns: true });
    for (const [id, { run }] of Object.entries(runs)) {
        assert.equal(picksOf(run), LOOKUPS[id], `${id}: the picker was asked once per product and round (the fixture, recorded before the check, has none)`);
    }
    // one byte of a body, one header, one query value changed: another digest
    const { run } = runs['product/ok'];
    const [write] = writesOf(run);
    assert.ok(write && write.body.length > 100);
    const edited = (patch) => [{ ...write, ...patch }];
    assert.equal(bytesOf([write]), runs['product/ok'].record.writesDigest);
    assert.notEqual(bytesOf(edited({ body: `${write.body.slice(0, -2)}x}` })), bytesOf([write]), 'a byte of the body');
    assert.notEqual(bytesOf(edited({ headers: [...write.headers, ['X-Extra', '1']] })), bytesOf([write]), 'a header');
    assert.notEqual(bytesOf(edited({ url: `${write.url}&extra=1` })), bytesOf([write]), 'a query value');
    // the check is active in these runs: the same create with a product the picker blocks sends nothing
    const blocked = await product.makeGo(await import('../src/commands/qianchuan/plan-create-uni-product.mjs'), 'plan-create-uni-product')(
        [...product.flags(), '--execute'], product.fresh({ picker: { [product.P2]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000301' } } } }),
    );
    assert.equal(blocked.code, 1);
    assert.equal(blocked.factory.sent.filter((s) => s.path === product.P.create).length, 0, 'the blocked plan is not created');
});
